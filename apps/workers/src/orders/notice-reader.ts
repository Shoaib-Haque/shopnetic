import { Permission } from '@shopnetic/auth';
import type { Prisma, PrismaClient } from '@shopnetic/db';
import { isLateHold, isOrderHeld } from '@shopnetic/payments';
import type { NoticeParcel, NoticeReader } from './order-notices.js';

const include = {
  order: {
    select: {
      orderNumber: true,
      accountId: true,
      paymentMethodType: true,
      currency: true,
      placedAt: true,
      heldAt: true,
      holdReleasedAt: true,
      events: {
        where: { type: 'payment_check_started' },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { payload: true },
      },
    },
  },
  lines: { select: { titleSnapshot: true, qty: true }, orderBy: { id: 'asc' } },
} satisfies Prisma.SubOrderInclude;

type Row = Prisma.SubOrderGetPayload<{ include: typeof include }>;

export function title(snapshot: Prisma.JsonValue): string {
  if (typeof snapshot === 'string') return snapshot;
  if (snapshot !== null && typeof snapshot === 'object' && !Array.isArray(snapshot)) {
    const en = snapshot['en'];
    if (typeof en === 'string') return en;
  }
  return 'Product';
}

export function createNoticeReader(
  prisma: Pick<PrismaClient, 'subOrder' | 'seller' | 'account'> &
    Partial<
      Pick<
        PrismaClient,
        'spendTierUse' | 'bogoDealUse' | 'paymentRefund' | 'parcel' | 'paymentCapture'
      >
    >,
): NoticeReader {
  async function toParcels(rows: Row[]): Promise<NoticeParcel[]> {
    if (rows.length === 0) return [];
    const sellers = await prisma.seller.findMany({
      where: { id: { in: rows.map((r) => r.sellerId) } },
      select: { id: true, accountId: true },
    });
    const accountOfSeller = new Map(sellers.map((s) => [s.id, s.accountId]));
    const accounts = await prisma.account.findMany({
      where: {
        id: { in: [...rows.map((r) => r.order.accountId), ...accountOfSeller.values()] },
        deletedAt: null,
      },
      select: { id: true, email: true },
    });
    const emailOf = new Map(accounts.map((a) => [a.id, a.email]));
    const subOrderIds = rows.map((r) => r.id);
    const tierUses =
      prisma.spendTierUse && subOrderIds.length > 0
        ? await prisma.spendTierUse.findMany({
            where: { subOrderId: { in: subOrderIds } },
            include: { tier: { select: { name: true, ownerType: true } } },
            orderBy: { createdAt: 'asc' },
          })
        : [];
    const tiersBySubOrder = new Map<
      string,
      { name: string; ownerType: 'platform' | 'seller'; discountMinor: number }[]
    >();
    for (const u of tierUses) {
      const list = tiersBySubOrder.get(u.subOrderId) ?? [];
      list.push({
        name: u.tier.name,
        ownerType: u.tier.ownerType === 'platform' ? 'platform' : 'seller',
        discountMinor: Number(u.discountMinor),
      });
      tiersBySubOrder.set(u.subOrderId, list);
    }
    const dealUses =
      prisma.bogoDealUse && subOrderIds.length > 0
        ? await prisma.bogoDealUse.findMany({
            where: { subOrderId: { in: subOrderIds } },
            include: { deal: true },
            orderBy: { createdAt: 'asc' },
          })
        : [];
    const dealsBySubOrder = new Map<string, NonNullable<NoticeParcel['deals']>>();
    for (const u of dealUses) {
      const list = dealsBySubOrder.get(u.subOrderId) ?? [];
      list.push({
        name: u.deal.name,
        ownerType: u.deal.ownerType === 'platform' ? 'platform' : 'seller',
        buyQty: u.deal.buyQty,
        getQty: u.deal.getQty,
        rewardKind: u.deal.rewardKind,
        percentBps: u.deal.percentBps,
        amountMinor: u.deal.amountMinor !== null ? Number(u.deal.amountMinor) : null,
        discountMinor: Number(u.discountMinor),
      });
      dealsBySubOrder.set(u.subOrderId, list);
    }
    const latestRefundBySubOrder = new Map<string, string>();
    if (prisma.paymentRefund && subOrderIds.length > 0) {
      const refunds = await prisma.paymentRefund.findMany({
        where: { subOrderId: { in: subOrderIds }, status: 'succeeded' },
        orderBy: [{ succeededAt: 'desc' }, { createdAt: 'desc' }],
        select: { id: true, subOrderId: true },
      });
      for (const rf of refunds) {
        if (!latestRefundBySubOrder.has(rf.subOrderId)) {
          latestRefundBySubOrder.set(rf.subOrderId, rf.id);
        }
      }
    }
    return rows.map((r) => ({
      subOrderId: r.id,
      orderNumber: r.order.orderNumber,
      isCard: r.order.paymentMethodType === 'card',
      isReplacement: r.replacementOfReturnId !== null,
      digital: r.kind === 'digital',
      totalMinor: Number(r.totalMinor),
      walletPaidMinor: Number(r.walletPaidMinor),
      discountMinor: Number(
        r.platformDiscountMinor +
          r.sellerDiscountMinor +
          r.platformShippingDiscountMinor +
          r.sellerShippingDiscountMinor,
      ),
      spendTiers: tiersBySubOrder.get(r.id) ?? [],
      deals: dealsBySubOrder.get(r.id) ?? [],
      sellerEarnsMinor:
        r.commissionMinor !== null
          ? Number(
              r.itemsSubtotalMinor -
                r.sellerDiscountMinor -
                r.sellerShippingDiscountMinor -
                r.commissionMinor,
            )
          : null,
      currency: r.order.currency,
      sellerName: r.sellerNameSnapshot,
      shipBy: r.shipBy,
      // plan/55 FR-T9: an order that waited is accepted at the moment it is approved.
      autoAccepted:
        r.confirmedAt !== null && r.confirmedAt <= (r.order.holdReleasedAt ?? r.order.placedAt),
      isHeld: isOrderHeld(r.order) && !isLateHold(r.order.events[0]),
      cancelledBy: r.cancelledBy,
      cancelReason: r.cancelReason,
      items: r.lines.map((l) => ({ title: title(l.titleSnapshot), qty: l.qty })),
      buyerEmail: emailOf.get(r.order.accountId) ?? null,
      sellerEmail: emailOf.get(accountOfSeller.get(r.sellerId) ?? '') ?? null,
      buyerAccountId: emailOf.has(r.order.accountId) ? r.order.accountId : null,
      sellerAccountId: (() => {
        const id = accountOfSeller.get(r.sellerId);
        return id && emailOf.has(id) ? id : null;
      })(),
      latestRefundId: latestRefundBySubOrder.get(r.id) ?? null,
    }));
  }

  return {
    async parcel(subOrderId, boxId) {
      const rows = await prisma.subOrder.findMany({ where: { id: subOrderId }, include });
      const found = (await toParcels(rows))[0] ?? null;
      if (!found || !prisma.parcel) return found;
      const boxes = await prisma.parcel.findMany({
        where: { subOrderId },
        select: {
          id: true,
          boxNo: true,
          packBy: true,
          cancelledBy: true,
          way: true,
          lines: {
            select: { qty: true, orderLine: { select: { titleSnapshot: true } } },
            orderBy: { id: 'asc' },
          },
        },
      });
      const box = boxId === undefined ? undefined : boxes.find((b) => b.id === boxId);
      // plan/50 SH4b: the event's box, or every box of the part, goes by carrier.
      const byCarrier = box
        ? box.way === 'carrier'
        : boxes.length > 0 && boxes.every((b) => b.way === 'carrier');
      const part = byCarrier ? { ...found, byCarrier } : found;
      if (!box || boxes.length < 2) return part;
      const capture = await prisma.paymentCapture?.findUnique({
        where: { subOrderId },
        select: { parcelId: true },
      });
      return {
        ...part,
        shipBy: box.packBy ?? part.shipBy,
        box: {
          no: box.boxNo,
          count: boxes.length,
          isCharged: capture?.parcelId === boxId,
          cancelledBy: box.cancelledBy,
        },
        items: box.lines.map((l) => ({ title: title(l.orderLine.titleSnapshot), qty: l.qty })),
      };
    },
    async parcelsOfOrder(orderId) {
      return toParcels(
        await prisma.subOrder.findMany({ where: { orderId }, include, orderBy: { id: 'asc' } }),
      );
    },
    async orderAdmins() {
      const rows = await prisma.account.findMany({
        where: {
          plane: 'staff',
          status: 'active',
          deletedAt: null,
          grants: {
            some: {
              role: { permissions: { some: { permission: { key: Permission.ORDER_MANAGE } } } },
            },
          },
        },
        select: { id: true, email: true },
      });
      return rows.map((r) => ({ accountId: r.id, email: r.email }));
    },
  };
}

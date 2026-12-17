import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import {
  SELLER_ORDER_TABS,
  SELLER_ORDER_TAB_STATUSES,
  addressViewSchema,
  boxNoOf,
  cancelStatusOf,
  sellerOrderEventSchema,
  type ParcelPayment,
  type SellerOrderCancelRequest,
  type SellerOrderCounts,
  type SellerOrderReceivedBackRequest,
  type SellerOrderDetail,
  type SellerOrderSettings,
  type SellerOrderSummary,
  type SellerOrderTab,
  type SellerOrdersListQuery,
  type SellerOrdersPage,
  type SubOrderStatus,
} from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import {
  boxOfPart,
  ensureBoxes,
  moveBoxes,
  stockSessionOf,
  type VoidCall,
} from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { SpendTierService } from '../coupons/spend-tier.service.js';
import { BogoDealService } from '../coupons/bogo-deal.service.js';
import { escapeLike } from '../common/escape-like.js';
import { paginate } from '../common/pagination.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { StockService } from '../inventory/stock.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { boxSelect, orderBox, warehouseNames } from './box-view.js';
import { campaignEntrySelect, campaignLineView } from './campaign-line.js';
import { lineTitle } from './line-title.js';
import { OrderDocumentsService } from './order-documents.service.js';
import { ReturnsService } from './returns.service.js';
import { parcelPayments } from './parcel-payment.js';
import { generateParcelCode } from './parcel-code.js';
import {
  assertTransition,
  cancelLocked,
  lockSubOrder,
  recordSubOrderChange,
  type LockedSubOrder,
} from './sub-order-change.js';

const include = {
  order: {
    select: {
      orderNumber: true,
      placedAt: true,
      shippingAddress: true,
      paymentMethodType: true,
    },
  },
  lines: {
    orderBy: { id: 'asc' },
    include: { campaignEntry: campaignEntrySelect },
  },
  replacementOf: { select: { returnNumber: true } },
  parcels: {
    orderBy: { boxNo: 'asc' },
    select: {
      ...boxSelect,
      parcelCode: true,
      warehouseId: true,
      attempts: {
        select: { reason: true },
        where: { outcome: { not: 'delivered' } },
        orderBy: { attemptNo: 'desc' },
        take: 1,
      },
    },
  },
} satisfies Prisma.SubOrderInclude;

type SubOrderRow = Prisma.SubOrderGetPayload<{ include: typeof include }>;

/** Oldest first: what is due soonest is on top. The finished ones are newest first. */
const OPEN_TABS: readonly string[] = ['to_confirm', 'to_pack', 'waiting_pickup', 'with_delivery'];
const PARCEL_CODE_TRIES = 5;

/** One box has left and another still has to be packed: work for the seller (plan/50 SH2). */
const STILL_TO_PACK = {
  status: 'picked_up',
  parcels: { some: { status: 'waiting' } },
} satisfies Prisma.SubOrderWhereInput;

/** The same rule as `sellerOrderTabOf`, for the database. */
function tabWhere(tab: SellerOrderTab): Prisma.SubOrderWhereInput {
  const byStatus = { status: { in: SELLER_ORDER_TAB_STATUSES[tab] } };
  if (tab === 'to_pack') return { OR: [byStatus, STILL_TO_PACK] };
  if (tab === 'with_delivery') return { AND: [byStatus, { NOT: STILL_TO_PACK }] };
  return byStatus;
}

@Injectable()
export class SellerOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentOperationsService,
    private readonly stock: StockService,
    @Optional() private readonly spendTiers?: SpendTierService,
    @Optional() private readonly bogoDeals?: BogoDealService,
    @Optional() private readonly documents?: OrderDocumentsService,
    @Optional() private readonly returns?: ReturnsService,
  ) {}

  /**
   * The seller of this account. A suspended seller keeps fulfilling what was sold (plan/42 section
   * 10) although the suspension took the seller grant away, so ownership decides there.
   */
  private async sellerIdOf(actor: Actor): Promise<string> {
    const seller = await this.prisma.seller.findUnique({
      where: { accountId: actor.accountId },
      select: { id: true, status: true, deletedAt: true },
    });
    if (!seller || seller.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'seller not found' });
    }
    if (seller.status === 'draft' || seller.status === 'in_review') {
      throw new AppError('SELLER_NOT_APPROVED', 403, { detail: 'seller was never approved' });
    }
    if (seller.status === 'approved') {
      assertCan(actor, Permission.SELLER_ORDER_FULFIL, { sellerId: seller.id });
    }
    return seller.id;
  }

  async list(actor: Actor, query: SellerOrdersListQuery): Promise<SellerOrdersPage> {
    const sellerId = await this.sellerIdOf(actor);
    const search: Prisma.SubOrderWhereInput = query.q
      ? { order: { orderNumber: { contains: escapeLike(query.q), mode: 'insensitive' } } }
      : {};
    const oldestFirst = OPEN_TABS.includes(query.tab);
    const [rows, grouped, stillToPack] = await Promise.all([
      this.prisma.subOrder.findMany({
        where: {
          sellerId,
          ...tabWhere(query.tab),
          ...search,
          // Not a Prisma cursor: the last row may have left the tab since.
          ...(query.cursor
            ? { id: oldestFirst ? { gt: query.cursor } : { lt: query.cursor } }
            : {}),
        },
        include,
        orderBy: { id: oldestFirst ? 'asc' : 'desc' },
        take: query.limit + 1,
      }),
      this.prisma.subOrder.groupBy({
        by: ['status'],
        where: { sellerId, ...search },
        _count: { _all: true },
      }),
      this.prisma.subOrder.count({ where: { sellerId, ...STILL_TO_PACK, ...search } }),
    ]);
    const perStatus = new Map(grouped.map((g) => [g.status, g._count._all]));
    const count = (tab: (typeof SELLER_ORDER_TABS)[number]): number =>
      SELLER_ORDER_TAB_STATUSES[tab].reduce((n, s) => n + (perStatus.get(s) ?? 0), 0);
    const counts: SellerOrderCounts = {
      to_confirm: count('to_confirm'),
      to_pack: count('to_pack') + stillToPack,
      waiting_pickup: count('waiting_pickup'),
      with_delivery: count('with_delivery') - stillToPack,
      delivered: count('delivered'),
      cancelled: count('cancelled'),
      returned: count('returned'),
    };
    const { page, nextCursor } = paginate(rows, query.limit);
    const [payments, warehouses] = await Promise.all([
      this.paymentsOf(page),
      this.warehousesOf(page),
    ]);
    return {
      data: page.map((sub) => toSummary(sub, payments, warehouses)),
      nextCursor: nextCursor ?? null,
      counts,
    };
  }

  private warehousesOf(rows: SubOrderRow[]): Promise<ReadonlyMap<string, string>> {
    return warehouseNames(
      this.prisma,
      rows.flatMap((r) => r.parcels),
    );
  }

  /** Only a part with a packed box, and none gone yet, waits for its money. */
  private paymentsOf(rows: SubOrderRow[]): Promise<Map<string, ParcelPayment>> {
    const ids = rows.filter((r) => cancelStatus(r) === 'packed').map((r) => r.id);
    return ids.length > 0 ? parcelPayments(this.prisma, ids) : Promise.resolve(new Map());
  }

  async get(actor: Actor, id: string): Promise<SellerOrderDetail> {
    return this.detail(await this.sellerIdOf(actor), id);
  }

  private async detail(sellerId: string, id: string): Promise<SellerOrderDetail> {
    const sub = await this.prisma.subOrder.findFirst({ where: { id, sellerId }, include });
    if (!sub) throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' });
    const events = await this.prisma.orderEvent.findMany({
      where: {
        orderId: sub.orderId,
        // "placed" belongs to the whole order; events of another seller's parcel are not shown.
        OR: [{ subOrderId: id }, { subOrderId: null, type: 'placed' }],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return {
      ...toSummary(sub, await this.paymentsOf([sub]), await this.warehousesOf([sub])),
      paymentMethodType: sub.order.paymentMethodType,
      cancelledBy: sub.cancelledBy,
      cancelNote: sub.cancelNote,
      lines: sub.lines.map((l) => ({
        id: l.id,
        title: lineTitle(l.titleSnapshot),
        mediaKey: l.mediaKey,
        qty: l.qty,
        unitPriceMinor: Number(l.unitPriceMinor),
        lineTotalMinor: Number(l.lineTotalMinor),
        platformDiscountMinor: Number(l.platformDiscountMinor),
        sellerDiscountMinor: Number(l.sellerDiscountMinor),
        dealDiscountMinor: Number(l.dealDiscountMinor),
        volumeBps: l.volumeBps,
        ...campaignLineView(l),
      })),
      events: events.flatMap((e) => {
        const type = sellerOrderEventSchema.shape.type.safeParse(e.type);
        return type.success
          ? [
              {
                id: e.id,
                type: type.data,
                actorType: e.actorType,
                boxNo: boxNoOf(e.payload),
                createdAt: e.createdAt.toISOString(),
              },
            ]
          : [];
      }),
      spendTiers: this.spendTiers ? await this.spendTiers.getSubOrderSpendTiers(sub.id) : [],
      deals: this.bogoDeals ? await this.bogoDeals.getSubOrderDeals(sub.id) : [],
      ...(await (async () => {
        const docs = this.documents ? await this.documents.loadForParcels([sub.id]) : new Map();
        const entry = docs.get(sub.id);
        const retMap = this.returns ? await this.returns.loadParcelReturns([sub.id]) : new Map();
        return {
          documents: entry?.documents ?? [],
          documentStatus: entry?.documentStatus ?? 'none',
          returns: retMap.get(sub.id) ?? [],
        };
      })()),
    };
  }

  async confirm(
    actor: Actor,
    id: string,
    expectedUpdatedAt: string,
    meta: RequestMeta,
  ): Promise<SellerOrderDetail> {
    const sellerId = await this.sellerIdOf(actor);
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lock(tx, sellerId, id, expectedUpdatedAt, 'confirmed');
      const now = new Date();
      await tx.subOrder.update({
        where: { id },
        data: { status: 'confirmed', confirmedAt: now },
      });
      await this.changed(tx, sub, actor, meta, 'confirmed', DomainEvent.SUBORDER_CONFIRMED, {});
    });
    return this.detail(sellerId, id);
  }

  /**
   * One box, or every box that waits. A box can also be packed after another one of the same order
   * has left (plan/50 SH2).
   */
  async pack(
    actor: Actor,
    id: string,
    expectedUpdatedAt: string,
    meta: RequestMeta,
    boxId?: string,
  ): Promise<SellerOrderDetail> {
    const sellerId = await this.sellerIdOf(actor);
    await this.prisma.$transaction(async (tx) => {
      const sub = await lockSubOrder(tx, { id, sellerId }, expectedUpdatedAt);
      await ensureBoxes(tx, id);
      const boxes = await tx.parcel.findMany({
        where: { subOrderId: id },
        select: { id: true, boxNo: true, status: true },
        orderBy: { boxNo: 'asc' },
      });
      if (boxId !== undefined && !boxes.some((b) => b.id === boxId)) {
        throw new AppError('PARCEL_NOT_FOUND', 404, { detail: 'no such box in this order' });
      }
      const toPack = boxes.filter(
        (b) => b.status === 'waiting' && (boxId === undefined || b.id === boxId),
      );
      if (sub.status !== 'picked_up') assertTransition(sub.status, 'packed', 'seller');
      if (toPack.length === 0) {
        throw new AppError('INVALID_TRANSITION', 409, { detail: 'the box is not waiting' });
      }
      for (const box of toPack) {
        await this.giveCode(tx, box.id);
        await moveBoxes(tx, { subOrderId: id, id: box.id, from: ['waiting'] }, 'packed');
        await this.changed(tx, sub, actor, meta, 'packed', DomainEvent.SUBORDER_PACKED, {
          ...boxOfPart(box.boxNo, boxes.length),
        });
      }
    });
    return this.detail(sellerId, id);
  }

  /** Owner decision 2026-11-25: cancelled at once; the card hold is released afterwards. */
  async cancel(
    actor: Actor,
    id: string,
    body: SellerOrderCancelRequest,
    meta: RequestMeta,
  ): Promise<SellerOrderDetail> {
    const sellerId = await this.sellerIdOf(actor);
    const call = await this.prisma.$transaction(async (tx): Promise<VoidCall | null> => {
      const sub = await this.lock(tx, sellerId, id, body.expectedUpdatedAt, 'cancelled');
      return cancelLocked(
        tx,
        { payments: this.payments, stock: this.stock },
        sub,
        { type: 'seller', accountId: actor.accountId },
        { reason: body.reason, note: body.note ?? null },
        meta,
      );
    });
    if (call) {
      // Not awaited: the seller does not wait for the bank.
      void this.payments.finishVoid(call, { type: 'seller', accountId: actor.accountId });
    }
    return this.detail(sellerId, id);
  }

  /** The parcel that could not be delivered is in the seller's hands again (OL-D9). */
  async receivedBack(
    actor: Actor,
    id: string,
    body: SellerOrderReceivedBackRequest,
    meta: RequestMeta,
  ): Promise<SellerOrderDetail> {
    const sellerId = await this.sellerIdOf(actor);
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lock(tx, sellerId, id, body.expectedUpdatedAt, 'returned');
      // Until SH3 a part only comes back as a whole, so every box of it is here now.
      await moveBoxes(tx, { subOrderId: id, from: ['returning'] }, 'returned');
      if (body.condition === 'ok') {
        await this.stock.returnToStock(
          tx,
          stockSessionOf(sub),
          sub.lines.map((l) => l.offerId),
        );
      }
      await this.changed(tx, sub, actor, meta, 'returned', DomainEvent.SUBORDER_RETURNED, {
        condition: body.condition,
      });
    });
    return this.detail(sellerId, id);
  }

  async getSettings(actor: Actor): Promise<SellerOrderSettings> {
    const sellerId = await this.sellerIdOf(actor);
    const shop = await this.prisma.shop.findUnique({
      where: { sellerId },
      select: { autoAcceptOrders: true },
    });
    if (!shop) throw new AppError('SHOP_NOT_FOUND', 404, { detail: 'shop not found' });
    return { autoAcceptOrders: shop.autoAcceptOrders };
  }

  async updateSettings(
    actor: Actor,
    body: SellerOrderSettings,
    meta: RequestMeta,
  ): Promise<SellerOrderSettings> {
    const sellerId = await this.sellerIdOf(actor);
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.shop.updateMany({
        where: { sellerId, autoAcceptOrders: !body.autoAcceptOrders },
        data: { autoAcceptOrders: body.autoAcceptOrders },
      });
      if (changed.count === 0) return;
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'seller.order_settings_updated',
          targetType: 'seller',
          targetId: sellerId,
          before: { autoAcceptOrders: !body.autoAcceptOrders },
          after: { autoAcceptOrders: body.autoAcceptOrders },
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });
    return this.getSettings(actor);
  }

  /** Locks the sub-order and checks owner, version and the state rules. Everything else waits. */
  private async lock(
    tx: Prisma.TransactionClient,
    sellerId: string,
    id: string,
    expectedUpdatedAt: string,
    to: SubOrderStatus,
  ): Promise<LockedSubOrder> {
    const sub = await lockSubOrder(tx, { id, sellerId }, expectedUpdatedAt);
    assertTransition(sub.status, to, 'seller');
    return sub;
  }

  private changed(
    tx: Prisma.TransactionClient,
    sub: LockedSubOrder,
    actor: Actor,
    meta: RequestMeta,
    to: 'confirmed' | 'packed' | 'returned',
    eventName: DomainEvent,
    payload: Record<string, string | number>,
  ): Promise<void> {
    const by = { type: 'seller', accountId: actor.accountId } as const;
    return recordSubOrderChange(tx, sub, by, meta, to, eventName, payload);
  }

  /** A taken code must not abort the transaction, so it is looked up first. */
  private async giveCode(tx: Prisma.TransactionClient, parcelId: string): Promise<void> {
    for (let i = 0; i < PARCEL_CODE_TRIES; i++) {
      const parcelCode = generateParcelCode();
      if ((await tx.parcel.count({ where: { parcelCode } })) > 0) continue;
      await tx.parcel.update({ where: { id: parcelId }, data: { parcelCode } });
      return;
    }
    throw new Error(`No free parcel code for box ${parcelId}`);
  }
}

function cancelStatus(sub: SubOrderRow): SubOrderStatus {
  return cancelStatusOf(
    sub.status,
    sub.parcels.map((p) => p.status),
  );
}

function toSummary(
  sub: SubOrderRow,
  payments: Map<string, ParcelPayment>,
  warehouses: ReadonlyMap<string, string>,
): SellerOrderSummary {
  // Name and city only: the platform delivers, the seller never needs the address.
  const address = addressViewSchema
    .pick({ fullName: true, city: true })
    .safeParse(sub.order.shippingAddress);
  const open =
    sub.status === 'pending' ||
    sub.status === 'confirmed' ||
    (sub.status === 'picked_up' && sub.parcels.some((p) => p.status === 'waiting'));
  return {
    id: sub.id,
    replacementOfReturnNumber: sub.replacementOf?.returnNumber ?? null,
    orderNumber: sub.order.orderNumber,
    status: sub.status,
    placedAt: sub.order.placedAt.toISOString(),
    shipBy: sub.shipBy ? sub.shipBy.toISOString() : null,
    late: open && sub.shipBy !== null && sub.shipBy.getTime() < Date.now(),
    buyerName: address.success ? address.data.fullName : '',
    buyerCity: address.success ? address.data.city : '',
    itemCount: sub.lines.reduce((n, l) => n + l.qty, 0),
    firstItemTitle: lineTitle(sub.lines[0]?.titleSnapshot),
    lineCount: sub.lines.length,
    itemsSubtotalMinor: Number(sub.itemsSubtotalMinor),
    platformDiscountMinor: Number(sub.platformDiscountMinor),
    sellerDiscountMinor: Number(sub.sellerDiscountMinor),
    platformShippingDiscountMinor: Number(sub.platformShippingDiscountMinor),
    sellerShippingDiscountMinor: Number(sub.sellerShippingDiscountMinor),
    commissionMinor: sub.commissionMinor === null ? null : Number(sub.commissionMinor),
    parcelCode: sub.parcels[0]?.parcelCode ?? null,
    boxes: sub.parcels.map((p) => ({
      ...orderBox(p),
      parcelCode: p.parcelCode,
      warehouseName: p.warehouseId === null ? null : (warehouses.get(p.warehouseId) ?? null),
    })),
    paymentFailed: payments.get(sub.id) === 'blocked',
    cancelReason: sub.cancelReason,
    returnReason:
      sub.status === 'returning' || sub.status === 'returned'
        ? (sub.parcels.flatMap((p) => p.attempts)[0]?.reason ?? null)
        : null,
    updatedAt: sub.updatedAt.toISOString(),
  };
}

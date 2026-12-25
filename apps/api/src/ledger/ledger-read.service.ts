import { Injectable } from '@nestjs/common';
import { Permission, type Actor } from '@shopnetic/auth';
import type {
  AdminLedgerAccountSummary,
  AdminLedgerJournal,
  AdminLedgerQuery,
  AdminLedgerResponse,
  SellerBalanceEntriesQuery,
  SellerBalanceEntriesResponse,
  SellerBalanceEntry,
  SellerBalanceSummary,
} from '@shopnetic/contracts';
import { accountBalance, parcelCodesText } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertMemberCan, ownSellerWhere } from '../seller/acting-seller.js';

@Injectable()
export class LedgerReadService {
  constructor(private readonly prisma: PrismaService) {}

  private async sellerIdOf(actor: Actor): Promise<string> {
    const seller = await this.prisma.seller.findFirst({
      where: { ...ownSellerWhere(actor), deletedAt: null },
      select: { id: true },
    });
    if (!seller) {
      throw new AppError('FORBIDDEN', 403, { detail: 'seller profile required' });
    }
    assertMemberCan(actor, seller.id, Permission.SELLER_FINANCE_READ);
    return seller.id;
  }

  async sellerBalance(actor: Actor): Promise<SellerBalanceSummary> {
    const sellerId = await this.sellerIdOf(actor);
    const [escrow, available] = await Promise.all([
      accountBalance(this.prisma, `escrow:${sellerId}`),
      accountBalance(this.prisma, `seller_available:${sellerId}`),
    ]);
    const pendingMinor = Number(escrow.creditMinor - escrow.debitMinor);
    const availableMinor = Number(available.creditMinor - available.debitMinor);
    return {
      currency: 'USD',
      pendingMinor,
      availableMinor,
      totalMinor: pendingMinor + availableMinor,
    };
  }

  /** Which order and box a refund of one box belongs to (plan/50 SH3). */
  private async boxRefundOrders(
    refundIds: string[],
  ): Promise<ReadonlyMap<string, { orderNumber: string; boxNo: number }>> {
    if (refundIds.length === 0) return new Map();
    const refunds = await this.prisma.paymentRefund.findMany({
      where: { id: { in: refundIds }, parcelId: { not: null } },
      select: { id: true, parcelId: true },
    });
    const boxes = await this.prisma.parcel.findMany({
      where: { id: { in: refunds.flatMap((r) => r.parcelId ?? []) } },
      select: {
        id: true,
        boxNo: true,
        subOrder: { select: { order: { select: { orderNumber: true } } } },
      },
    });
    const boxOf = new Map(boxes.map((b) => [b.id, b]));
    return new Map(
      refunds.flatMap((r) => {
        const box = boxOf.get(r.parcelId ?? '');
        return box
          ? [[r.id, { orderNumber: box.subOrder.order.orderNumber, boxNo: box.boxNo }] as const]
          : [];
      }),
    );
  }

  async sellerEntries(
    actor: Actor,
    query: SellerBalanceEntriesQuery,
  ): Promise<SellerBalanceEntriesResponse> {
    const sellerId = await this.sellerIdOf(actor);
    const codes =
      query.bucket === 'escrow'
        ? [`escrow:${sellerId}`]
        : query.bucket === 'available'
          ? [`seller_available:${sellerId}`]
          : [`escrow:${sellerId}`, `seller_available:${sellerId}`];

    const accounts = await this.prisma.ledgerAccount.findMany({
      where: { code: { in: codes } },
      select: { id: true, code: true },
    });
    if (accounts.length === 0) {
      return { data: [], meta: { nextCursor: null } };
    }

    const rows = await this.prisma.ledgerEntry.findMany({
      where: {
        accountId: { in: accounts.map((a) => a.id) },
        ...(query.cursor ? { id: { lt: query.cursor } } : {}),
      },
      include: {
        account: { select: { code: true } },
        journal: true,
      },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });

    const hasMore = rows.length > query.limit;
    const slice = hasMore ? rows.slice(0, query.limit) : rows;
    const subOrderIds = [
      ...new Set(
        slice.filter((r) => r.journal.refType === 'sub_order').map((r) => r.journal.refId),
      ),
    ];
    const orderNumberOf = new Map<string, string>();
    if (subOrderIds.length > 0) {
      const subs = await this.prisma.subOrder.findMany({
        where: { id: { in: subOrderIds } },
        select: { id: true, order: { select: { orderNumber: true } } },
      });
      for (const s of subs) orderNumberOf.set(s.id, s.order.orderNumber);
    }
    // plan/47 RT3: return refund journals point at the refund row.
    const refundIds = [
      ...new Set(slice.filter((r) => r.journal.refType === 'refund').map((r) => r.journal.refId)),
    ];
    const returnRefundOf = new Map<
      string,
      { orderNumber: string; info: NonNullable<SellerBalanceEntry['returnInfo']> }
    >();
    const boxRefundOrderOf = await this.boxRefundOrders(refundIds);
    if (refundIds.length > 0) {
      const refunds = await this.prisma.paymentRefund.findMany({
        where: { id: { in: refundIds }, returnId: { not: null } },
        select: {
          id: true,
          pickupFeeMinor: true,
          adminFeeMinor: true,
          returnRequest: {
            select: {
              returnNumber: true,
              reasonKind: true,
              order: { select: { orderNumber: true } },
            },
          },
        },
      });
      for (const f of refunds) {
        if (!f.returnRequest) continue;
        returnRefundOf.set(f.id, {
          orderNumber: f.returnRequest.order.orderNumber,
          info: {
            returnNumber: f.returnRequest.returnNumber,
            sellerPickupFeeMinor:
              f.returnRequest.reasonKind === 'seller_fault' ? Number(f.pickupFeeMinor) : 0,
            adminFeeMinor: Number(f.adminFeeMinor),
          },
        });
      }
    }

    const data: SellerBalanceEntry[] = slice.map((r) => {
      const debitMinor = Number(r.debitMinor);
      const creditMinor = Number(r.creditMinor);
      return {
        id: r.id,
        journalId: r.journalId,
        journalType: r.journal.type,
        bucket: r.account.code.startsWith('escrow:') ? 'escrow' : 'available',
        refType: r.journal.refType,
        refId: r.journal.refId,
        orderNumber:
          r.journal.refType === 'sub_order'
            ? (orderNumberOf.get(r.journal.refId) ?? null)
            : r.journal.refType === 'refund'
              ? (returnRefundOf.get(r.journal.refId)?.orderNumber ??
                boxRefundOrderOf.get(r.journal.refId)?.orderNumber ??
                null)
              : null,
        debitMinor,
        creditMinor,
        netMinor: creditMinor - debitMinor,
        currency: r.journal.currency,
        description: r.journal.description,
        returnInfo:
          r.journal.refType === 'refund'
            ? (returnRefundOf.get(r.journal.refId)?.info ?? null)
            : null,
        createdAt: r.createdAt.toISOString(),
      };
    });

    return {
      data,
      meta: { nextCursor: hasMore ? (slice.at(-1)?.id ?? null) : null },
    };
  }

  async adminLedger(query: AdminLedgerQuery): Promise<AdminLedgerResponse> {
    const [rawAccounts, sums, rawJournals] = await Promise.all([
      this.prisma.ledgerAccount.findMany({ orderBy: { code: 'asc' } }),
      this.prisma.ledgerEntry.groupBy({
        by: ['accountId'],
        _sum: { debitMinor: true, creditMinor: true },
      }),
      this.prisma.ledgerJournal.findMany({
        where: {
          ...(query.type ? { type: query.type } : {}),
          ...(query.accountCode
            ? {
                entries: {
                  some: { account: { code: { contains: query.accountCode, mode: 'insensitive' } } },
                },
              }
            : {}),
          ...(query.cursor ? { id: { lt: query.cursor } } : {}),
        },
        include: {
          entries: {
            include: { account: { select: { code: true, type: true } } },
            orderBy: { id: 'asc' },
          },
        },
        orderBy: { id: 'desc' },
        take: query.limit + 1,
      }),
    ]);

    const sumMap = new Map(
      sums.map((s) => [
        s.accountId,
        {
          debitMinor: Number(s._sum.debitMinor ?? 0n),
          creditMinor: Number(s._sum.creditMinor ?? 0n),
        },
      ]),
    );

    const hasMore = rawJournals.length > query.limit;
    const slice = hasMore ? rawJournals.slice(0, query.limit) : rawJournals;

    const sellerIds = new Set<string>();
    const staffAccountIds = new Set<string>();
    const extractAccountIds = (code: string) => {
      if (code.startsWith('escrow:')) sellerIds.add(code.slice('escrow:'.length));
      else if (code.startsWith('seller_available:')) {
        sellerIds.add(code.slice('seller_available:'.length));
      } else if (code.startsWith('seller_receivable:')) {
        sellerIds.add(code.slice('seller_receivable:'.length));
      } else if (code.startsWith('seller_reserve:')) {
        sellerIds.add(code.slice('seller_reserve:'.length));
      } else if (code.startsWith('cash_with_staff:')) {
        staffAccountIds.add(code.slice('cash_with_staff:'.length));
      }
    };
    for (const a of rawAccounts) extractAccountIds(a.code);
    for (const j of slice) {
      for (const e of j.entries) extractAccountIds(e.account.code);
    }

    const subOrderIds = [
      ...new Set(slice.filter((j) => j.refType === 'sub_order').map((j) => j.refId)),
    ];
    const handinIds = [
      ...new Set(slice.filter((j) => j.refType === 'cash_handin').map((j) => j.refId)),
    ];
    const chargebackIds = [
      ...new Set(slice.filter((j) => j.refType === 'chargeback').map((j) => j.refId)),
    ];
    const captureIds = [
      ...new Set(slice.filter((j) => j.refType === 'capture').map((j) => j.refId)),
    ];
    const payoutIds = [
      ...new Set(slice.filter((j) => j.refType === 'seller_payout').map((j) => j.refId)),
    ];
    // plan/45 PO-T27: a payout journal names its Stripe transfer or bank reference.
    const payoutRows =
      payoutIds.length > 0 && this.prisma.sellerPayout
        ? await this.prisma.sellerPayout.findMany({
            where: { id: { in: payoutIds } },
            select: { id: true, method: true, stripeTransferRef: true, reference: true },
          })
        : [];
    const payoutLabelOf = new Map(
      payoutRows.map((p) => [
        p.id,
        p.method === 'outside_stripe'
          ? `Paid outside Stripe (${p.reference ?? 'no reference'})`
          : p.stripeTransferRef
            ? `Payout ${p.stripeTransferRef}`
            : 'Payout (not sent yet)',
      ]),
    );

    const [sellers, staffAccounts, subOrders, handins, chargebacks, captures] = await Promise.all([
      sellerIds.size > 0 && this.prisma.seller
        ? this.prisma.seller.findMany({
            where: { id: { in: [...sellerIds] } },
            select: {
              id: true,
              legalName: true,
              deletedAt: true,
              shop: { select: { displayName: true } },
            },
          })
        : Promise.resolve([]),
      staffAccountIds.size > 0 && this.prisma.account
        ? this.prisma.account.findMany({
            where: { id: { in: [...staffAccountIds] } },
            select: { id: true, email: true, deletedAt: true },
          })
        : Promise.resolve([]),
      subOrderIds.length > 0 && this.prisma.subOrder
        ? this.prisma.subOrder.findMany({
            where: { id: { in: subOrderIds } },
            select: {
              id: true,
              order: { select: { orderNumber: true } },
              parcels: { select: { parcelCode: true }, orderBy: { boxNo: 'asc' } },
            },
          })
        : Promise.resolve([]),
      handinIds.length > 0 && this.prisma.cashHandin
        ? this.prisma.cashHandin.findMany({
            where: { id: { in: handinIds } },
            select: { id: true, createdAt: true },
          })
        : Promise.resolve([]),
      chargebackIds.length > 0 && this.prisma.chargeback
        ? this.prisma.chargeback.findMany({
            where: { id: { in: chargebackIds } },
            select: {
              id: true,
              disputeRef: true,
              subOrderId: true,
            },
          })
        : Promise.resolve([]),
      captureIds.length > 0 && this.prisma.paymentCapture
        ? this.prisma.paymentCapture.findMany({
            where: { id: { in: captureIds } },
            select: { id: true, subOrderId: true },
          })
        : Promise.resolve([]),
    ]);

    const sellerNameOf = new Map(
      sellers.map((s) => [
        s.id,
        s.deletedAt
          ? '(deleted)'
          : s.shop?.displayName?.trim() || s.legalName?.trim() || '(deleted)',
      ]),
    );
    const staffEmailOf = new Map(
      staffAccounts.map((a) => [a.id, a.deletedAt ? '(deleted)' : a.email || '(deleted)']),
    );
    const subOrderLabelOf = new Map(
      subOrders.map((s) => {
        const orderNo = s.order.orderNumber;
        const parcelCode = parcelCodesText(s.parcels);
        return [s.id, parcelCode ? `Order #${orderNo} (${parcelCode})` : `Order #${orderNo}`];
      }),
    );
    const handinLabelOf = new Map(
      handins.map((h) => [h.id, `Hand-in ${h.createdAt.toISOString().slice(0, 10)}`]),
    );

    const resolveAccountLabel = (code: string): string => {
      if (code.startsWith('escrow:')) {
        const name = sellerNameOf.get(code.slice('escrow:'.length)) ?? '(deleted)';
        return `Escrow: ${name}`;
      }
      if (code.startsWith('seller_available:')) {
        const name = sellerNameOf.get(code.slice('seller_available:'.length)) ?? '(deleted)';
        return `Available: ${name}`;
      }
      if (code.startsWith('seller_receivable:')) {
        const name = sellerNameOf.get(code.slice('seller_receivable:'.length)) ?? '(deleted)';
        return `Receivable: ${name}`;
      }
      if (code.startsWith('seller_reserve:')) {
        const name = sellerNameOf.get(code.slice('seller_reserve:'.length)) ?? '(deleted)';
        return `Reserve: ${name}`;
      }
      if (code.startsWith('cash_with_staff:')) {
        const email = staffEmailOf.get(code.slice('cash_with_staff:'.length)) ?? '(deleted)';
        return `Cash with staff: ${email}`;
      }
      const platformLabels: Record<string, string> = {
        cash_office: 'Cash office',
        cash_difference: 'Cash difference',
        commission_revenue: 'Commission revenue',
        gateway_clearing: 'Gateway clearing',
        card_processor: 'Card processor',
        shipping_revenue: 'Shipping revenue',
        tax_payable: 'Tax payable',
        promotion_expense: 'Promotion expense',
        points_liability: 'Points owed to buyers',
        card_fee_expense: 'Card processing fee',
        chargeback_hold: 'Chargeback hold',
        dispute_fee_expense: 'Dispute fee expense',
        carrier_cost_expense: 'Carrier cost expense',
        carrier_payable: 'Owed to the carrier service',
        carrier_paid_clearing: 'Carrier bills paid',
      };
      return platformLabels[code] ?? code;
    };

    const chargebackLabelOf = new Map(chargebacks.map((c) => [c.id, `Chargeback ${c.disputeRef}`]));
    const captureSubOrderIds = [
      ...new Set(captures.map((c) => c.subOrderId).filter((id) => !subOrderLabelOf.has(id))),
    ];
    if (captureSubOrderIds.length > 0 && this.prisma.subOrder) {
      const extraSubs = await this.prisma.subOrder.findMany({
        where: { id: { in: captureSubOrderIds } },
        select: {
          id: true,
          order: { select: { orderNumber: true } },
          parcels: { select: { parcelCode: true }, orderBy: { boxNo: 'asc' } },
        },
      });
      for (const s of extraSubs) {
        const orderNo = s.order.orderNumber;
        const parcelCode = parcelCodesText(s.parcels);
        subOrderLabelOf.set(
          s.id,
          parcelCode ? `Order #${orderNo} (${parcelCode})` : `Order #${orderNo}`,
        );
      }
    }
    const captureLabelOf = new Map(
      captures.map((c) => [
        c.id,
        `Card fee (${subOrderLabelOf.get(c.subOrderId) ?? 'Order (deleted)'})`,
      ]),
    );

    // plan/47 RT3: return refund journals point at the refund row.
    const refundRefIds = [
      ...new Set(slice.filter((j) => j.refType === 'refund').map((j) => j.refId)),
    ];
    const boxRefundOrderOf = await this.boxRefundOrders(refundRefIds);
    const refundRows =
      refundRefIds.length > 0 && this.prisma.paymentRefund
        ? await this.prisma.paymentRefund.findMany({
            where: { id: { in: refundRefIds } },
            select: {
              id: true,
              pickupFeeMinor: true,
              adminFeeMinor: true,
              returnRequest: {
                select: {
                  returnNumber: true,
                  reasonKind: true,
                  order: { select: { orderNumber: true } },
                },
              },
            },
          })
        : [];
    const usd = (minor: bigint): string =>
      `$${(minor / 100n).toString()}.${(minor % 100n).toString().padStart(2, '0')}`;
    const refundLabelOf = new Map(
      refundRows.map((f) => {
        const ret = f.returnRequest;
        if (!ret) {
          const box = boxRefundOrderOf.get(f.id);
          return [f.id, box ? `Refund of box ${box.boxNo} (Order #${box.orderNumber})` : 'Refund'];
        }
        const parts = [`Return ${ret.returnNumber} refund (Order #${ret.order.orderNumber})`];
        if (f.pickupFeeMinor > 0n) {
          parts.push(
            ret.reasonKind === 'seller_fault'
              ? `return pickup fee ${usd(f.pickupFeeMinor)} charged to seller`
              : `return pickup fee ${usd(f.pickupFeeMinor)} kept from refund`,
          );
        }
        if (f.adminFeeMinor > 0n) parts.push(`refund admin fee ${usd(f.adminFeeMinor)}`);
        return [f.id, parts.join(' · ')];
      }),
    );

    const resolveRefLabel = (refType: string, refId: string): string => {
      if (refType === 'refund') return refundLabelOf.get(refId) ?? 'Refund (deleted)';
      if (refType === 'sub_order') {
        return subOrderLabelOf.get(refId) ?? 'Order (deleted)';
      }
      if (refType === 'cash_handin') {
        return handinLabelOf.get(refId) ?? 'Hand-in (deleted)';
      }
      if (refType === 'chargeback') {
        return chargebackLabelOf.get(refId) ?? 'Chargeback (deleted)';
      }
      if (refType === 'capture') {
        return captureLabelOf.get(refId) ?? 'Capture (deleted)';
      }
      if (refType === 'journal') {
        return 'Journal reversal';
      }
      if (refType === 'points_entry') {
        return 'Buyer points';
      }
      if (refType === 'seller_payout' && payoutLabelOf.has(refId)) {
        return payoutLabelOf.get(refId) ?? 'Seller payout';
      }
      // Seller payouts (plan/45 PO-T2).
      const payoutRefLabels: Record<string, string> = {
        reserve_hold: 'Payout reserve',
        seller_payout: 'Seller payout',
        payout_reversal: 'Payout reversal',
        stripe_topup: 'Stripe top-up',
      };
      return payoutRefLabels[refType] ?? refType;
    };

    const accounts: AdminLedgerAccountSummary[] = rawAccounts.map((a) => {
      const s = sumMap.get(a.id) ?? { debitMinor: 0, creditMinor: 0 };
      const balanceMinor =
        // Debit-normal accounts: assets, cash differences and expenses (promotion_expense).
        a.type === 'asset' || a.type === 'difference' || a.type === 'expense'
          ? s.debitMinor - s.creditMinor
          : s.creditMinor - s.debitMinor;
      return {
        id: a.id,
        code: a.code,
        label: resolveAccountLabel(a.code),
        type: a.type,
        ownerType: a.ownerType,
        ownerId: a.ownerId,
        debitMinor: s.debitMinor,
        creditMinor: s.creditMinor,
        balanceMinor,
      };
    });

    const journals: AdminLedgerJournal[] = slice.map((j) => ({
      id: j.id,
      type: j.type,
      refType: j.refType,
      refId: j.refId,
      refLabel: resolveRefLabel(j.refType, j.refId),
      currency: j.currency,
      description: j.description,
      createdAt: j.createdAt.toISOString(),
      entries: j.entries.map((e) => ({
        id: e.id,
        accountCode: e.account.code,
        accountLabel: resolveAccountLabel(e.account.code),
        accountType: e.account.type,
        debitMinor: Number(e.debitMinor),
        creditMinor: Number(e.creditMinor),
      })),
    }));

    return {
      data: { accounts, journals },
      meta: { nextCursor: hasMore ? (slice.at(-1)?.id ?? null) : null },
    };
  }
}

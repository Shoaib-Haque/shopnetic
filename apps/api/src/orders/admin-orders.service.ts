import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import type { Actor } from '@shopnetic/auth';
import {
  addressViewSchema,
  adminShippingAddressSchema,
  isLateForBuyer,
  LABEL_ATTENTION_FAILED_HOURS,
  labelAttentionReasonSchema,
  type AdminCancelRequest,
  type BoxRefund,
  type AdminOrderBox,
  type AdminOrderDetail,
  type AdminOrderListQuery,
  type AdminOrderPage,
  type AdminOrderParcel,
  type AdminOrderSummary,
  type AdminTaxTransaction,
  type LabelAttentionReason,
  type ParcelPayment,
  type ParcelReturnSummary,
  type SendBackRequest,
  type SubOrderStatus,
} from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import { boxOfPart, isOrderHeld, type PartCancelCall, type RefundCall } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { SpendTierService } from '../coupons/spend-tier.service.js';
import { BogoDealService } from '../coupons/bogo-deal.service.js';
import { escapeLike } from '../common/escape-like.js';
import { isRecord } from '../common/is-record.js';
import { paginate } from '../common/pagination.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { StockService } from '../inventory/stock.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { buildStripeTestDashboardUrl } from '../payment/reconciliation.service.js';
import { attentionReasonSql, attentionSql } from '../shipping/labels-admin.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  boxLabels,
  boxRefunds,
  boxSelect,
  orderBox,
  sellerBoxLabel,
  warehouseNames,
  type BoxLabelWithEvents,
} from './box-view.js';
import { campaignEntrySelect, campaignLineView } from './campaign-line.js';
import { lineTitle } from './line-title.js';
import { OrderDocumentsService, type ParcelDocumentsSummary } from './order-documents.service.js';
import { ReturnsService } from './returns.service.js';
import { parcelPayments } from './parcel-payment.js';
import {
  assertTransition,
  cancelLocked,
  cancelOneBox,
  lockSubOrder,
  recordSubOrderChange,
} from './sub-order-change.js';

const detailInclude = {
  subOrders: {
    orderBy: { id: 'asc' },
    include: {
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
          assignedTo: true,
          receivedBy: true,
          withoutCodeReason: true,
          flaggedAt: true,
          flagCheckedAt: true,
          attempts: { where: { reason: { not: null } }, orderBy: { attemptNo: 'asc' } },
        },
      },
    },
  },
  events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.OrderInclude;

type DetailRow = Prisma.OrderGetPayload<{ include: typeof detailInclude }>;
type SubOrderRow = DetailRow['subOrders'][number];
type Refund = NonNullable<AdminOrderParcel['refund']>;

const BEFORE_PICKUP: readonly SubOrderStatus[] = ['pending', 'confirmed', 'packed'];
/** How many buyer accounts one email search may match. */
const EMAIL_MATCHES_MAX = 50;

/**
 * Orders for staff with `order:manage` (plan/42 section 8, OL-7a): search, the whole order with the
 * buyer's details, cancel before pickup and send back after pickup.
 */
@Injectable()
export class AdminOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentOperationsService,
    private readonly stock: StockService,
    @Optional() private readonly spendTiers?: SpendTierService,
    @Optional() private readonly bogoDeals?: BogoDealService,
    @Optional() private readonly documents?: OrderDocumentsService,
    @Optional() private readonly returns?: ReturnsService,
  ) {}

  async list(query: AdminOrderListQuery): Promise<AdminOrderPage> {
    const and: Prisma.OrderWhereInput[] = [];
    if (query.status) and.push({ status: query.status });
    const q = query.q?.trim();
    if (q) {
      const pattern = escapeLike(q);
      // Raw for `email::text`: on the citext column itself Postgres cannot use the search index.
      const buyers = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT "id" FROM "identity"."account"
         WHERE "plane" = 'marketplace' AND "email"::text ILIKE ${`%${pattern}%`}
         ORDER BY "id" LIMIT ${EMAIL_MATCHES_MAX}`);
      and.push({
        OR: [
          { orderNumber: { contains: pattern, mode: 'insensitive' } },
          ...(buyers.length > 0 ? [{ accountId: { in: buyers.map((b) => b.id) } }] : []),
        ],
      });
    }
    if (query.cursor) and.push({ id: { lt: query.cursor } });
    const rows = await this.prisma.order.findMany({
      where: { AND: and },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
      include: { subOrders: { select: { status: true, shipBy: true } } },
    });
    const { page, nextCursor } = paginate(rows, query.limit);
    const emails = await this.emails(page.map((o) => o.accountId));
    const now = new Date();
    return {
      data: page.map((o): AdminOrderSummary => {
        const to = addressViewSchema
          .pick({ fullName: true, city: true, state: true })
          .safeParse(o.shippingAddress);
        return {
          id: o.id,
          orderNumber: o.orderNumber,
          status: o.status,
          placedAt: o.placedAt.toISOString(),
          buyerName: to.success ? to.data.fullName : '',
          buyerEmail: emails.get(o.accountId) ?? null,
          city: to.success ? to.data.city : '',
          state: to.success ? to.data.state : '',
          paymentMethodType: o.paymentMethodType,
          grandTotalMinor: Number(o.grandTotalMinor),
          parcelCount: o.subOrders.length,
          late: !isOrderHeld(o) && o.subOrders.some((s) => isLateForBuyer(s.status, s.shipBy, now)),
          isBeingChecked: isOrderHeld(o) && o.status !== 'cancelled',
        };
      }),
      nextCursor: nextCursor ?? null,
    };
  }

  async get(id: string): Promise<AdminOrderDetail> {
    const order = await this.prisma.order.findUnique({ where: { id }, include: detailInclude });
    if (!order) throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' });
    const ids = order.subOrders.map((s) => s.id);
    const people = [
      order.accountId,
      ...order.subOrders
        .flatMap((s) => s.parcels)
        .flatMap((p) => [p.assignedTo, ...p.attempts.map((a) => a.staffAccountId)]),
      ...order.events.map((e) => e.actorAccountId),
    ].filter((p): p is string => p !== null);
    const [payments, refunds, chargebacks, emails, taxTransactions, docs, warehouses, labels] =
      await Promise.all([
        parcelPayments(this.prisma, ids),
        this.prisma.paymentRefund.findMany({ where: { subOrderId: { in: ids }, returnId: null } }),
        this.prisma.chargeback.findMany({
          where: { subOrderId: { in: ids } },
          orderBy: { openedAt: 'desc' },
        }),
        this.emails(people),
        this.prisma.taxTransaction.findMany({
          where: { subOrderId: { in: ids } },
          orderBy: { createdAt: 'asc' },
        }),
        this.documents ? this.documents.loadForParcels(ids) : Promise.resolve(new Map()),
        warehouseNames(
          this.prisma,
          order.subOrders.flatMap((s) => s.parcels),
        ),
        boxLabels(
          this.prisma,
          order.subOrders.flatMap((s) =>
            s.parcels.flatMap((p) => (p.way === 'carrier' ? p.id : [])),
          ),
        ),
      ]);
    const taxTransactionsOf = new Map<string, AdminTaxTransaction[]>();
    for (const t of taxTransactions) {
      const list = taxTransactionsOf.get(t.subOrderId) ?? [];
      list.push({
        kind: t.kind === 'reversal' ? 'reversal' : 'sale',
        stripeRef: t.stripeRef,
        amountTaxMinor: Number(t.amountTaxMinor),
        createdAt: t.createdAt.toISOString(),
        dashboardUrl: buildStripeTestDashboardUrl(t.stripeRef),
      });
      taxTransactionsOf.set(t.subOrderId, list);
    }
    const refundOf = new Map(
      refunds.flatMap((r): [string, Refund][] =>
        r.parcelId === null
          ? [[r.subOrderId, { status: r.status, amountMinor: Number(r.amountMinor) }]]
          : [],
      ),
    );
    const refundOfBox = boxRefunds(refunds);
    const failedBoxes = new Set(
      refunds.flatMap((r) => (r.status === 'failed' ? (r.parcelId ?? []) : [])),
    );
    const chargebackOf = new Map<string, AdminOrderParcel['chargeback']>();
    for (const cb of chargebacks) {
      if (chargebackOf.has(cb.subOrderId)) continue;
      chargebackOf.set(cb.subOrderId, {
        id: cb.id,
        disputeRef: cb.disputeRef,
        amountMinor: Number(cb.amountMinor),
        feeMinor: Number(cb.feeMinor),
        reason: cb.reason,
        status: cb.status,
        evidenceDueBy: cb.evidenceDueBy?.toISOString() ?? null,
        openedAt: cb.openedAt.toISOString(),
        closedAt: cb.closedAt?.toISOString() ?? null,
        outcome: cb.outcome === 'won' ? 'won' : cb.outcome === 'lost' ? 'lost' : null,
      });
    }
    const address = adminShippingAddressSchema.safeParse(order.shippingAddress);
    const parcelReturns = this.returns
      ? await this.returns.loadParcelReturns(order.subOrders.map((s) => s.id))
      : new Map<string, ParcelReturnSummary[]>();
    const now = new Date();
    const labelIds = [...labels.values()].map((l) => l.id);
    const attentionReasons = new Map<string, LabelAttentionReason>();
    if (labelIds.length > 0) {
      const cutoff24h = new Date(now.getTime() - LABEL_ATTENTION_FAILED_HOURS * 3_600_000);
      const cutoff7d = new Date(now.getTime() - 7 * 86_400_000);
      const flagged = await this.prisma.$queryRaw<
        { id: string; reason: string | null }[]
      >(Prisma.sql`
        SELECT l."id", ${attentionReasonSql(cutoff24h, cutoff7d)} AS "reason"
        FROM "shipping"."label" l
        WHERE l."id" = ANY(${labelIds}::uuid[]) AND ${attentionSql(cutoff24h, cutoff7d)}`);
      for (const row of flagged) {
        const parsed = labelAttentionReasonSchema.safeParse(row.reason);
        if (parsed.success) attentionReasons.set(row.id, parsed.data);
      }
    }
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      isBeingChecked: isOrderHeld(order) && order.status !== 'cancelled',
      placedAt: order.placedAt.toISOString(),
      paymentMethodType: order.paymentMethodType,
      itemsSubtotalMinor: Number(order.itemsSubtotalMinor),
      shippingTotalMinor: Number(order.shippingTotalMinor),
      taxTotalMinor: Number(order.taxTotalMinor),
      discountTotalMinor: Number(order.discountTotalMinor),
      shippingDiscountTotalMinor: Number(order.shippingDiscountTotalMinor),
      grandTotalMinor: Number(order.grandTotalMinor),
      buyer: { accountId: order.accountId, email: emails.get(order.accountId) ?? null },
      shippingAddress: address.success ? address.data : null,
      parcels: order.subOrders.map((s) =>
        toParcel(
          s,
          payments.get(s.id) ?? 'ok',
          refundOf.get(s.id) ?? null,
          chargebackOf.get(s.id) ?? null,
          emails,
          warehouses,
          { refunds: refundOfBox, failed: failedBoxes, labels, attentionReasons },
          now,
          taxTransactionsOf.get(s.id) ?? [],
          docs.get(s.id),
          parcelReturns.get(s.id) ?? [],
        ),
      ),
      events: order.events.map((e) => ({
        id: e.id,
        subOrderId: e.subOrderId,
        type: e.type,
        actorType: e.actorType,
        actorEmail: e.actorAccountId === null ? null : (emails.get(e.actorAccountId) ?? null),
        payload: isRecord(e.payload) ? e.payload : {},
        createdAt: e.createdAt.toISOString(),
      })),
      spendTiers: this.spendTiers ? await this.spendTiers.getOrderSpendTiers(order.id) : [],
      deals: this.bogoDeals ? await this.bogoDeals.getOrderDeals(order.id) : [],
    };
  }

  /**
   * Before pickup (owner decision 2026-11-26). The hold is released after the commit. With a box id
   * only that box, after another one has left: its items are refunded (plan/50 SH-T16).
   */
  async cancel(
    actor: Actor,
    subOrderId: string,
    body: AdminCancelRequest,
    meta: RequestMeta,
  ): Promise<AdminOrderDetail> {
    const by = { type: 'staff', accountId: actor.accountId } as const;
    const deps = { payments: this.payments, stock: this.stock };
    const { boxId } = body;
    if (boxId !== undefined) {
      const { orderId, call } = await this.prisma.$transaction(
        async (tx): Promise<{ orderId: string; call: RefundCall | null }> => {
          const sub = await lockSubOrder(tx, { id: subOrderId }, body.expectedUpdatedAt);
          const cancel = { reason: body.reason, note: body.note };
          const call = await cancelOneBox(tx, deps, sub, boxId, by, cancel, meta);
          return { orderId: sub.orderId, call };
        },
      );
      if (call) void this.payments.finishRefund(call, by);
      return this.get(orderId);
    }
    const { orderId, call } = await this.prisma.$transaction(
      async (tx): Promise<{ orderId: string; call: PartCancelCall | null }> => {
        const sub = await lockSubOrder(tx, { id: subOrderId }, body.expectedUpdatedAt);
        assertTransition(sub.status, 'cancelled', 'staff');
        // The note is for staff; the seller reads only the reason.
        const call = await cancelLocked(
          tx,
          deps,
          sub,
          by,
          { reason: body.reason, note: null },
          meta,
          { staffOnly: { note: body.note } },
        );
        return { orderId: sub.orderId, call };
      },
    );
    if (call) void this.payments.finishCancel(call, by);
    return this.get(orderId);
  }

  /**
   * After pickup (owner decision 2026-11-26): the same way back as a failed delivery, for one box or
   * every box that is with delivery. The staff member keeps it until the seller confirms it; the
   * buyer gets back all that was paid for it.
   */
  async sendBack(
    actor: Actor,
    subOrderId: string,
    body: SendBackRequest,
    meta: RequestMeta,
  ): Promise<AdminOrderDetail> {
    const by = { type: 'staff', accountId: actor.accountId } as const;
    const { orderId, calls } = await this.prisma.$transaction(
      async (tx): Promise<{ orderId: string; calls: RefundCall[] }> => {
        const sub = await lockSubOrder(tx, { id: subOrderId }, body.expectedUpdatedAt);
        assertTransition(sub.status, 'returning', 'staff');
        const boxCount = sub.parcels.length;
        const back = sub.parcels.filter(
          (p) => p.status === 'picked_up' && (body.boxId === undefined || p.id === body.boxId),
        );
        if (back.length === 0) {
          throw new AppError('INVALID_TRANSITION', 409, { detail: 'the box is not with delivery' });
        }
        const calls: RefundCall[] = [];
        for (const box of back) {
          const { call } = await this.payments.startBoxBack(
            tx,
            { id: box.id, subOrderId: sub.id, boxCount },
            false,
          );
          if (call) calls.push(call);
          await recordSubOrderChange(
            tx,
            sub,
            by,
            meta,
            'returning',
            DomainEvent.SUBORDER_RETURNING,
            { sentBackReason: body.reason, ...boxOfPart(box.boxNo, boxCount) },
            { staffOnly: { note: body.note } },
          );
        }
        return { orderId: sub.orderId, calls };
      },
    );
    for (const call of calls) void this.payments.finishRefund(call, by);
    return this.get(orderId);
  }

  /** Emails of accounts that still exist. */
  private async emails(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.account.findMany({
      where: { id: { in: [...new Set(ids)] }, deletedAt: null },
      select: { id: true, email: true },
    });
    return new Map(rows.map((r) => [r.id, r.email]));
  }
}

interface BoxRefunds {
  refunds: ReadonlyMap<string, BoxRefund>;
  /** Refused by the bank. */
  failed: ReadonlySet<string>;
  /** The label of each carrier box (plan/50 SH-T37). */
  labels: ReadonlyMap<string, BoxLabelWithEvents>;
  /** Attention reasons keyed by labelId (plan/50 SH5b). */
  attentionReasons?: ReadonlyMap<string, LabelAttentionReason>;
}

function toBox(
  p: SubOrderRow['parcels'][number],
  partStatus: SubOrderStatus,
  emails: ReadonlyMap<string, string>,
  warehouses: ReadonlyMap<string, string>,
  refunds: BoxRefunds,
  now: Date,
): AdminOrderBox {
  const label = refunds.labels.get(p.id) ?? null;
  return {
    ...orderBox(p, {
      by: 'staff',
      partStatus,
      now,
      refund: refunds.refunds.get(p.id) ?? null,
      label,
    }),
    label: sellerBoxLabel(label),
    labelSize: null,
    labelCharges: false,
    warehouseName: p.warehouseId === null ? null : (warehouses.get(p.warehouseId) ?? null),
    parcelCode: p.parcelCode,
    assignedTo:
      p.assignedTo === null ? null : { id: p.assignedTo, email: emails.get(p.assignedTo) ?? '' },
    attempts: p.attempts.flatMap((a) =>
      a.reason === null
        ? []
        : [
            {
              attemptNo: a.attemptNo,
              reason: a.reason,
              note: a.note,
              staffEmail: emails.get(a.staffAccountId) ?? null,
              createdAt: a.createdAt.toISOString(),
            },
          ],
    ),
    receivedBy: p.receivedBy,
    withoutCodeReason: p.withoutCodeReason,
    flaggedAt: p.flaggedAt?.toISOString() ?? null,
    flagCheckedAt: p.flagCheckedAt?.toISOString() ?? null,
    canSendBack: p.status === 'picked_up',
    // Only the seller splits a box.
    canSplit: false,
    refundFailed: refunds.failed.has(p.id),
    attentionReason: label ? (refunds.attentionReasons?.get(label.id) ?? null) : null,
    updatedAt: p.updatedAt.toISOString(),
    canMarkLost:
      p.way === 'carrier' &&
      label?.status === 'bought' &&
      (p.status === 'waiting' || p.status === 'packed' || p.status === 'picked_up'),
  };
}

function toParcel(
  s: SubOrderRow,
  payment: ParcelPayment,
  refund: Refund | null,
  chargeback: AdminOrderParcel['chargeback'],
  emails: ReadonlyMap<string, string>,
  warehouses: ReadonlyMap<string, string>,
  boxRefund: BoxRefunds,
  now: Date,
  taxTransactions: AdminTaxTransaction[] = [],
  docSummary?: ParcelDocumentsSummary,
  returns: ParcelReturnSummary[] = [],
): AdminOrderParcel {
  const boxes = s.parcels.map((p) => toBox(p, s.status, emails, warehouses, boxRefund, now));
  const first = boxes[0];
  return {
    id: s.id,
    replacementOfReturnNumber: s.replacementOf?.returnNumber ?? null,
    sellerName: s.sellerNameSnapshot,
    status: s.status,
    shipBy: s.shipBy?.toISOString() ?? null,
    late: isLateForBuyer(s.status, s.shipBy, now) || boxes.some((b) => b.late),
    itemsSubtotalMinor: Number(s.itemsSubtotalMinor),
    platformDiscountMinor: Number(s.platformDiscountMinor),
    sellerDiscountMinor: Number(s.sellerDiscountMinor),
    platformShippingDiscountMinor: Number(s.platformShippingDiscountMinor),
    sellerShippingDiscountMinor: Number(s.sellerShippingDiscountMinor),
    shippingMinor: Number(s.shippingMinor),
    taxMinor: Number(s.taxMinor),
    totalMinor: Number(s.totalMinor),
    commissionMinor: s.commissionMinor === null ? null : Number(s.commissionMinor),
    lines: s.lines.map((l) => ({
      id: l.id,
      title: lineTitle(l.titleSnapshot),
      qty: l.qty,
      unitPriceMinor: Number(l.unitPriceMinor),
      lineTotalMinor: Number(l.lineTotalMinor),
      dealDiscountMinor: Number(l.dealDiscountMinor),
      volumeBps: l.volumeBps,
      taxCode: l.taxCode,
      taxMinor: Number(l.taxMinor),
      platformDiscountMinor: Number(l.platformDiscountMinor),
      sellerDiscountMinor: Number(l.sellerDiscountMinor),
      ...campaignLineView(l),
    })),
    // plan/33 TX-T19: only parcels taxed by Stripe Tax (or exempt) have a tax block.
    tax:
      s.taxCalculationRef !== null || s.taxExempt
        ? {
            shippingTaxMinor: Number(s.shippingTaxMinor),
            exempt: s.taxExempt,
            calculationRef: s.taxCalculationRef,
            transactions: taxTransactions,
          }
        : null,
    boxes,
    parcelCode: first?.parcelCode ?? null,
    assignedTo: first?.assignedTo ?? null,
    attempts: first?.attempts ?? [],
    receivedBy: first?.receivedBy ?? null,
    withoutCodeReason: first?.withoutCodeReason ?? null,
    flaggedAt: first?.flaggedAt ?? null,
    flagCheckedAt: first?.flagCheckedAt ?? null,
    payment,
    refund,
    chargeback,
    cancelledBy: s.cancelledBy,
    cancelReason: s.cancelReason,
    cancelNote: s.cancelNote,
    // The settle job finishes a running capture; until then nothing else may happen.
    canCancel: BEFORE_PICKUP.includes(s.status) && payment !== 'checking',
    canSendBack: s.parcels.some((p) => p.status === 'picked_up'),
    updatedAt: s.updatedAt.toISOString(),
    documents: docSummary?.documents ?? [],
    documentStatus: docSummary?.documentStatus ?? 'none',
    returns,
  };
}

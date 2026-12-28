import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import {
  SELLER_ORDER_TABS,
  SELLER_ORDER_TAB_STATUSES,
  BOX_LATER_PACK_DAYS,
  addressViewSchema,
  boxNoOf,
  canSplitBox,
  cancelStatusOf,
  isBoxLate,
  labelSizeHint,
  OPEN_LABEL_STATUSES,
  variantDimsSchema,
  type LabelSizeHint,
  sellerOrderEventSchema,
  type LabelFileLink,
  type ParcelPayment,
  type RequestLabel,
  type SellerOrderCancelRequest,
  type VoidLabel,
  type SellerOrderCounts,
  type SellerOrderReceivedBackRequest,
  type SellerOrderDetail,
  type SellerOrderSettings,
  type SellerOrderSplitRequest,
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
  isOrderHeld,
  moveBoxes,
  partPaymentOf,
  recordBoxChange,
  splitBox,
  type PartCancelCall,
  type RefundCall,
} from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { SpendTierService } from '../coupons/spend-tier.service.js';
import { BogoDealService } from '../coupons/bogo-deal.service.js';
import { escapeLike } from '../common/escape-like.js';
import { paginate } from '../common/pagination.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { StockService } from '../inventory/stock.service.js';
import { LabelOperationsService } from '../payment/label-operations.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PLATFORM_SHIPPING_ID } from '../shipping/shipping-price.service.js';
import {
  boxLabels,
  boxSelect,
  orderBox,
  sellerBoxLabel,
  warehouseNames,
  type BoxLabelRow,
} from './box-view.js';
import { campaignEntrySelect, campaignLineView } from './campaign-line.js';
import { lineTitle } from './line-title.js';
import { OrderDocumentsService } from './order-documents.service.js';
import { ReturnsService } from './returns.service.js';
import { parcelPayments } from './parcel-payment.js';
import { generateParcelCode } from './parcel-code.js';
import {
  assertNotOnHold,
  assertTransition,
  cancelLocked,
  cancelOneBox,
  lockSubOrder,
  recordSubOrderChange,
  type LockedSubOrder,
} from './sub-order-change.js';
import { assertMemberCan, ownSellerWhere } from '../seller/acting-seller.js';

const include = {
  order: {
    select: {
      orderNumber: true,
      placedAt: true,
      shippingAddress: true,
      paymentMethodType: true,
      heldAt: true,
      holdReleasedAt: true,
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
      splitFromId: true,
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

/** The others arrived, but the seller still has to get one back (plan/50 SH3). */
const COMING_BACK = {
  status: 'delivered',
  parcels: { some: { status: 'returning' } },
} satisfies Prisma.SubOrderWhereInput;

/** The same rule as `sellerOrderTabOf`, for the database. */
function tabWhere(tab: SellerOrderTab): Prisma.SubOrderWhereInput {
  const byStatus = { status: { in: SELLER_ORDER_TAB_STATUSES[tab] } };
  if (tab === 'to_pack') return { OR: [byStatus, STILL_TO_PACK] };
  if (tab === 'with_delivery') {
    return { OR: [{ AND: [byStatus, { NOT: STILL_TO_PACK }] }, COMING_BACK] };
  }
  if (tab === 'delivered') return { AND: [byStatus, { NOT: COMING_BACK }] };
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
    @Optional() private readonly labels?: LabelOperationsService,
  ) {}

  /**
   * The seller of this account. A suspended seller keeps fulfilling what was sold (plan/42 section
   * 10) although the suspension took the seller grant away, so ownership decides there.
   */
  private async sellerIdOf(
    actor: Actor,
    permission: Permission = Permission.SELLER_ORDER_FULFIL,
  ): Promise<string> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true, status: true, deletedAt: true },
    });
    if (!seller || seller.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'seller not found' });
    }
    if (seller.status === 'draft' || seller.status === 'in_review') {
      throw new AppError('SELLER_NOT_APPROVED', 403, { detail: 'seller was never approved' });
    }
    if (seller.status === 'approved') {
      assertCan(actor, permission, { sellerId: seller.id });
    }
    assertMemberCan(actor, seller.id, permission);
    return seller.id;
  }

  async list(actor: Actor, query: SellerOrdersListQuery): Promise<SellerOrdersPage> {
    const sellerId = await this.sellerIdOf(actor);
    const search: Prisma.SubOrderWhereInput = query.q
      ? { order: { orderNumber: { contains: escapeLike(query.q), mode: 'insensitive' } } }
      : {};
    const oldestFirst = OPEN_TABS.includes(query.tab);
    const [rows, grouped, stillToPack, comingBack] = await Promise.all([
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
      this.prisma.subOrder.count({ where: { sellerId, ...COMING_BACK, ...search } }),
    ]);
    const perStatus = new Map(grouped.map((g) => [g.status, g._count._all]));
    const count = (tab: (typeof SELLER_ORDER_TABS)[number]): number =>
      SELLER_ORDER_TAB_STATUSES[tab].reduce((n, s) => n + (perStatus.get(s) ?? 0), 0);
    const counts: SellerOrderCounts = {
      to_confirm: count('to_confirm'),
      to_pack: count('to_pack') + stillToPack,
      waiting_pickup: count('waiting_pickup'),
      with_delivery: count('with_delivery') - stillToPack + comingBack,
      delivered: count('delivered') - comingBack,
      cancelled: count('cancelled'),
      returned: count('returned'),
    };
    const { page, nextCursor } = paginate(rows, query.limit);
    const [payments, warehouses, labels] = await Promise.all([
      this.paymentsOf(page),
      this.warehousesOf(page),
      this.labelsOf(page),
    ]);
    return {
      data: page.map((sub) => toSummary(sub, payments, warehouses, labels)),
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

  /** The labels of the carrier boxes (plan/50 SH-T37). */
  private labelsOf(rows: SubOrderRow[]): Promise<ReadonlyMap<string, BoxLabelRow>> {
    return boxLabels(
      this.prisma,
      rows.flatMap((r) => r.parcels.filter((p) => p.way === 'carrier').map((p) => p.id)),
    );
  }

  /** Only a part with a packed box, and none gone yet, waits for its money. */
  private paymentsOf(rows: SubOrderRow[]): Promise<Map<string, ParcelPayment>> {
    const ids = rows.filter((r) => cancelStatus(r) === 'packed').map((r) => r.id);
    return ids.length > 0 ? parcelPayments(this.prisma, ids) : Promise.resolve(new Map());
  }

  /**
   * For each carrier box that waits for its label: the start values of the form (SH-T41) and
   * whether "Get label" charges the buyer's card now (SH-T38, `partPaymentOf`).
   */
  private async labelHintsOf(
    sub: SubOrderRow,
  ): Promise<ReadonlyMap<string, { size: LabelSizeHint; charges: boolean }>> {
    const boxes = sub.parcels.filter((p) => p.way === 'carrier' && p.status === 'waiting');
    if (boxes.length === 0 || sub.status === 'pending') return new Map();
    const variantOf = new Map(sub.lines.map((l) => [l.id, l.variantId]));
    const [variants, settings, capture] = await Promise.all([
      this.prisma.variant.findMany({
        where: { id: { in: [...new Set(variantOf.values())] } },
        select: { id: true, weightG: true, dims: true },
      }),
      this.prisma.platformShipping.findUniqueOrThrow({
        where: { id: PLATFORM_SHIPPING_ID },
        select: { defaultWeightG: true },
      }),
      this.prisma.paymentCapture.findUnique({
        where: { subOrderId: sub.id },
        select: { status: true },
      }),
    ]);
    const variantById = new Map(variants.map((v) => [v.id, v]));
    const charges =
      partPaymentOf(
        {
          isReplacement: sub.replacementOf !== null,
          isCard: sub.order.paymentMethodType === 'card',
          walletPaidMinor: sub.walletPaidMinor,
          amounts: { totalMinor: sub.totalMinor },
        },
        capture?.status,
      ) === 'card';
    return new Map(
      boxes.map((box) => {
        const units = box.lines.map((l) => {
          const variantId = variantOf.get(l.orderLine.id);
          const variant = variantId === undefined ? undefined : variantById.get(variantId);
          const dims = variantDimsSchema.safeParse(variant?.dims);
          return {
            qty: l.qty,
            weightG: variant?.weightG ?? null,
            dims: dims.success ? dims.data : null,
          };
        });
        return [box.id, { size: labelSizeHint(units, settings.defaultWeightG), charges }];
      }),
    );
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
    const summary = toSummary(
      sub,
      await this.paymentsOf([sub]),
      await this.warehousesOf([sub]),
      await this.labelsOf([sub]),
    );
    const hints = await this.labelHintsOf(sub);
    return {
      ...summary,
      boxes: summary.boxes.map((b) => {
        const hint = hints.get(b.id);
        return hint ? { ...b, labelSize: hint.size, labelCharges: hint.charges } : b;
      }),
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
      assertNotOnHold(sub);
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
      assertNotOnHold(sub);
      await ensureBoxes(tx, id);
      const boxes = await tx.parcel.findMany({
        where: { subOrderId: id },
        select: { id: true, boxNo: true, status: true, way: true },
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
      // plan/50 SH-T37: a carrier box is packed by buying its label. Also in "pack all", and
      // before anything moves, so the order is never half packed.
      if (toPack.some((b) => b.way === 'carrier')) {
        throw AppError.conflict('LABEL_NEEDED', 'a carrier box is packed by buying its label');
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

  /**
   * "Send the rest later" (plan/50 SH-P6): units leave a waiting box and get one of their own, with
   * a later date. No money moves; the delivery price stays.
   */
  async split(
    actor: Actor,
    id: string,
    body: SellerOrderSplitRequest,
    meta: RequestMeta,
  ): Promise<SellerOrderDetail> {
    const sellerId = await this.sellerIdOf(actor, Permission.SELLER_SHIPMENTS_MANAGE);
    await this.prisma.$transaction(async (tx) => {
      const sub = await lockSubOrder(tx, { id, sellerId }, body.expectedUpdatedAt);
      assertNotOnHold(sub);
      const part = await tx.subOrder.findUniqueOrThrow({
        where: { id },
        select: {
          order: { select: { paymentMethodType: true } },
          parcels: {
            select: {
              id: true,
              boxNo: true,
              status: true,
              splitFromId: true,
              lines: { select: { qty: true } },
            },
          },
        },
      });
      const box = part.parcels.find((p) => p.id === body.boxId);
      if (!box) {
        throw new AppError('PARCEL_NOT_FOUND', 404, { detail: 'no such box in this order' });
      }
      const allowed = canSplitBox(
        {
          status: sub.status,
          isCod: part.order.paymentMethodType === 'cod',
          isReplacement: sub.replacementOfReturnId !== null,
          boxCount: part.parcels.length,
        },
        {
          status: box.status,
          units: box.lines.reduce((n, l) => n + l.qty, 0),
          isSplit: box.splitFromId !== null,
        },
      );
      if (!allowed) {
        throw new AppError('INVALID_TRANSITION', 409, { detail: 'the box cannot be split' });
      }
      // Its label was quoted for what is in it now (plan/50 SH-T37).
      const openLabel = await tx.shippingLabel.count({
        where: { parcelId: box.id, status: { in: [...OPEN_LABEL_STATUSES] } },
      });
      if (openLabel > 0) {
        throw AppError.conflict('LABEL_PENDING', 'the box has a label that is being bought');
      }
      const later = await splitBox(tx, box.id, body.items, BOX_LATER_PACK_DAYS);
      if (later === false) {
        throw AppError.validation([
          { field: 'items', rule: 'box_units', message: 'validation.box_units' },
        ]);
      }
      // The version other screens check.
      await tx.subOrder.update({ where: { id }, data: { updatedAt: new Date() } });
      await recordBoxChange(tx, {
        sub,
        boxId: later.id,
        actor: {
          type: 'seller',
          accountId: actor.accountId,
          ip: meta.ip,
          correlationId: meta.correlationId,
        },
        type: 'box_split',
        eventName: DomainEvent.SUBORDER_BOX_SPLIT,
        payload: {
          ...boxOfPart(later.boxNo, part.parcels.length + 1),
          packBy: later.packBy.toISOString(),
        },
        after: { fromBoxNo: box.boxNo, units: body.items.reduce((n, i) => n + i.qty, 0) },
      });
    });
    return this.detail(sellerId, id);
  }

  /**
   * "Get label" of a waiting carrier box (plan/50 SH-T37): the card is charged if the part is not
   * paid yet, the label bought, the box packed. A declined card or a refusal of the carrier shows
   * on the box (`label.failureCode`); refusals before anything is written are errors.
   */
  async requestLabel(
    actor: Actor,
    id: string,
    boxId: string,
    body: RequestLabel,
  ): Promise<SellerOrderDetail> {
    const sellerId = await this.sellerIdOf(actor, Permission.SELLER_SHIPMENTS_MANAGE);
    await this.boxOfSeller(sellerId, id, boxId, body.expectedUpdatedAt);
    const { expectedUpdatedAt: _version, ...size } = body;
    await this.carrierLabels().request(boxId, size, { type: 'seller', accountId: actor.accountId });
    return this.detail(sellerId, id);
  }

  /** "Void label" of a packed carrier box that has not left (plan/50 SH-T49). */
  async voidLabel(
    actor: Actor,
    id: string,
    boxId: string,
    body: VoidLabel,
  ): Promise<SellerOrderDetail> {
    const sellerId = await this.sellerIdOf(actor, Permission.SELLER_SHIPMENTS_MANAGE);
    await this.boxOfSeller(sellerId, id, boxId, body.expectedUpdatedAt);
    await this.carrierLabels().void(boxId, { type: 'seller', accountId: actor.accountId });
    return this.detail(sellerId, id);
  }

  /** A 5-minute link to the label file of a box (plan/50 SH-T44). */
  async labelFile(actor: Actor, id: string, boxId: string): Promise<LabelFileLink> {
    const sellerId = await this.sellerIdOf(actor, Permission.SELLER_SHIPMENTS_MANAGE);
    await this.boxOfSeller(sellerId, id, boxId, null);
    const label = (await boxLabels(this.prisma, [boxId])).get(boxId);
    if (!label || (label.status !== 'bought' && label.status !== 'void_pending')) {
      throw new AppError('LABEL_NOT_FOUND', 404, { detail: 'the box has no label' });
    }
    return this.carrierLabels().fileLink(label.id);
  }

  private carrierLabels(): LabelOperationsService {
    if (!this.labels) {
      throw AppError.conflict('CARRIER_NOT_AVAILABLE', 'no carrier service is set up');
    }
    return this.labels;
  }

  /** Another shop's box is simply not there. `null`: no version check (a read). */
  private async boxOfSeller(
    sellerId: string,
    id: string,
    boxId: string,
    expectedUpdatedAt: string | null,
  ): Promise<void> {
    const sub = await this.prisma.subOrder.findFirst({
      where: { id, sellerId },
      select: { updatedAt: true, parcels: { where: { id: boxId }, select: { id: true } } },
    });
    if (!sub) throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' });
    if (sub.parcels.length === 0) {
      throw new AppError('PARCEL_NOT_FOUND', 404, { detail: 'no such box in this order' });
    }
    if (expectedUpdatedAt !== null && sub.updatedAt.toISOString() !== expectedUpdatedAt) {
      throw AppError.conflict('CONFLICT', 'the order was changed; reload and try again');
    }
  }

  /**
   * Owner decision 2026-11-25: cancelled at once; the card hold is released afterwards. With a box
   * id only that box, after another one has left: its items are refunded (plan/50 SH-T16).
   */
  async cancel(
    actor: Actor,
    id: string,
    body: SellerOrderCancelRequest,
    meta: RequestMeta,
  ): Promise<SellerOrderDetail> {
    const sellerId = await this.sellerIdOf(actor);
    const by = { type: 'seller', accountId: actor.accountId } as const;
    const cancel = { reason: body.reason, note: body.note ?? null };
    const deps = { payments: this.payments, stock: this.stock };
    const { boxId } = body;
    if (boxId !== undefined) {
      const refund = await this.prisma.$transaction(async (tx): Promise<RefundCall | null> => {
        const sub = await lockSubOrder(tx, { id, sellerId }, body.expectedUpdatedAt);
        return cancelOneBox(tx, deps, sub, boxId, by, cancel, meta);
      });
      if (refund) void this.payments.finishRefund(refund, by);
      return this.detail(sellerId, id);
    }
    const call = await this.prisma.$transaction(async (tx): Promise<PartCancelCall | null> => {
      const sub = await this.lock(tx, sellerId, id, body.expectedUpdatedAt, 'cancelled');
      return cancelLocked(tx, deps, sub, by, cancel, meta);
    });
    if (call) {
      // Not awaited: the seller does not wait for the bank.
      void this.payments.finishCancel(call, by);
    }
    return this.detail(sellerId, id);
  }

  /**
   * What could not be delivered is in the seller's hands again (OL-D9): one box, or every box that
   * is on its way back.
   */
  async receivedBack(
    actor: Actor,
    id: string,
    body: SellerOrderReceivedBackRequest,
    meta: RequestMeta,
  ): Promise<SellerOrderDetail> {
    const sellerId = await this.sellerIdOf(actor);
    await this.prisma.$transaction(async (tx) => {
      const sub = await lockSubOrder(tx, { id, sellerId }, body.expectedUpdatedAt);
      const back = sub.parcels.filter(
        (p) => p.status === 'returning' && (body.boxId === undefined || p.id === body.boxId),
      );
      if (back.length === 0) {
        throw new AppError('INVALID_TRANSITION', 409, { detail: 'nothing is on its way back' });
      }
      for (const box of back) {
        await moveBoxes(tx, { subOrderId: id, id: box.id, from: ['returning'] }, 'returned');
        if (body.condition === 'ok') await this.stock.returnBoxToStock(tx, box.id);
        await this.changed(tx, sub, actor, meta, 'returned', DomainEvent.SUBORDER_RETURNED, {
          condition: body.condition,
          ...boxOfPart(box.boxNo, sub.parcels.length),
        });
      }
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
  labels: ReadonlyMap<string, BoxLabelRow>,
): SellerOrderSummary {
  // Name and city only: the platform delivers, the seller never needs the address.
  const address = addressViewSchema
    .pick({ fullName: true, city: true })
    .safeParse(sub.order.shippingAddress);
  const now = new Date();
  // plan/55: the ship-by day starts when the check is done.
  const paymentCheck = isOrderHeld(sub.order) && sub.status !== 'cancelled';
  // What has to be packed next: a box that is sent later has its own day (plan/50 SH-P6).
  const packBy = sub.parcels
    .filter((p) => p.status === 'waiting')
    .flatMap((p) => p.packBy ?? sub.shipBy ?? [])
    .sort((a, b) => a.getTime() - b.getTime())[0];
  const part = {
    status: sub.status,
    isCod: sub.order.paymentMethodType === 'cod',
    isReplacement: sub.replacementOf !== null,
    boxCount: sub.parcels.length,
  };
  return {
    id: sub.id,
    replacementOfReturnNumber: sub.replacementOf?.returnNumber ?? null,
    orderNumber: sub.order.orderNumber,
    status: sub.status,
    paymentCheck,
    placedAt: sub.order.placedAt.toISOString(),
    shipBy: paymentCheck ? null : ((packBy ?? sub.shipBy)?.toISOString() ?? null),
    late: !paymentCheck && packBy !== undefined && isBoxLate({ status: 'waiting', packBy }, now),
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
      // The seller does not see what the buyer pays or gets back.
      ...orderBox(p, {
        by: 'seller',
        partStatus: sub.status,
        now,
        refund: null,
        label: labels.get(p.id) ?? null,
      }),
      label: sellerBoxLabel(labels.get(p.id)),
      // Filled in on the order page only (`labelHintsOf`).
      labelSize: null,
      labelCharges: false,
      parcelCode: p.parcelCode,
      warehouseName: p.warehouseId === null ? null : (warehouses.get(p.warehouseId) ?? null),
      canSplit:
        !paymentCheck &&
        canSplitBox(part, {
          status: p.status,
          units: p.lines.reduce((n, l) => n + l.qty, 0),
          isSplit: p.splitFromId !== null,
        }),
    })),
    paymentFailed: payments.get(sub.id) === 'blocked',
    cancelReason: sub.cancelReason,
    returnReason: sub.parcels.some((p) => p.status === 'returning' || p.status === 'returned')
      ? (sub.parcels
          .filter((p) => p.status === 'returning' || p.status === 'returned')
          .flatMap((p) => p.attempts)[0]?.reason ?? null)
      : null,
    updatedAt: sub.updatedAt.toISOString(),
  };
}

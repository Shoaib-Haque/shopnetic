import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import {
  SELLER_ORDER_TABS,
  SELLER_ORDER_TAB_STATUSES,
  addressViewSchema,
  canTransition,
  sellerOrderEventSchema,
  type ParcelPayment,
  type SellerCancelReason,
  type SellerOrderCancelRequest,
  type SellerOrderCounts,
  type SellerOrderReceivedBackRequest,
  type SellerOrderDetail,
  type SellerOrderSettings,
  type SellerOrderSummary,
  type SellerOrdersListQuery,
  type SellerOrdersPage,
  type SubOrderStatus,
} from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import { syncOrderStatus, type VoidCall } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { paginate } from '../common/pagination.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { StockService } from '../inventory/stock.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lineTitle } from './line-title.js';
import { parcelPayments } from './parcel-payment.js';
import { generateParcelCode } from './parcel-code.js';

const include = {
  order: {
    select: {
      orderNumber: true,
      placedAt: true,
      shippingAddress: true,
      paymentMethodType: true,
    },
  },
  lines: { orderBy: { id: 'asc' } },
  parcel: {
    select: {
      parcelCode: true,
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

/** Not sellable any more, so these units do not go back to stock (plan/42 section 13, 1.4). */
const NO_RESTOCK: readonly SellerCancelReason[] = ['out_of_stock', 'damaged'];
/** Oldest first: what is due soonest is on top. The finished ones are newest first. */
const OPEN_TABS: readonly string[] = ['to_confirm', 'to_pack', 'waiting_pickup', 'with_delivery'];
const PARCEL_CODE_TRIES = 5;

interface LockedSubOrder {
  id: string;
  orderId: string;
  sellerId: string;
  status: SubOrderStatus;
  shipBy: Date | null;
  order: { checkoutSessionId: string };
  lines: { offerId: string }[];
}

@Injectable()
export class SellerOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentOperationsService,
    private readonly stock: StockService,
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
    const [rows, grouped] = await Promise.all([
      this.prisma.subOrder.findMany({
        where: {
          sellerId,
          status: { in: SELLER_ORDER_TAB_STATUSES[query.tab] },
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
    ]);
    const perStatus = new Map(grouped.map((g) => [g.status, g._count._all]));
    const count = (tab: (typeof SELLER_ORDER_TABS)[number]): number =>
      SELLER_ORDER_TAB_STATUSES[tab].reduce((n, s) => n + (perStatus.get(s) ?? 0), 0);
    const counts: SellerOrderCounts = {
      to_confirm: count('to_confirm'),
      to_pack: count('to_pack'),
      waiting_pickup: count('waiting_pickup'),
      with_delivery: count('with_delivery'),
      delivered: count('delivered'),
      cancelled: count('cancelled'),
      returned: count('returned'),
    };
    const { page, nextCursor } = paginate(rows, query.limit);
    const payments = await this.paymentsOf(page);
    return {
      data: page.map((sub) => toSummary(sub, payments)),
      nextCursor: nextCursor ?? null,
      counts,
    };
  }

  /** Only a packed parcel waits for its money. */
  private paymentsOf(rows: SubOrderRow[]): Promise<Map<string, ParcelPayment>> {
    const ids = rows.filter((r) => r.status === 'packed').map((r) => r.id);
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
      ...toSummary(sub, await this.paymentsOf([sub])),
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
      })),
      events: events.flatMap((e) => {
        const type = sellerOrderEventSchema.shape.type.safeParse(e.type);
        return type.success
          ? [
              {
                id: e.id,
                type: type.data,
                actorType: e.actorType,
                createdAt: e.createdAt.toISOString(),
              },
            ]
          : [];
      }),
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

  async pack(
    actor: Actor,
    id: string,
    expectedUpdatedAt: string,
    meta: RequestMeta,
  ): Promise<SellerOrderDetail> {
    const sellerId = await this.sellerIdOf(actor);
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lock(tx, sellerId, id, expectedUpdatedAt, 'packed');
      await this.createParcel(tx, id);
      await tx.subOrder.update({
        where: { id },
        data: { status: 'packed', packedAt: new Date() },
      });
      await this.changed(tx, sub, actor, meta, 'packed', DomainEvent.SUBORDER_PACKED, {});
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
      // First, because it refuses while a capture is running (409 PAYMENT_PENDING).
      const voidCall = await this.payments.beginVoid(tx, id);
      await tx.subOrder.update({
        where: { id },
        data: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: 'seller',
          cancelReason: body.reason,
          cancelNote: body.note ?? null,
        },
      });
      if (!NO_RESTOCK.includes(body.reason)) {
        await this.stock.returnToStock(
          tx,
          sub.order.checkoutSessionId,
          sub.lines.map((l) => l.offerId),
        );
      }
      await this.changed(tx, sub, actor, meta, 'cancelled', DomainEvent.SUBORDER_CANCELLED, {
        reason: body.reason,
      });
      return voidCall;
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
      await tx.subOrder.update({
        where: { id },
        data: { status: 'returned', returnedAt: new Date() },
      });
      if (body.condition === 'ok') {
        await this.stock.returnToStock(
          tx,
          sub.order.checkoutSessionId,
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
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${id}::uuid FOR UPDATE`,
    );
    const sub = await tx.subOrder.findFirst({
      where: { id, sellerId },
      include: {
        order: { select: { checkoutSessionId: true } },
        lines: { select: { offerId: true } },
      },
    });
    if (!sub) throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' });
    if (sub.updatedAt.toISOString() !== expectedUpdatedAt) {
      throw AppError.conflict('CONFLICT', 'the order was changed; reload and try again');
    }
    const allowed = canTransition(sub.status, to, 'seller');
    if (!allowed.allowed) {
      throw new AppError('INVALID_TRANSITION', 409, {
        detail: `${sub.status} -> ${to} is not allowed (${allowed.code})`,
      });
    }
    return sub;
  }

  /** Parent status, event, outbox and audit of one change, in its transaction. */
  private async changed(
    tx: Prisma.TransactionClient,
    sub: LockedSubOrder,
    actor: Actor,
    meta: RequestMeta,
    to: 'confirmed' | 'packed' | 'cancelled' | 'returned',
    eventName: DomainEvent,
    payload: Record<string, string>,
  ): Promise<void> {
    await syncOrderStatus(tx, sub.orderId);
    await tx.orderEvent.create({
      data: {
        orderId: sub.orderId,
        subOrderId: sub.id,
        type: to,
        payload,
        actorType: 'seller',
        actorAccountId: actor.accountId,
      },
    });
    await tx.orderOutbox.create({
      data: {
        aggregateType: 'sub_order',
        aggregateId: sub.id,
        eventType: eventName,
        payload: { orderId: sub.orderId, subOrderId: sub.id, sellerId: sub.sellerId, ...payload },
      },
    });
    await tx.auditEvent.create({
      data: {
        actorAccountId: actor.accountId,
        action: `orders.suborder_${to}`,
        targetType: 'sub_order',
        targetId: sub.id,
        before: { status: sub.status },
        after: { status: to, ...payload },
        ip: meta.ip ?? null,
        correlationId: meta.correlationId ?? null,
      },
    });
  }

  /** A taken code must not abort the transaction, so duplicates are skipped and tried again. */
  private async createParcel(tx: Prisma.TransactionClient, subOrderId: string): Promise<void> {
    for (let i = 0; i < PARCEL_CODE_TRIES; i++) {
      const created = await tx.parcel.createMany({
        data: [{ subOrderId, parcelCode: generateParcelCode() }],
        skipDuplicates: true,
      });
      if (created.count === 1) return;
    }
    throw new Error(`No free parcel code for sub-order ${subOrderId}`);
  }
}

/** `contains` does not escape the LIKE wildcards. */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}

function toSummary(sub: SubOrderRow, payments: Map<string, ParcelPayment>): SellerOrderSummary {
  // Name and city only: the platform delivers, the seller never needs the address.
  const address = addressViewSchema
    .pick({ fullName: true, city: true })
    .safeParse(sub.order.shippingAddress);
  const open = sub.status === 'pending' || sub.status === 'confirmed';
  return {
    id: sub.id,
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
    commissionMinor: sub.commissionMinor === null ? null : Number(sub.commissionMinor),
    parcelCode: sub.parcel?.parcelCode ?? null,
    paymentFailed: payments.get(sub.id) === 'blocked',
    cancelReason: sub.cancelReason,
    returnReason:
      sub.status === 'returning' || sub.status === 'returned'
        ? (sub.parcel?.attempts[0]?.reason ?? null)
        : null,
    updatedAt: sub.updatedAt.toISOString(),
  };
}

import { Prisma } from '@shopnetic/db';
import {
  canCancelBox,
  canTransition,
  type ActorType,
  type CancelReason,
  type ParcelStatus,
  type SubOrderStatus,
} from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import {
  NO_RESTOCK,
  closeHoldIfAllCancelled,
  isOrderHeld,
  returnSpentPoints,
  reverseCouponRedemptionsIfFullCancel,
  reverseCampaignUsesForSubOrder,
  stockSessionOf,
  syncOrderStatus,
  type PartCancelCall,
  type RefundCall,
} from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import type { StockService } from '../inventory/stock.service.js';
import type { PaymentOperationsService } from '../payment/payment-operations.service.js';

export interface LockedSubOrder {
  id: string;
  orderId: string;
  sellerId: string;
  status: SubOrderStatus;
  shipBy: Date | null;
  order: { checkoutSessionId: string; heldAt: Date | null; holdReleasedAt: Date | null };
  /** plan/47 RT5: set on a replacement parcel; its units are reserved under this return. */
  replacementOfReturnId: string | null;
  lines: { offerId: string }[];
  parcels: { id: string; boxNo: number; status: ParcelStatus; packBy: Date | null }[];
}

export interface ChangeActor {
  type: ActorType;
  /** `null`: a job or script, nobody signed in. */
  accountId: string | null;
}

export interface ChangeOptions {
  /** `false`: no outbox row, so no email (the one-time old-orders script, OL-D22). */
  notify?: boolean;
  /** In the event and the audit, never in the outbox: buyers and sellers never read it. */
  staffOnly?: Record<string, string>;
}

/** Locks the seller part a box belongs to; that lock guards all its boxes (plan/50 SH-T14). */
export async function lockPartOfBox(tx: Prisma.TransactionClient, boxId: string): Promise<void> {
  await tx.$queryRaw(
    Prisma.sql`SELECT s."id" FROM "orders"."sub_order" s
      JOIN "orders"."parcel" p ON p."sub_order_id" = s."id"
      WHERE p."id" = ${boxId}::uuid FOR UPDATE OF s`,
  );
}

const lockedInclude = {
  order: { select: { checkoutSessionId: true, heldAt: true, holdReleasedAt: true } },
  lines: { select: { offerId: true } },
  parcels: {
    select: { id: true, boxNo: true, status: true, packBy: true },
    orderBy: { boxNo: 'asc' },
  },
} satisfies Prisma.SubOrderInclude;

/** Locks every part of an order, always in the same sequence. */
export async function lockOrderParts(
  tx: Prisma.TransactionClient,
  orderId: string,
): Promise<Prisma.SubOrderGetPayload<{ include: typeof lockedInclude }>[]> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "order_id" = ${orderId}::uuid
      ORDER BY "id" FOR UPDATE`,
  );
  return tx.subOrder.findMany({
    where: { orderId },
    include: lockedInclude,
    orderBy: { id: 'asc' },
  });
}

/** Locks a sub-order (everything else waits) and checks owner and version. */
export async function lockSubOrder(
  tx: Prisma.TransactionClient,
  where: Prisma.SubOrderWhereInput & { id: string },
  expectedUpdatedAt: string,
): Promise<LockedSubOrder> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${where.id}::uuid FOR UPDATE`,
  );
  const sub = await tx.subOrder.findFirst({
    where,
    include: lockedInclude,
  });
  if (!sub) throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' });
  if (sub.updatedAt.toISOString() !== expectedUpdatedAt) {
    throw AppError.conflict('CONFLICT', 'the order was changed; reload and try again');
  }
  return sub;
}

export function assertTransition(from: SubOrderStatus, to: SubOrderStatus, by: ActorType): void {
  const allowed = canTransition(from, to, by);
  if (!allowed.allowed) {
    throw new AppError('INVALID_TRANSITION', 409, {
      detail: `${from} -> ${to} is not allowed (${allowed.code})`,
    });
  }
}

/** plan/55 FR-T7: call on a locked part before the seller works on it. */
export function assertNotOnHold(sub: Pick<LockedSubOrder, 'order'>): void {
  if (isOrderHeld(sub.order)) {
    throw AppError.conflict('ORDER_ON_HOLD', 'the payment check is not finished');
  }
}

/** Parent status, event, outbox and audit of one change, in its transaction. */
export async function recordSubOrderChange(
  tx: Prisma.TransactionClient,
  sub: LockedSubOrder,
  actor: ChangeActor,
  meta: RequestMeta,
  to: 'confirmed' | 'packed' | 'cancelled' | 'returning' | 'returned',
  eventName: DomainEvent,
  payload: Record<string, string | number>,
  options: ChangeOptions = {},
): Promise<void> {
  await syncOrderStatus(tx, sub.orderId);
  await tx.orderEvent.create({
    data: {
      orderId: sub.orderId,
      subOrderId: sub.id,
      type: to,
      payload: { ...payload, ...options.staffOnly },
      actorType: actor.type,
      actorAccountId: actor.accountId,
    },
  });
  if (options.notify !== false) {
    await tx.orderOutbox.create({
      data: {
        aggregateType: 'sub_order',
        aggregateId: sub.id,
        eventType: eventName,
        payload: { orderId: sub.orderId, subOrderId: sub.id, sellerId: sub.sellerId, ...payload },
      },
    });
  }
  await tx.auditEvent.create({
    data: {
      actorAccountId: actor.accountId,
      action: `orders.suborder_${to}`,
      targetType: 'sub_order',
      targetId: sub.id,
      before: { status: sub.status },
      after: { status: to, ...payload, ...options.staffOnly },
      ip: meta.ip ?? null,
      correlationId: meta.correlationId ?? null,
    },
  });
}

/**
 * Cancels a locked sub-order whose transition was already checked: money, labels, status, stock,
 * event. The money follows `cancelPathOf` (plan/50 SH-T45): the hold is released, or a part that
 * was charged for a carrier label is refunded whole. After the commit pass the returned call to
 * `finishCancel`.
 */
export async function cancelLocked(
  tx: Prisma.TransactionClient,
  deps: { payments: PaymentOperationsService; stock: StockService },
  sub: LockedSubOrder,
  actor: ChangeActor,
  cancel: { reason: CancelReason; note: string | null },
  meta: RequestMeta,
  options: ChangeOptions = {},
): Promise<PartCancelCall | null> {
  const now = new Date();
  // First, because it refuses while a capture or a label purchase is running (409).
  const call = await deps.payments.beginPartCancel(tx, sub.id, actor.type);
  await tx.parcel.updateMany({
    where: { subOrderId: sub.id },
    data: { status: 'cancelled', cancelledAt: now },
  });
  await tx.subOrder.update({
    where: { id: sub.id },
    data: {
      status: 'cancelled',
      cancelledAt: now,
      cancelledBy: actor.type,
      cancelReason: cancel.reason,
      cancelNote: cancel.note,
    },
  });
  if (!NO_RESTOCK.includes(cancel.reason)) {
    await deps.stock.returnToStock(
      tx,
      stockSessionOf(sub),
      sub.lines.map((l) => l.offerId),
    );
  }
  await deps.stock.returnSoldKeys(tx, sub.id);
  await reverseCouponRedemptionsIfFullCancel(tx, sub.orderId);
  await reverseCampaignUsesForSubOrder(tx, sub.id);
  // CP-D49: the parcel's points go back to the buyer.
  await returnSpentPoints(tx, sub.id);
  await closeHoldIfAllCancelled(tx, sub.orderId, actor.accountId, now);
  await recordSubOrderChange(
    tx,
    sub,
    actor,
    meta,
    'cancelled',
    DomainEvent.SUBORDER_CANCELLED,
    { reason: cancel.reason },
    options,
  );
  return call;
}

/**
 * Cancels one box of a locked seller part after another one has left (plan/50 SH-T16). After the
 * commit pass the returned call to `finishRefund`.
 */
export async function cancelOneBox(
  tx: Prisma.TransactionClient,
  deps: { payments: PaymentOperationsService; stock: StockService },
  sub: LockedSubOrder,
  boxId: string,
  actor: ChangeActor,
  cancel: { reason: CancelReason; note: string | null },
  meta: RequestMeta,
): Promise<RefundCall | null> {
  const box = sub.parcels.find((p) => p.id === boxId);
  if (!box) throw new AppError('PARCEL_NOT_FOUND', 404, { detail: 'no such box in this order' });
  if (!canCancelBox(sub.status === 'picked_up', box, actor.type, new Date())) {
    throw new AppError('INVALID_TRANSITION', 409, {
      detail: `a ${box.status} box of a ${sub.status} order cannot be cancelled`,
    });
  }
  const { call, variantIds } = await deps.payments.cancelBox(
    tx,
    boxId,
    cancel.reason,
    { ...actor, ip: meta.ip, correlationId: meta.correlationId },
    cancel.note === null ? {} : { note: cancel.note },
  );
  await deps.stock.recalculate(tx, variantIds);
  return call;
}

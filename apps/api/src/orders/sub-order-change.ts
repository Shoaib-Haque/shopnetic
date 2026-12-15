import { Prisma } from '@shopnetic/db';
import type { ActorType, CancelReason, SubOrderStatus } from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import {
  returnSpentPoints,
  reverseCouponRedemptionsIfFullCancel,
  reverseCampaignUsesForSubOrder,
  stockSessionOf,
  syncOrderStatus,
  type VoidCall,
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
  order: { checkoutSessionId: string };
  /** plan/47 RT5: set on a replacement parcel; its units are reserved under this return. */
  replacementOfReturnId: string | null;
  lines: { offerId: string }[];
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

/** Not sellable any more, so these units do not go back to stock (plan/42 section 13, 1.4). */
const NO_RESTOCK: readonly CancelReason[] = ['out_of_stock', 'damaged'];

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
    include: {
      order: { select: { checkoutSessionId: true } },
      lines: { select: { offerId: true } },
    },
  });
  if (!sub) throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' });
  if (sub.updatedAt.toISOString() !== expectedUpdatedAt) {
    throw AppError.conflict('CONFLICT', 'the order was changed; reload and try again');
  }
  return sub;
}

/** Parent status, event, outbox and audit of one change, in its transaction. */
export async function recordSubOrderChange(
  tx: Prisma.TransactionClient,
  sub: LockedSubOrder,
  actor: ChangeActor,
  meta: RequestMeta,
  to: 'confirmed' | 'packed' | 'cancelled' | 'returning' | 'returned',
  eventName: DomainEvent,
  payload: Record<string, string>,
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
 * Cancels a locked sub-order whose transition was already checked: hold, status, stock, event.
 * After the commit pass the returned call to `finishVoid`.
 */
export async function cancelLocked(
  tx: Prisma.TransactionClient,
  deps: { payments: PaymentOperationsService; stock: StockService },
  sub: LockedSubOrder,
  actor: ChangeActor,
  cancel: { reason: CancelReason; note: string | null },
  meta: RequestMeta,
  options: ChangeOptions = {},
): Promise<VoidCall | null> {
  // First, because it refuses while a capture is running (409 PAYMENT_PENDING).
  const voidCall = await deps.payments.beginVoid(tx, sub.id);
  await tx.subOrder.update({
    where: { id: sub.id },
    data: {
      status: 'cancelled',
      cancelledAt: new Date(),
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
  await reverseCouponRedemptionsIfFullCancel(tx, sub.orderId);
  await reverseCampaignUsesForSubOrder(tx, sub.id);
  // CP-D49: the parcel's points go back to the buyer.
  await returnSpentPoints(tx, sub.id);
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
  return voidCall;
}

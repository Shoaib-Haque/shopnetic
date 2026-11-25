import { canTransition, rollupOrderStatus } from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import type { LedgerTx } from '../ledger/ledger.js';
import type { LockedParcel } from './common.js';
import { PaymentError } from './types.js';

/**
 * Works the parent status out again after a parcel changed. Two parcels of one order may change at
 * the same time: the second one waits here and then sees the first.
 */
export async function syncOrderStatus(tx: LedgerTx, orderId: string): Promise<void> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "orders"."order" WHERE "id" = ${orderId}::uuid FOR NO KEY UPDATE`,
  );
  const parts = await tx.subOrder.findMany({ where: { orderId }, select: { status: true } });
  const status = rollupOrderStatus(parts.map((p) => p.status));
  await tx.order.updateMany({ where: { id: orderId, status: { not: status } }, data: { status } });
}

/** Back to the pool; a parcel whose payment is blocked is not listed there. */
export async function unassignParcel(tx: LedgerTx, subOrderId: string): Promise<void> {
  await tx.parcel.updateMany({
    where: { subOrderId },
    data: { assignedTo: null, assignedAt: null },
  });
}

/** packed -> picked_up in the caller's transaction, by whoever the parcel is assigned to. */
export async function markPickedUp(tx: LedgerTx, locked: LockedParcel): Promise<void> {
  const { subOrderId, sellerId } = locked.parcel;
  const allowed = canTransition(locked.status, 'picked_up', 'staff');
  if (!allowed.allowed) {
    throw new PaymentError('INVALID_STATE', `${locked.status} -> picked_up (${allowed.code})`);
  }
  const parcel = await tx.parcel.findUnique({
    where: { subOrderId },
    select: { assignedTo: true },
  });
  const actorAccountId = parcel?.assignedTo ?? null;
  await tx.subOrder.update({
    where: { id: subOrderId },
    data: { status: 'picked_up', pickedUpAt: new Date() },
  });
  await syncOrderStatus(tx, locked.orderId);
  await tx.orderEvent.create({
    data: {
      orderId: locked.orderId,
      subOrderId,
      type: 'picked_up',
      payload: {},
      actorType: actorAccountId ? 'staff' : 'system',
      actorAccountId,
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'sub_order',
      aggregateId: subOrderId,
      eventType: DomainEvent.SUBORDER_PICKED_UP,
      payload: { orderId: locked.orderId, subOrderId, sellerId },
    },
  });
  await tx.auditEvent.create({
    data: {
      actorAccountId,
      action: 'orders.suborder_picked_up',
      targetType: 'sub_order',
      targetId: subOrderId,
      before: { status: locked.status },
      after: { status: 'picked_up' },
    },
  });
}

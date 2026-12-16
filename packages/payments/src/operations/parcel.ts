import { orderStatusInputs, rollupOrderStatus } from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { boxOfPart, moveBoxes } from '../boxes/boxes.js';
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
  const parts = await tx.subOrder.findMany({
    where: { orderId },
    select: { status: true, parcels: { select: { status: true } } },
  });
  const status = rollupOrderStatus(
    orderStatusInputs(
      parts.map((p) => ({ status: p.status, boxes: p.parcels.map((b) => b.status) })),
    ),
  );
  await tx.order.updateMany({ where: { id: orderId, status: { not: status } }, data: { status } });
}

/** Its packed boxes go back to the pool; a part whose payment is blocked is not listed there. */
export async function unassignParcel(tx: LedgerTx, subOrderId: string): Promise<void> {
  await tx.parcel.updateMany({
    where: { subOrderId, status: 'packed' },
    data: { assignedTo: null, assignedAt: null },
  });
}

/** Box packed -> picked_up in the caller's transaction, by whoever the box is assigned to. */
export async function markPickedUp(
  tx: LedgerTx,
  locked: LockedParcel,
  parcelId: string,
): Promise<void> {
  const { subOrderId, sellerId } = locked.parcel;
  const box = await tx.parcel.findFirstOrThrow({
    where: { id: parcelId, subOrderId },
    select: {
      assignedTo: true,
      boxNo: true,
      subOrder: { select: { _count: { select: { parcels: true } } } },
    },
  });
  const { moved, partStatus } = await moveBoxes(
    tx,
    { subOrderId, id: parcelId, from: ['packed'] },
    'picked_up',
  );
  if (moved === 0) throw new PaymentError('INVALID_STATE', 'The box is not packed');
  const actorAccountId = box.assignedTo;
  const payload = boxOfPart(box.boxNo, box.subOrder._count.parcels);
  await syncOrderStatus(tx, locked.orderId);
  await tx.orderEvent.create({
    data: {
      orderId: locked.orderId,
      subOrderId,
      type: 'picked_up',
      payload,
      actorType: actorAccountId ? 'staff' : 'system',
      actorAccountId,
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'sub_order',
      aggregateId: subOrderId,
      eventType: DomainEvent.SUBORDER_PICKED_UP,
      payload: { orderId: locked.orderId, subOrderId, sellerId, parcelId },
    },
  });
  await tx.auditEvent.create({
    data: {
      actorAccountId,
      action: 'orders.suborder_picked_up',
      targetType: 'sub_order',
      targetId: subOrderId,
      before: { status: locked.status },
      after: { status: partStatus, ...payload },
    },
  });
}

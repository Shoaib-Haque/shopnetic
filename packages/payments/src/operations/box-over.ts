import type { ActorType, CancelReason, SubOrderStatus } from '@shopnetic/contracts';
import { DomainEvent, type DomainEvent as DomainEventName } from '@shopnetic/events';
import { boxOfPart, moveBoxes, stockSessionOf } from '../boxes/boxes.js';
import { closeLabelsForCancel } from '../carrier/labels.js';
import type { LedgerTx } from '../ledger/ledger.js';
import { earnPointsForParcel, returnSpentPoints } from '../points/points.js';
import { beginBoxRefund } from './box-refund.js';
import { syncOrderStatus } from './parcel.js';
import { beginRefund, type RefundCall } from './refund.js';
import { returnCommittedStock } from './return-stock.js';

/** Who ends a box; a job has no account and no request. */
export interface BoxActor {
  type: ActorType;
  accountId: string | null;
  ip?: string | undefined;
  correlationId?: string | undefined;
}

/** Not sellable any more, so these units do not go back to stock (plan/42 section 13, 1.4). */
export const NO_RESTOCK: readonly CancelReason[] = ['out_of_stock', 'damaged'];

/**
 * Puts the units of a box back on the stock rows they were taken from. Returns the variants whose
 * buy box the caller has to work out again.
 */
export async function restockBox(tx: LedgerTx, boxId: string): Promise<string[]> {
  const box = await tx.parcel.findUniqueOrThrow({
    where: { id: boxId },
    select: {
      lines: {
        orderBy: { id: 'asc' },
        select: { qty: true, stockId: true, orderLine: { select: { offerId: true } } },
      },
      subOrder: {
        select: {
          replacementOfReturnId: true,
          order: { select: { checkoutSessionId: true } },
        },
      },
    },
  });
  const session = stockSessionOf(box.subOrder);
  const variantIds = new Set<string>();
  for (const { qty, stockId, orderLine } of box.lines) {
    const touched = await returnCommittedStock(
      tx,
      session,
      [orderLine.offerId],
      new Map([[orderLine.offerId, qty]]),
      stockId ?? undefined,
    );
    for (const id of touched) variantIds.add(id);
  }
  return [...variantIds].sort();
}

/**
 * The refund of a box that goes back, and the box on its way to the seller (plan/50 SH-T17). With
 * one box it is the refund of the whole part, as before boxes. The caller holds the lock and checked
 * that the box is with delivery, and writes the event. After the commit run the returned refund.
 */
export async function startBoxBack(
  tx: LedgerTx,
  box: { id: string; subOrderId: string; boxCount: number },
  refused: boolean,
): Promise<{ call: RefundCall | null; partStatus: SubOrderStatus }> {
  const { id, subOrderId } = box;
  const whole = box.boxCount === 1;
  const kind = refused ? 'buyer_refused' : 'full';
  // Before the box moves: the refund looks at the other boxes. It locks the authorization, so it
  // comes before the order too.
  const call = whole
    ? await beginRefund(tx, subOrderId, kind)
    : await beginBoxRefund(tx, subOrderId, id);
  const { partStatus } = await moveBoxes(tx, { subOrderId, id, from: ['picked_up'] }, 'returning');
  // CP-D49: the points of the part go back to the buyer. Those of one box go back with its refund.
  if (whole) await returnSpentPoints(tx, subOrderId);
  await finishPart(tx, subOrderId, partStatus);
  return { call, partStatus };
}

/**
 * Cancels one box after another one has left (plan/50 SH-T16): its items are refunded, its units go
 * back to stock and the rest of the part goes on. The caller holds the lock and checked
 * `canCancelBox`. Campaign budget and code uses stay used, as after a return. After the commit:
 * recalculate the buy box of the variants, and run the refund.
 */
export async function cancelBox(
  tx: LedgerTx,
  boxId: string,
  reason: CancelReason,
  actor: BoxActor,
  staffOnly: Record<string, string> = {},
  now: Date = new Date(),
): Promise<{ call: RefundCall | null; variantIds: string[] }> {
  const box = await tx.parcel.findUniqueOrThrow({
    where: { id: boxId },
    select: {
      boxNo: true,
      status: true,
      subOrderId: true,
      subOrder: {
        select: {
          status: true,
          orderId: true,
          sellerId: true,
          _count: { select: { parcels: true } },
        },
      },
    },
  });
  const { subOrderId, subOrder: sub } = box;
  // plan/50 SH-T47: a bought label of the box is voided with it.
  await closeLabelsForCancel(tx, subOrderId, boxId);
  const call = await beginBoxRefund(tx, subOrderId, boxId);
  const { partStatus } = await moveBoxes(
    tx,
    { subOrderId, id: boxId, from: ['waiting', 'packed'] },
    'cancelled',
    now,
  );
  await tx.parcel.update({
    where: { id: boxId },
    data: { cancelledBy: actor.type, cancelReason: reason },
  });
  const variantIds = NO_RESTOCK.includes(reason) ? [] : await restockBox(tx, boxId);
  await finishPart(tx, subOrderId, partStatus, now);
  await syncOrderStatus(tx, sub.orderId);
  await recordBoxChange(tx, {
    sub: { id: subOrderId, orderId: sub.orderId, sellerId: sub.sellerId },
    boxId,
    actor,
    type: 'cancelled',
    eventName: DomainEvent.SUBORDER_BOX_CANCELLED,
    payload: { reason, ...boxOfPart(box.boxNo, sub._count.parcels) },
    staffOnly,
    before: { status: box.status },
    after: { status: 'cancelled', partStatus },
  });
  return { call, variantIds };
}

/** The last open box is over: the buyer gets the points for what arrived (SH-P8). */
async function finishPart(
  tx: LedgerTx,
  subOrderId: string,
  partStatus: SubOrderStatus,
  now: Date = new Date(),
): Promise<void> {
  if (partStatus === 'delivered') await earnPointsForParcel(tx, subOrderId, now);
}

/** Event, outbox and audit of one box change, in its transaction. `staffOnly` is not in the outbox. */
export async function recordBoxChange(
  tx: LedgerTx,
  change: {
    sub: { id: string; orderId: string; sellerId: string };
    boxId: string;
    actor: BoxActor;
    type: 'cancelled' | 'box_split';
    eventName: DomainEventName;
    payload: Record<string, string | number>;
    staffOnly?: Record<string, string>;
    before?: Record<string, string | number>;
    after?: Record<string, string | number>;
  },
): Promise<void> {
  const { sub, actor, payload, staffOnly = {} } = change;
  await tx.orderEvent.create({
    data: {
      orderId: sub.orderId,
      subOrderId: sub.id,
      type: change.type,
      payload: { ...payload, ...staffOnly },
      actorType: actor.type,
      actorAccountId: actor.accountId,
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'sub_order',
      aggregateId: sub.id,
      eventType: change.eventName,
      payload: {
        orderId: sub.orderId,
        subOrderId: sub.id,
        sellerId: sub.sellerId,
        parcelId: change.boxId,
        ...payload,
      },
    },
  });
  await tx.auditEvent.create({
    data: {
      actorAccountId: actor.accountId,
      action: change.type === 'cancelled' ? 'orders.box_cancelled' : 'orders.box_split',
      targetType: 'sub_order',
      targetId: sub.id,
      ...(change.before ? { before: change.before } : {}),
      after: { ...change.after, ...payload, ...staffOnly },
      ip: actor.ip ?? null,
      correlationId: actor.correlationId ?? null,
    },
  });
}

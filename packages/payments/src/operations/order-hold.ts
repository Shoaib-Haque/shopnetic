import type { Prisma } from '@shopnetic/db';
import { FRAUD_HOLD_MAX_HOURS, HOLD_EXPIRY_CANCEL_HOURS } from '@shopnetic/contracts';
import type { LedgerTx } from '../ledger/ledger.js';
import { PaymentError } from './types.js';

/** plan/55 FR-T1: the order waits for the payment check. Its parts keep their own status. */
export function isOrderHeld(order: { heldAt: Date | null; holdReleasedAt: Date | null }): boolean {
  return order.heldAt !== null && order.holdReleasedAt === null;
}

/** The same rule for a database filter: orders that do not wait. */
export const NOT_HELD = {
  OR: [{ heldAt: null }, { holdReleasedAt: { not: null } }],
} satisfies Prisma.OrderWhereInput;

export function assertPartNotHeld(locked: { isHeld: boolean }): void {
  if (locked.isHeld) throw new PaymentError('ORDER_ON_HOLD', 'The payment check is not finished');
}

/**
 * FR-T7: call under the lock of a seller part, before anything that charges, ships or releases it.
 * A hold starts and ends under the same locks, so the answer cannot change until the commit.
 */
export async function assertNotHeld(tx: LedgerTx, orderId: string): Promise<void> {
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { heldAt: true, holdReleasedAt: true },
  });
  assertPartNotHeld({ isHeld: isOrderHeld(order) });
}

/**
 * FR-P6: call after a part was cancelled. Once nothing of a waiting order is left, there is nothing
 * to decide any more and it leaves the staff list. An expired check keeps its state.
 */
export async function closeHoldIfAllCancelled(
  tx: LedgerTx,
  orderId: string,
  decidedBy: string | null,
  now: Date = new Date(),
): Promise<void> {
  const left = await tx.subOrder.count({ where: { orderId, status: { not: 'cancelled' } } });
  if (left > 0) return;
  await tx.fraudOrderCheck.updateMany({
    where: { orderId, state: 'held' },
    data: { state: 'cancelled', decidedAt: now, decidedBy },
  });
}

/** FR-T8: 48 hours, but before the job that cancels orders whose card hold runs out. */
export function holdDeadline(now: Date, cardHoldEndsAt: Date | null): Date {
  const latest = now.getTime() + FRAUD_HOLD_MAX_HOURS * 3_600_000;
  if (cardHoldEndsAt === null) return new Date(latest);
  return new Date(
    Math.min(latest, cardHoldEndsAt.getTime() - HOLD_EXPIRY_CANCEL_HOURS * 3_600_000),
  );
}

/**
 * FR-T30: `true` when the hold began after the sellers had heard of the order (a bank warning), so
 * they get no second "new order" notice, but do hear of a cancellation. Pass the newest
 * `payment_check_started` event.
 */
export function isLateHold(started: { payload: Prisma.JsonValue } | null | undefined): boolean {
  const payload = started?.payload;
  return (
    typeof payload === 'object' &&
    payload !== null &&
    !Array.isArray(payload) &&
    payload['late'] === true
  );
}

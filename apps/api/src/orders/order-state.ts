import { type ActorType, type OrderStatus, type SubOrderStatus } from '@shopnetic/contracts';

export type TransitionErrorCode =
  | 'SAME_STATUS'
  | 'TERMINAL'
  | 'AFTER_PICKUP'
  | 'NOT_LATE'
  | 'WRONG_ACTOR'
  | 'INVALID_TRANSITION';

export type TransitionResult = { allowed: true } | { allowed: false; code: TransitionErrorCode };

/**
 * Validates whether a sub-order transition from `from` to `to` by `actor` is permitted.
 * Rules derived from plan/42 section 2 and section 5.
 */
export function canTransition(
  from: SubOrderStatus,
  to: SubOrderStatus,
  actor: ActorType,
  opts?: { late?: boolean },
): TransitionResult {
  if (from === to) {
    return { allowed: false, code: 'SAME_STATUS' };
  }

  // Terminal statuses cannot transition to any other status
  if (from === 'delivered' || from === 'returned' || from === 'cancelled') {
    return { allowed: false, code: 'TERMINAL' };
  }

  // Cancellations
  if (to === 'cancelled') {
    // Only permitted before pickup
    if (from === 'picked_up' || from === 'returning') {
      return { allowed: false, code: 'AFTER_PICKUP' };
    }

    if (from === 'pending' || from === 'confirmed') {
      return { allowed: true };
    }

    if (from === 'packed') {
      if (actor === 'buyer') {
        if (opts?.late) {
          return { allowed: true };
        }
        return { allowed: false, code: 'NOT_LATE' };
      }
      // seller, staff, system may cancel packed before pickup
      return { allowed: true };
    }

    return { allowed: false, code: 'INVALID_TRANSITION' };
  }

  // Forward progression
  switch (from) {
    case 'pending':
      if (to === 'confirmed') {
        if (actor === 'seller' || actor === 'system') return { allowed: true };
        return { allowed: false, code: 'WRONG_ACTOR' };
      }
      break;

    case 'confirmed':
      if (to === 'packed') {
        if (actor === 'seller') return { allowed: true };
        return { allowed: false, code: 'WRONG_ACTOR' };
      }
      break;

    case 'packed':
      if (to === 'picked_up') {
        if (actor === 'staff') return { allowed: true };
        return { allowed: false, code: 'WRONG_ACTOR' };
      }
      break;

    case 'picked_up':
      if (to === 'delivered') {
        if (actor === 'staff') return { allowed: true };
        return { allowed: false, code: 'WRONG_ACTOR' };
      }
      if (to === 'returning') {
        if (actor === 'staff') return { allowed: true };
        return { allowed: false, code: 'WRONG_ACTOR' };
      }
      break;

    case 'returning':
      if (to === 'returned') {
        if (actor === 'seller') return { allowed: true };
        return { allowed: false, code: 'WRONG_ACTOR' };
      }
      break;
  }

  return { allowed: false, code: 'INVALID_TRANSITION' };
}

/**
 * Calculates parent order status from the collection of its sub-order statuses.
 * plan/42 section 2:
 * Drop cancelled and returned parts ("active" = the rest).
 * - Empty -> placed
 * - No active:
 *   - all cancelled -> cancelled
 *   - all returned -> returned
 *   - mix -> closed
 * - All active delivered -> delivered
 * - Some delivered -> partially_delivered
 * - All active picked_up/returning -> shipped
 * - Some -> partially_shipped
 * - Else placed
 */
export function rollupOrderStatus(subStatuses: SubOrderStatus[]): OrderStatus {
  if (subStatuses.length === 0) {
    return 'placed';
  }

  const active = subStatuses.filter((s) => s !== 'cancelled' && s !== 'returned');

  if (active.length === 0) {
    const allCancelled = subStatuses.every((s) => s === 'cancelled');
    if (allCancelled) return 'cancelled';
    const allReturned = subStatuses.every((s) => s === 'returned');
    if (allReturned) return 'returned';
    return 'closed';
  }

  if (active.every((s) => s === 'delivered')) {
    return 'delivered';
  }

  if (active.some((s) => s === 'delivered')) {
    return 'partially_delivered';
  }

  const isShippedStage = (s: SubOrderStatus) => s === 'picked_up' || s === 'returning';

  if (active.every(isShippedStage)) {
    return 'shipped';
  }

  if (active.some(isShippedStage)) {
    return 'partially_shipped';
  }

  return 'placed';
}

/**
 * Computes platform commission on items subtotal in minor units (plan/42 section 4 and section 1).
 * Commission applies only to items, not shipping or tax.
 * Half-up rounding to the nearest minor unit (cent).
 */
export function commissionMinor(itemsSubtotalMinor: bigint, bps: number): bigint {
  if (bps < 0 || bps > 10000) {
    throw new Error(`Invalid commission rate: ${bps} bps (must be 0..10000)`);
  }
  if (itemsSubtotalMinor < 0n) {
    throw new Error(`itemsSubtotalMinor cannot be negative: ${itemsSubtotalMinor}`);
  }
  if (itemsSubtotalMinor === 0n || bps === 0) {
    return 0n;
  }
  return (itemsSubtotalMinor * BigInt(bps) + 5000n) / 10000n;
}

/**
 * Calculates the ship-by deadline given the placement timestamp and handling days (plan/42 section 2).
 */
export function shipBy(placedAt: Date, handlingDays: number): Date {
  if (handlingDays < 0) {
    throw new Error(`handlingDays cannot be negative: ${handlingDays}`);
  }
  return new Date(placedAt.getTime() + handlingDays * 86_400_000);
}

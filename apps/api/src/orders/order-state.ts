import { type ActorType, type OrderStatus, type SubOrderStatus } from '@shopnetic/contracts';

export type TransitionResult = { allowed: true } | { allowed: false; reason: string };

/**
 * Validates whether a sub-order transition from `from` to `to` by `actor` is permitted.
 * Rules derived from plan/42 §2 and §5.
 */
export function canTransition(
  from: SubOrderStatus,
  to: SubOrderStatus,
  actor: ActorType,
  opts?: { late?: boolean },
): TransitionResult {
  if (from === to) {
    return { allowed: false, reason: `Sub-order is already in status '${from}'` };
  }

  // Terminal statuses cannot transition to any other status
  if (from === 'delivered' || from === 'returned' || from === 'cancelled') {
    return {
      allowed: false,
      reason: `Cannot transition out of terminal status '${from}'`,
    };
  }

  // Cancellations
  if (to === 'cancelled') {
    // Only permitted before pickup
    if (from === 'picked_up' || from === 'returning') {
      return {
        allowed: false,
        reason: `Cannot cancel sub-order in status '${from}' after pickup`,
      };
    }

    if (from === 'pending' || from === 'confirmed') {
      return { allowed: true };
    }

    if (from === 'packed') {
      if (actor === 'buyer') {
        if (opts?.late) {
          return { allowed: true };
        }
        return {
          allowed: false,
          reason: 'Buyer cannot cancel a packed sub-order unless it is late',
        };
      }
      // seller, staff, system may cancel packed before pickup
      return { allowed: true };
    }

    return { allowed: false, reason: `Invalid cancellation from status '${from}'` };
  }

  // Forward progression
  switch (from) {
    case 'pending':
      if (to === 'confirmed') {
        if (actor === 'seller' || actor === 'system') return { allowed: true };
        return { allowed: false, reason: `Actor '${actor}' cannot confirm a sub-order` };
      }
      break;

    case 'confirmed':
      if (to === 'packed') {
        if (actor === 'seller') return { allowed: true };
        return { allowed: false, reason: `Actor '${actor}' cannot pack a sub-order` };
      }
      break;

    case 'packed':
      if (to === 'picked_up') {
        if (actor === 'staff') return { allowed: true };
        return { allowed: false, reason: `Actor '${actor}' cannot pick up a sub-order` };
      }
      break;

    case 'picked_up':
      if (to === 'delivered') {
        if (actor === 'staff') return { allowed: true };
        return { allowed: false, reason: `Actor '${actor}' cannot mark a sub-order delivered` };
      }
      if (to === 'returning') {
        if (actor === 'staff') return { allowed: true };
        return { allowed: false, reason: `Actor '${actor}' cannot mark a sub-order as returning` };
      }
      break;

    case 'returning':
      if (to === 'returned') {
        if (actor === 'seller') return { allowed: true };
        return {
          allowed: false,
          reason: `Actor '${actor}' cannot confirm receipt of a returned sub-order`,
        };
      }
      break;
  }

  return { allowed: false, reason: `Invalid status transition from '${from}' to '${to}'` };
}

/**
 * Calculates parent order status from the collection of its sub-order statuses.
 * plan/42 §2:
 * placed, partially_shipped, shipped, partially_delivered, delivered, cancelled, returned, closed
 */
export function rollupOrderStatus(subStatuses: SubOrderStatus[]): OrderStatus {
  if (subStatuses.length === 0) {
    return 'placed';
  }

  if (subStatuses.every((s) => s === 'cancelled')) {
    return 'cancelled';
  }

  if (subStatuses.every((s) => s === 'returned')) {
    return 'returned';
  }

  if (subStatuses.every((s) => s === 'delivered')) {
    return 'delivered';
  }

  const isTerminal = (s: SubOrderStatus) =>
    s === 'delivered' || s === 'returned' || s === 'cancelled';
  if (subStatuses.every(isTerminal)) {
    return 'closed';
  }

  if (subStatuses.some((s) => s === 'delivered')) {
    return 'partially_delivered';
  }

  const nonCancelled = subStatuses.filter((s) => s !== 'cancelled');
  const isShippedStage = (s: SubOrderStatus) =>
    s === 'picked_up' || s === 'returning' || s === 'returned';

  if (nonCancelled.some(isShippedStage)) {
    const allShipped = nonCancelled.every(isShippedStage);
    return allShipped ? 'shipped' : 'partially_shipped';
  }

  return 'placed';
}

/**
 * Computes platform commission on items subtotal in minor units (plan/42 §4 & §1).
 * Commission applies only to items, not shipping or tax.
 * Half-up rounding to the nearest minor unit (cent).
 */
export function commissionMinor(itemsSubtotalMinor: bigint, bps: number = 1000): bigint {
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
 * Calculates the ship-by deadline given the placement timestamp and handling days.
 */
export function shipBy(placedAt: Date, handlingDays: number): Date {
  return new Date(placedAt.getTime() + handlingDays * 86_400_000);
}

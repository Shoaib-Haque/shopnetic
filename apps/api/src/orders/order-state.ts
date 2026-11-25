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

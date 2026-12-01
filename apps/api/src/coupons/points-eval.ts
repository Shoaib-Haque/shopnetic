import { POINTS_MAX_SHARE_BPS, POINTS_MIN_BALANCE, POINTS_STEP } from '@shopnetic/contracts';

/**
 * Pure C6a points at checkout (plan/34 LP4, CP-D44). No database access. 1 point = 1 minor unit.
 * Points run after codes, deals and tiers and lower the items only (shipping is already priced).
 */

export interface PointsLineInput {
  id: string;
  sellerId: string;
  /** What the line costs after every other item discount. */
  paidMinor: bigint;
}

export interface PointsResult {
  applied: number;
  maxUsable: number;
  perLine: Map<string, bigint>;
  perSeller: Map<string, bigint>;
}

const floorToStep = (n: number): number => Math.floor(n / POINTS_STEP) * POINTS_STEP;

/** The most points this cart can take: 50 % of the items, the balance, steps of 100, from 500. */
export function maxUsablePoints(balance: number, paidItemsMinor: bigint): number {
  if (balance < POINTS_MIN_BALANCE || paidItemsMinor <= 0n) return 0;
  const cap = Number((paidItemsMinor * BigInt(POINTS_MAX_SHARE_BPS)) / 10000n);
  return floorToStep(Math.min(balance, cap));
}

/**
 * Applies `requested` points (lowered to what fits) and splits them over lines by what each
 * line still costs (largest remainder, ties by id), so the split is the same on every run.
 */
export function applyPoints(
  lines: readonly PointsLineInput[],
  requested: number,
  balance: number,
): PointsResult {
  const paid = lines.reduce((s, l) => s + (l.paidMinor > 0n ? l.paidMinor : 0n), 0n);
  const maxUsable = maxUsablePoints(balance, paid);
  const applied = Math.min(floorToStep(Math.max(0, requested)), maxUsable);
  const perLine = new Map<string, bigint>();
  const perSeller = new Map<string, bigint>();
  if (applied === 0) return { applied, maxUsable, perLine, perSeller };

  const total = BigInt(applied);
  const shares = lines
    .filter((l) => l.paidMinor > 0n)
    .map((l) => {
      const prod = total * l.paidMinor;
      return { line: l, floor: prod / paid, rest: prod % paid };
    });
  let left = total - shares.reduce((s, x) => s + x.floor, 0n);
  const order = [...shares].sort((a, b) =>
    a.rest !== b.rest ? (b.rest > a.rest ? 1 : -1) : a.line.id < b.line.id ? -1 : 1,
  );
  for (const s of order) {
    const extra = left > 0n ? 1n : 0n;
    left -= extra;
    const amount = s.floor + extra;
    if (amount === 0n) continue;
    perLine.set(s.line.id, amount);
    perSeller.set(s.line.sellerId, (perSeller.get(s.line.sellerId) ?? 0n) + amount);
  }
  return { applied, maxUsable, perLine, perSeller };
}

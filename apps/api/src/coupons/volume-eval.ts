/**
 * Pure C5 volume pricing (plan/34 section 11, VP3/VP4/VP9). No database access. Money is bigint
 * minor units. A volume price is the line's price (CP-D38): it runs before deals, tiers and codes.
 */

export interface VolumeStepForEval {
  minQty: number;
  percentBps: number;
}

export interface VolumeRuleForEval {
  id: string;
  sellerId: string;
  productId: string;
  /** Rising by quantity (VP2). */
  steps: VolumeStepForEval[];
}

export interface VolumeLineInput {
  id: string;
  sellerId: string;
  /** Lines without a product id never get a volume price. */
  productId?: string | undefined;
  qty: number;
  /** The offer's regular price. */
  listPriceMinor: bigint;
  /** The active sale price, or null (CP-D37). */
  salePriceMinor: bigint | null;
}

export interface VolumeLinePrice {
  unitPriceMinor: bigint;
  /** True when the sale price is what the buyer pays. */
  onSale: boolean;
  /** The volume % that set the price; 0 when none. */
  volumeBps: number;
}

export interface VolumeNudge {
  sellerId: string;
  productId: string;
  lineId: string;
  missingQty: number;
  nextBps: number;
  currentBps: number;
}

const groupKey = (sellerId: string, productId: string): string => `${sellerId}:${productId}`;

/** The highest step reached by `units`, or 0. */
export function bpsForUnits(steps: readonly VolumeStepForEval[], units: number): number {
  let bps = 0;
  for (const s of steps) if (units >= s.minQty && s.percentBps > bps) bps = s.percentBps;
  return bps;
}

/** VP3: list − floor(list × bps / 10000). */
export function volumeUnitPrice(listPriceMinor: bigint, bps: number): bigint {
  if (bps <= 0 || listPriceMinor <= 0n) return listPriceMinor;
  return listPriceMinor - (listPriceMinor * BigInt(bps)) / 10000n;
}

/** Live rules by seller and product (one live rule each, VP1). */
function ruleIndex(rules: readonly VolumeRuleForEval[]): Map<string, VolumeRuleForEval> {
  const out = new Map<string, VolumeRuleForEval>();
  for (const r of rules) {
    const steps = [...r.steps].sort((a, b) => a.minQty - b.minQty);
    out.set(groupKey(r.sellerId, r.productId), { ...r, steps });
  }
  return out;
}

/** Units per seller and product over all lines (CP-D35: all variants count together). */
function unitsByGroup(lines: readonly VolumeLineInput[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) {
    if (!l.productId) continue;
    const key = groupKey(l.sellerId, l.productId);
    out.set(key, (out.get(key) ?? 0) + l.qty);
  }
  return out;
}

/**
 * VP3: the price of every line. Without a reached step the line keeps its sale or list price.
 * With one, the buyer pays the lower of the sale price and the volume price; a tie keeps the sale.
 */
export function priceLines(
  lines: readonly VolumeLineInput[],
  rules: readonly VolumeRuleForEval[],
): Map<string, VolumeLinePrice> {
  const index = ruleIndex(rules);
  const units = unitsByGroup(lines);
  const out = new Map<string, VolumeLinePrice>();
  for (const l of lines) {
    const base: VolumeLinePrice =
      l.salePriceMinor !== null && l.salePriceMinor < l.listPriceMinor
        ? { unitPriceMinor: l.salePriceMinor, onSale: true, volumeBps: 0 }
        : { unitPriceMinor: l.listPriceMinor, onSale: false, volumeBps: 0 };
    const rule = l.productId ? index.get(groupKey(l.sellerId, l.productId)) : undefined;
    const bps = rule
      ? bpsForUnits(rule.steps, units.get(groupKey(l.sellerId, l.productId!)) ?? 0)
      : 0;
    if (bps === 0) {
      out.set(l.id, base);
      continue;
    }
    const volume = volumeUnitPrice(l.listPriceMinor, bps);
    out.set(
      l.id,
      volume < base.unitPriceMinor
        ? { unitPriceMinor: volume, onSale: false, volumeBps: bps }
        : base,
    );
  }
  return out;
}

/** VP9: one nudge per seller and product below its top step, under the first line of it. */
export function computeVolumeNudges(
  lines: readonly VolumeLineInput[],
  rules: readonly VolumeRuleForEval[],
): VolumeNudge[] {
  const index = ruleIndex(rules);
  const units = unitsByGroup(lines);
  const seen = new Set<string>();
  const out: VolumeNudge[] = [];
  for (const l of lines) {
    if (!l.productId) continue;
    const key = groupKey(l.sellerId, l.productId);
    if (seen.has(key)) continue;
    seen.add(key);
    const rule = index.get(key);
    if (!rule) continue;
    const have = units.get(key) ?? 0;
    const next = rule.steps.find((s) => s.minQty > have);
    if (!next) continue;
    out.push({
      sellerId: l.sellerId,
      productId: l.productId,
      lineId: l.id,
      missingQty: next.minQty - have,
      nextBps: next.percentBps,
      currentBps: bpsForUnits(rule.steps, have),
    });
  }
  return out;
}

/** The largest % of a rule (search and shop badge, VP10). */
export function maxBps(steps: readonly VolumeStepForEval[]): number | null {
  const m = steps.reduce((a, s) => Math.max(a, s.percentBps), 0);
  return m > 0 ? m : null;
}

/** VP4: active, not deleted, inside its optional dates. */
export function isVolumeRuleLive(
  r: { status: string; deletedAt: Date | null; startsAt: Date | null; endsAt: Date | null },
  now: Date,
): boolean {
  if (r.status !== 'active' || r.deletedAt !== null) return false;
  if (r.startsAt && r.startsAt > now) return false;
  if (r.endsAt && r.endsAt <= now) return false;
  return true;
}

/**
 * Pure "buy X, get Y" deal evaluation (plan/34 section 10, BG2–BG5 and the BG13 nudges).
 * No database access. Money is bigint minor units; all ties are broken deterministically.
 */
import type { BogoOwnerType, BogoRewardKind } from '@shopnetic/contracts';

export interface DealLineForEval {
  id: string;
  sellerId: string;
  /** Lines without a product id never take part in a deal. */
  productId?: string | undefined;
  unitPriceMinor: bigint;
  qty: number;
  onSale: boolean;
}

export interface DealProductForEval {
  productId: string;
  title: string;
  slug: string;
  /** Variant where the deal seller sells it (nudge link, `?v=`); set only for live deals. */
  variantId?: string | null;
}

export interface BogoDealForEval {
  id: string;
  name: string;
  ownerType: BogoOwnerType;
  sellerId: string;
  sellerName: string | null;
  buyQty: number;
  getQty: number;
  rewardKind: BogoRewardKind;
  percentBps: number | null;
  amountMinor: bigint | null;
  maxSetsPerOrder: number | null;
  appliesToSaleItems: boolean;
  budgetMinor: bigint | null;
  spentMinor: bigint;
  createdAt: Date;
  /** In list order: the first product is the one a nudge links to. */
  buyProducts: DealProductForEval[];
  getProducts: DealProductForEval[];
}

/** One unit of a cart line (a line of qty 3 is 3 units). */
interface Unit {
  lineId: string;
  index: number;
  priceMinor: bigint;
  productId: string;
}

export interface DealUnitReward {
  lineId: string;
  discountMinor: bigint;
}

export interface AppliedDealResult {
  deal: BogoDealForEval;
  sets: number;
  discountMinor: bigint;
  /** Reward per get line (summed over its rewarded units). */
  perLine: Map<string, bigint>;
  /** Units used by the deal (buy and get), as `${lineId}#${index}` keys. */
  usedUnitKeys: string[];
}

export interface DealEvaluation {
  applied: AppliedDealResult[];
  totalMinor: bigint;
  /** Deal saving per line over all applied deals. */
  perLine: Map<string, bigint>;
}

export interface DealNudgeResult {
  deal: BogoDealForEval;
  missingBuyQty: number;
  missingGetQty: number;
  targetProduct: DealProductForEval | null;
  getProductTitle: string | null;
}

const unitKey = (u: Pick<Unit, 'lineId' | 'index'>): string => `${u.lineId}#${u.index}`;

/** Cheapest first; ties: lower line id, then lower unit index (BG3). */
function cheapestFirst(a: Unit, b: Unit): number {
  if (a.priceMinor !== b.priceMinor) return a.priceMinor < b.priceMinor ? -1 : 1;
  if (a.lineId !== b.lineId) return a.lineId < b.lineId ? -1 : 1;
  return a.index - b.index;
}

/** Most expensive first; ties: lower line id, then lower unit index (BG3). */
function dearestFirst(a: Unit, b: Unit): number {
  if (a.priceMinor !== b.priceMinor) return a.priceMinor > b.priceMinor ? -1 : 1;
  if (a.lineId !== b.lineId) return a.lineId < b.lineId ? -1 : 1;
  return a.index - b.index;
}

/** BG4: free = the unit price; percent = floor(unit × bps / 10000); fixed = min(amount, unit). */
export function rewardForUnit(
  deal: Pick<BogoDealForEval, 'rewardKind' | 'percentBps' | 'amountMinor'>,
  unitPriceMinor: bigint,
): bigint {
  if (unitPriceMinor <= 0n) return 0n;
  if (deal.rewardKind === 'free') return unitPriceMinor;
  if (deal.rewardKind === 'percent') {
    return (unitPriceMinor * BigInt(deal.percentBps ?? 0)) / 10000n;
  }
  const amount = deal.amountMinor ?? 0n;
  return amount > unitPriceMinor ? unitPriceMinor : amount;
}

/** BG2: a line counts for a deal only if it is the deal's seller's and its sale state is allowed. */
export function isLineInDealScope(
  line: Pick<DealLineForEval, 'sellerId' | 'onSale'>,
  deal: Pick<BogoDealForEval, 'sellerId' | 'appliesToSaleItems'>,
): boolean {
  if (line.sellerId !== deal.sellerId) return false;
  if (line.onSale && !deal.appliesToSaleItems) return false;
  return true;
}

function expandUnits(lines: readonly DealLineForEval[]): Unit[] {
  const units: Unit[] = [];
  for (const line of lines) {
    if (!line.productId) continue;
    for (let i = 0; i < line.qty; i++) {
      units.push({
        lineId: line.id,
        index: i,
        priceMinor: line.unitPriceMinor,
        productId: line.productId,
      });
    }
  }
  return units;
}

interface Pools {
  buy: Set<string>;
  get: Set<string>;
  /** Eligible units keyed by unitKey. */
  units: Map<string, Unit>;
}

function poolsFor(
  deal: BogoDealForEval,
  lines: readonly DealLineForEval[],
  free: ReadonlySet<string>,
): Pools {
  const buyIds = new Set(deal.buyProducts.map((p) => p.productId));
  const getIds = new Set(deal.getProducts.map((p) => p.productId));
  const scoped = lines.filter((l) => isLineInDealScope(l, deal));
  const pools: Pools = { buy: new Set(), get: new Set(), units: new Map() };
  for (const u of expandUnits(scoped)) {
    const key = unitKey(u);
    if (!free.has(key)) continue;
    const inBuy = buyIds.has(u.productId);
    const inGet = getIds.has(u.productId);
    if (!inBuy && !inGet) continue;
    pools.units.set(key, u);
    if (inBuy) pools.buy.add(key);
    if (inGet) pools.get.add(key);
  }
  return pools;
}

/**
 * Counts: units only in the buy list, only in the get list, and in both. A unit in both lists
 * may serve as either, but only once (BG3).
 */
function counts(pools: Pools): { buyOnly: number; getOnly: number; both: number } {
  let buyOnly = 0;
  let getOnly = 0;
  let both = 0;
  for (const key of pools.units.keys()) {
    const b = pools.buy.has(key);
    const g = pools.get.has(key);
    if (b && g) both++;
    else if (b) buyOnly++;
    else if (g) getOnly++;
  }
  return { buyOnly, getOnly, both };
}

/** Largest number of whole sets the unit counts allow (before the max-sets and budget caps). */
export function maxSetsByCount(
  c: { buyOnly: number; getOnly: number; both: number },
  buyQty: number,
  getQty: number,
): number {
  let sets = 0;
  for (;;) {
    const s = sets + 1;
    const needBuy = s * buyQty;
    const needGet = s * getQty;
    const bothForBuy = Math.max(0, needBuy - c.buyOnly);
    const bothForGet = Math.max(0, needGet - c.getOnly);
    if (bothForBuy + bothForGet > c.both) return sets;
    sets = s;
  }
}

/**
 * Picks the rewarded get units (cheapest first, BG3/CP-D28) for `sets` sets, skipping a cheap
 * unit only when taking it would leave too few units for the buy side. Then picks the buy
 * units: the most expensive unused buy-list units.
 */
function pickUnits(
  pools: Pools,
  deal: BogoDealForEval,
  sets: number,
): { gets: Unit[]; buys: Unit[] } | null {
  const needGet = sets * deal.getQty;
  const needBuy = sets * deal.buyQty;
  const getCandidates = [...pools.get].map((k) => pools.units.get(k)!).sort(cheapestFirst);
  const chosen = new Set<string>();

  const feasible = (picked: ReadonlySet<string>): boolean => {
    const remainingGets = needGet - picked.size;
    let pureGet = 0;
    let both = 0;
    let buyOnly = 0;
    for (const key of pools.units.keys()) {
      if (picked.has(key)) continue;
      const b = pools.buy.has(key);
      const g = pools.get.has(key);
      if (b && g) both++;
      else if (g) pureGet++;
      else if (b) buyOnly++;
    }
    if (remainingGets > pureGet + both) return false;
    const bothTakenByGets = Math.max(0, remainingGets - pureGet);
    return needBuy <= buyOnly + both - bothTakenByGets;
  };

  for (const unit of getCandidates) {
    if (chosen.size === needGet) break;
    const key = unitKey(unit);
    chosen.add(key);
    if (!feasible(chosen)) chosen.delete(key);
  }
  if (chosen.size !== needGet) return null;

  const buys = [...pools.buy]
    .filter((k) => !chosen.has(k))
    .map((k) => pools.units.get(k)!)
    .sort(dearestFirst)
    .slice(0, needBuy);
  if (buys.length !== needBuy) return null;

  return { gets: [...chosen].map((k) => pools.units.get(k)!), buys };
}

function budgetLeft(deal: BogoDealForEval): bigint | null {
  if (deal.budgetMinor === null) return null;
  return deal.budgetMinor > deal.spentMinor ? deal.budgetMinor - deal.spentMinor : 0n;
}

/**
 * One deal on its own over the still-free units (BG3, BG4, BG6 view-time budget). Returns null
 * when it gives no saving.
 */
export function evaluateDealAlone(
  deal: BogoDealForEval,
  lines: readonly DealLineForEval[],
  free: ReadonlySet<string>,
): AppliedDealResult | null {
  const pools = poolsFor(deal, lines, free);
  let sets = maxSetsByCount(counts(pools), deal.buyQty, deal.getQty);
  if (deal.maxSetsPerOrder !== null && sets > deal.maxSetsPerOrder) sets = deal.maxSetsPerOrder;
  const left = budgetLeft(deal);

  // Fewer whole sets when the budget left cannot pay for all of them (BG6).
  for (; sets > 0; sets--) {
    const picked = pickUnits(pools, deal, sets);
    if (!picked) continue;
    const perLine = new Map<string, bigint>();
    let total = 0n;
    for (const unit of picked.gets) {
      const reward = rewardForUnit(deal, unit.priceMinor);
      if (reward <= 0n) continue;
      perLine.set(unit.lineId, (perLine.get(unit.lineId) ?? 0n) + reward);
      total += reward;
    }
    if (total <= 0n) return null;
    if (left !== null && total > left) continue;
    return {
      deal,
      sets,
      discountMinor: total,
      perLine,
      usedUnitKeys: [...picked.gets, ...picked.buys].map(unitKey),
    };
  }
  return null;
}

function olderDealFirst(a: BogoDealForEval, b: BogoDealForEval): number {
  const t = a.createdAt.getTime() - b.createdAt.getTime();
  if (t !== 0) return t;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * BG5 "best for buyer (greedy)": every live deal is evaluated alone on the units still free;
 * the one with the biggest saving is applied and its units are removed; repeat until no deal
 * gives a saving. Ties: older created_at, then lower id. A unit counts for at most one deal.
 */
export function evaluateDeals(
  lines: readonly DealLineForEval[],
  deals: readonly BogoDealForEval[],
): DealEvaluation {
  const free = new Set(expandUnits(lines).map(unitKey));
  const pending = [...deals].sort(olderDealFirst);
  const applied: AppliedDealResult[] = [];

  for (;;) {
    let best: AppliedDealResult | null = null;
    for (const deal of pending) {
      const result = evaluateDealAlone(deal, lines, free);
      if (!result) continue;
      // `pending` is in tie order, so only a strictly bigger saving replaces the best.
      if (!best || result.discountMinor > best.discountMinor) best = result;
    }
    if (!best) break;
    applied.push(best);
    for (const key of best.usedUnitKeys) free.delete(key);
    pending.splice(pending.indexOf(best.deal), 1);
  }

  const perLine = new Map<string, bigint>();
  let totalMinor = 0n;
  for (const a of applied) {
    totalMinor += a.discountMinor;
    for (const [lineId, amount] of a.perLine) {
      perLine.set(lineId, (perLine.get(lineId) ?? 0n) + amount);
    }
  }
  return { applied, totalMinor, perLine };
}

function sameProductLists(deal: BogoDealForEval): boolean {
  const buy = new Set(deal.buyProducts.map((p) => p.productId));
  const get = deal.getProducts.map((p) => p.productId);
  return get.length === buy.size && get.every((id) => buy.has(id));
}

/**
 * Saving of one more set, for the budget check of a nudge: the deal's own saving per set when it
 * already applies (the measure placement uses to end it, BG6), else the reward on the cheapest
 * get-list unit in the cart (or the fixed amount). Null when it cannot be known from the cart.
 */
function nextSetSaving(
  deal: BogoDealForEval,
  pools: Pools,
  own: AppliedDealResult | undefined,
): bigint | null {
  if (own && own.sets > 0) return own.discountMinor / BigInt(own.sets);
  let cheapest: bigint | null = null;
  for (const key of pools.get) {
    const price = pools.units.get(key)?.priceMinor;
    if (price !== undefined && (cheapest === null || price < cheapest)) cheapest = price;
  }
  if (cheapest !== null) return rewardForUnit(deal, cheapest) * BigInt(deal.getQty);
  if (deal.rewardKind === 'fixed' && deal.amountMinor !== null) {
    return deal.amountMinor * BigInt(deal.getQty);
  }
  return null;
}

/**
 * BG13 / CP-D31 nudges: for each deal the cart touches (at least one unit in its lists, in scope),
 * what is missing for one more set. Measured on the units the other applied deals left free (a
 * unit counts for one deal only, BG5), so following a nudge really adds a set. No nudge when the
 * deal is at its max sets or its budget left cannot pay one more set (BG6).
 */
export function computeDealNudges(
  lines: readonly DealLineForEval[],
  deals: readonly BogoDealForEval[],
  applied: readonly AppliedDealResult[] = [],
): DealNudgeResult[] {
  const all = expandUnits(lines).map(unitKey);
  const nudges: DealNudgeResult[] = [];

  for (const deal of [...deals].sort(olderDealFirst)) {
    const usedByOthers = new Set(
      applied.filter((a) => a.deal.id !== deal.id).flatMap((a) => a.usedUnitKeys),
    );
    const free = new Set(all.filter((k) => !usedByOthers.has(k)));
    const pools = poolsFor(deal, lines, free);
    if (pools.units.size === 0) continue;
    const own = applied.find((a) => a.deal.id === deal.id);
    const left = budgetLeft(deal);
    if (left !== null) {
      const leftAfterThisCart = left - (own?.discountMinor ?? 0n);
      if (leftAfterThisCart <= 0n) continue;
      const perSet = nextSetSaving(deal, pools, own);
      if (perSet !== null && leftAfterThisCart < perSet) continue;
    }

    const c = counts(pools);
    const now = maxSetsByCount(c, deal.buyQty, deal.getQty);
    if (deal.maxSetsPerOrder !== null && now >= deal.maxSetsPerOrder) continue;
    const target = now + 1;
    const same = sameProductLists(deal);

    // Smallest number of units to add for one more set: x buy-list units and y get-list units.
    let bestX = -1;
    let bestY = -1;
    const limit = target * (deal.buyQty + deal.getQty);
    for (let total = 1; total <= limit && bestX < 0; total++) {
      // Prefer adding get units last: buy units first keeps "Add 1 more from …" wording.
      for (let x = total; x >= 0; x--) {
        const y = total - x;
        const ok = same
          ? maxSetsByCount({ ...c, both: c.both + total }, deal.buyQty, deal.getQty) >= target
          : maxSetsByCount(
              { buyOnly: c.buyOnly + x, getOnly: c.getOnly + y, both: c.both },
              deal.buyQty,
              deal.getQty,
            ) >= target;
        if (ok) {
          bestX = same ? total : x;
          bestY = same ? 0 : y;
          break;
        }
      }
    }
    if (bestX < 0) continue;

    const firstBuy = deal.buyProducts[0] ?? null;
    const firstGet = deal.getProducts[0] ?? null;
    nudges.push({
      deal,
      missingBuyQty: bestX,
      missingGetQty: bestY,
      targetProduct: bestX > 0 ? firstBuy : firstGet,
      getProductTitle: same ? null : (firstGet?.title ?? null),
    });
  }
  return nudges;
}

import {
  RECO_RAIL_MAX,
  RECO_RAIL_MIN,
  RECO_RAIL_PER_SELLER_MAX,
  type LocalizedText,
  type RecoRail,
  type RecoRailItem,
  type RecoRailSource,
  type SearchDocument,
} from '@shopnetic/contracts';

export type TitleParams = Record<string, string | LocalizedText>;

/** One list of candidates, in order; a rail's first step is its own list, the rest its fallback. */
export interface RailStep {
  source: RecoRailSource;
  ids: readonly string[];
  /** Overrides the rail's params for this step (for example the parent category's name). */
  titleParams?: TitleParams;
}

export interface RailPlan {
  rail: RecoRail;
  titleParams: TitleParams;
  steps: readonly RailStep[];
  /** RC-P6: at most 3 per seller; "More from this seller" has no cap (one seller by design). */
  sellerCap?: number;
}

export interface ShownProducts {
  /** Shown product id → its buy box seller (RC-T23); a product missing here is not shown. */
  sellers: ReadonlyMap<string, string | null>;
  /** Cards from the search index (in stock there too). */
  cards: ReadonlyMap<string, SearchDocument>;
}

/** One plan as assembled: every step's counts and the step that won (staff lookup, RC-P16). */
export interface ExplainedRail {
  plan: RailPlan;
  steps: Array<{ source: RecoRailSource; candidates: number; usable: number }>;
  /** Index of the winning step; `null` = no step had 4 usable products, the rail is not shown. */
  chosen: number | null;
  products: SearchDocument[];
}

/**
 * plan/52 RC-T22, RC-T23: turns plans into rails, in the given order. For each rail the first step
 * with at least 4 usable products wins (a step is never mixed with the next). Usable: shown, has a
 * card, not left out by the page (`exclude`), not already in a higher rail, at most 3 per seller
 * (unless the plan says otherwise).
 * At most 12 per rail. A rail with no such step is left out.
 */
export function assembleRails(
  plans: readonly RailPlan[],
  shown: ShownProducts,
  exclude: ReadonlySet<string>,
): RecoRailItem[] {
  return explainRails(plans, shown, exclude, { stopAtWinner: true }).flatMap((r) => {
    const step = r.chosen === null ? undefined : r.plan.steps[r.chosen];
    if (!step || r.chosen === null) return [];
    return [
      {
        rail: r.plan.rail,
        titleKey: r.plan.rail,
        titleParams: { ...r.plan.titleParams, ...step.titleParams },
        reason: { source: step.source, fallback: r.chosen > 0 },
        products: r.products,
      },
    ];
  });
}

/**
 * The same choice as {@link assembleRails}, with each step's counts. Staff see every step
 * (`stopAtWinner: false`); a usable count stops at 12 (a rail never shows more).
 */
export function explainRails(
  plans: readonly RailPlan[],
  shown: ShownProducts,
  exclude: ReadonlySet<string>,
  { stopAtWinner }: { stopAtWinner: boolean },
): ExplainedRail[] {
  const used = new Set<string>();
  const out: ExplainedRail[] = [];
  for (const plan of plans) {
    const rail: ExplainedRail = { plan, steps: [], chosen: null, products: [] };
    for (const [index, step] of plan.steps.entries()) {
      const products = pick(
        step.ids,
        shown,
        exclude,
        used,
        plan.sellerCap ?? RECO_RAIL_PER_SELLER_MAX,
      );
      rail.steps.push({
        source: step.source,
        candidates: step.ids.length,
        usable: products.length,
      });
      if (rail.chosen === null && products.length >= RECO_RAIL_MIN) {
        rail.chosen = index;
        rail.products = products;
        if (stopAtWinner) break;
      }
    }
    for (const p of rail.products) used.add(p.productId);
    out.push(rail);
  }
  return out;
}

function pick(
  ids: readonly string[],
  shown: ShownProducts,
  exclude: ReadonlySet<string>,
  used: ReadonlySet<string>,
  sellerCap: number,
): SearchDocument[] {
  const out: SearchDocument[] = [];
  const taken = new Set<string>();
  const perSeller = new Map<string, number>();
  for (const id of ids) {
    if (out.length >= RECO_RAIL_MAX) break;
    if (exclude.has(id) || used.has(id) || taken.has(id) || !shown.sellers.has(id)) continue;
    const card = shown.cards.get(id);
    if (!card) continue;
    const seller = shown.sellers.get(id) ?? null;
    if (seller) {
      const n = perSeller.get(seller) ?? 0;
      if (n >= sellerCap) continue;
      perSeller.set(seller, n + 1);
    }
    taken.add(id);
    out.push(card);
  }
  return out;
}

/** Every candidate id of the plans, once (one shown-ness query and one card call per request). */
export function candidateIds(plans: readonly RailPlan[]): string[] {
  const all = new Set<string>();
  for (const plan of plans) for (const step of plan.steps) for (const id of step.ids) all.add(id);
  return [...all];
}

/** Round robin over several ranked lists ("Inspired by your browsing" over the top categories). */
export function interleave(lists: readonly (readonly string[])[]): string[] {
  const out: string[] = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) {
    for (const l of lists) {
      const id = l[i];
      if (id !== undefined) out.push(id);
    }
  }
  return out;
}

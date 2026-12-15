import type {
  StorefrontMediaAsset,
  StorefrontProductDetail,
  StorefrontProductOffer,
  StorefrontVariant,
} from '@shopnetic/contracts';

/** optionTypeId → optionValueId for one variant. */
export type Selection = ReadonlyMap<string, string>;

export function selectionOf(variant: StorefrontVariant | undefined): Selection {
  return new Map((variant?.optionValues ?? []).map((ov) => [ov.optionTypeId, ov.optionValueId]));
}

function matches(variant: StorefrontVariant, typeId: string, valueId: string): boolean {
  return variant.optionValues.some(
    (ov) => ov.optionTypeId === typeId && ov.optionValueId === valueId,
  );
}

/** How many of `selection`'s axes (other than `skipTypeId`) the variant keeps. */
function overlap(variant: StorefrontVariant, selection: Selection, skipTypeId: string): number {
  let n = 0;
  for (const [typeId, valueId] of selection) {
    if (typeId !== skipTypeId && matches(variant, typeId, valueId)) n++;
  }
  return n;
}

/**
 * The variant a click on `typeId = valueId` leads to (plan/26 section 4): the
 * exact combination with the other current choices if it exists; otherwise the
 * variant with that value that keeps the most other choices, in-stock first.
 * `undefined` only when no variant has the value at all.
 */
export function variantForValue(
  variants: StorefrontVariant[],
  current: Selection,
  typeId: string,
  valueId: string,
): StorefrontVariant | undefined {
  let best: StorefrontVariant | undefined;
  let bestScore = -1;
  for (const v of variants) {
    if (!matches(v, typeId, valueId)) continue;
    // Keeping the other choices dominates stock; stock breaks ties.
    const score = overlap(v, current, typeId) * 2 + (v.inStock ? 1 : 0);
    if (score > bestScore) {
      best = v;
      bestScore = score;
    }
  }
  return best;
}

export type ValueState =
  /** Part of the selected variant. */
  | 'selected'
  /** Exact combination with the other choices exists and is in stock. */
  | 'available'
  /** Exact combination exists but no seller has stock. */
  | 'outOfStock'
  /** Not offered with the other current choices — picking it changes them. */
  | 'unavailable';

export function valueState(
  variants: StorefrontVariant[],
  current: Selection,
  typeId: string,
  valueId: string,
): ValueState {
  if (current.get(typeId) === valueId) return 'selected';
  const others = [...current].filter(([t]) => t !== typeId);
  const exact = variants.find(
    (v) => matches(v, typeId, valueId) && others.every(([t, val]) => matches(v, t, val)),
  );
  if (!exact) return 'unavailable';
  return exact.inStock ? 'available' : 'outOfStock';
}

/**
 * Gallery for a variant (plan/26 section 5): media whose tags all belong to the
 * variant, most specific first (more matched tags), then untagged/default media
 * at the end so the gallery is never empty when the product has any media.
 * Media tagged to a different value (e.g. White when Black is selected) is hidden.
 * Stable within a group, so the seller's `position` order is kept.
 */
export function resolveGallery(
  media: StorefrontMediaAsset[],
  variant: StorefrontVariant | undefined,
): StorefrontMediaAsset[] {
  const own = new Set((variant?.optionValues ?? []).map((ov) => ov.optionValueId));
  return media
    .filter((m) => m.optionValueIds.every((id) => own.has(id)))
    .map((m, i) => ({ m, i }))
    .sort((a, b) => b.m.optionValueIds.length - a.m.optionValueIds.length || a.i - b.i)
    .map(({ m }) => m);
}

/** Winning offer for the variant: the buy-box pick, else the first offer. */
export function buyBoxOffer(
  variant: StorefrontVariant | undefined,
): StorefrontProductOffer | undefined {
  if (!variant) return undefined;
  return variant.offers.find((o) => o.id === variant.buyBoxOfferId) ?? variant.offers[0];
}

/** The running campaign whose price the buyer pays; undefined once its deal units are gone. */
export function activeCampaign(
  offer: StorefrontProductOffer,
): NonNullable<StorefrontProductOffer['campaign']> | undefined {
  return offer.campaign && !offer.campaign.soldOut ? offer.campaign : undefined;
}

/** The seller's own price: the sale price when on sale. */
function ownPriceMinor(offer: StorefrontProductOffer): number {
  return offer.salePriceMinor ?? offer.priceMinor;
}

export function effectivePriceMinor(offer: StorefrontProductOffer): number {
  return activeCampaign(offer)?.priceMinor ?? ownPriceMinor(offer);
}

/** Struck through: the own price during a campaign, the normal price during a sale. */
export function compareAtPriceMinor(offer: StorefrontProductOffer): number | null {
  if (activeCampaign(offer)) return ownPriceMinor(offer);
  return offer.salePriceMinor != null ? offer.priceMinor : null;
}

export interface ResolvedSelection {
  variant: StorefrontVariant | undefined;
  /** `?v=` named a variant this product no longer has (plan/26 section 8). */
  staleParam: boolean;
}

/** Server-side `?v=` resolution — the deep link renders that variant directly (plan/28 section 2). */
export function resolveVariantParam(
  product: Pick<StorefrontProductDetail, 'variants' | 'selectedVariantId'>,
  raw: string | string[] | undefined,
): ResolvedSelection {
  const fallback =
    product.variants.find((v) => v.id === product.selectedVariantId) ?? product.variants[0];
  const param = Array.isArray(raw) ? raw[0] : raw;
  if (!param) return { variant: fallback, staleParam: false };
  const hit = product.variants.find((v) => v.id === param);
  return hit ? { variant: hit, staleParam: false } : { variant: fallback, staleParam: true };
}

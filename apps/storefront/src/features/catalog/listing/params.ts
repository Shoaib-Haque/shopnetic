import { z } from 'zod';
import { searchSortBySchema, type SearchSortBy } from '@shopnetic/contracts';

/** Products per listing page (search + category). */
export const LISTING_PAGE_SIZE = 24;
/** Meilisearch `maxTotalHits` (5000) / page size — deeper pages can't be served. */
export const LISTING_MAX_PAGE = Math.floor(5000 / LISTING_PAGE_SIZE);
/** Prices in the URL are major units (what the shopper typed: `minPrice=10` = $10). */
export const LISTING_MAX_PRICE = 1_000_000;
/** Single-currency marketplace for now — URL prices are major units of this currency. */
export const MARKETPLACE_CURRENCY = 'USD';

/**
 * Listing state as it lives in the URL (plan/09 section 4 — URL state is
 * shareable and SSR-friendly). Keys stay compatible with links that already
 * exist (`sortBy`, `inStockOnly`, `categoryPath`); `brand` is a repeated
 * brand slug.
 */
export interface ListingParams {
  q?: string;
  /** Department scope (search page only — the category page scopes by path). */
  categoryPath?: string;
  brands: string[];
  minPrice?: number;
  maxPrice?: number;
  /** plan/54 SR-T21: "n stars and up" (whole stars, 1 to 5). */
  minRating?: number;
  inStockOnly: boolean;
  /** plan/51 DG-T57: downloads and licence keys only. */
  digitalOnly: boolean;
  /** plan/54 SR-D20: only products on sale. */
  onSaleOnly: boolean;
  sortBy: SearchSortBy;
  page: number;
}

/** A change to listing state; `undefined` clears an optional key. */
export type ListingPatch = { [K in keyof ListingParams]?: ListingParams[K] | undefined };

export type RawSearchParams = Record<string, string | string[] | undefined>;

const SLUG = /^[a-z0-9][a-z0-9-]{0,119}$/;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const all = (v: string | string[] | undefined) =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];

const ratingSchema = z.coerce.number().int().min(1).max(5);
const priceSchema = z.coerce.number().finite().min(0).max(LISTING_MAX_PRICE);

/**
 * Parse untrusted query params at the boundary (plan/CODING-RULES.md section B4).
 * Anything malformed falls back to its default instead of erroring — a
 * hand-edited URL should still show a listing.
 */
export function parseListingParams(raw: RawSearchParams): ListingParams {
  const q = first(raw['q'])?.trim().slice(0, 200) || undefined;
  const categoryPath = first(raw['categoryPath']);
  const brands = [...new Set(all(raw['brand']).filter((b) => SLUG.test(b)))].slice(0, 20);

  const parsePrice = (v: string | undefined) => {
    if (v === undefined || v.trim() === '') return undefined;
    const r = priceSchema.safeParse(v);
    return r.success ? r.data : undefined;
  };
  let minPrice = parsePrice(first(raw['minPrice']));
  let maxPrice = parsePrice(first(raw['maxPrice']));
  // A reversed range is a typo, not "nothing matches".
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    [minPrice, maxPrice] = [maxPrice, minPrice];
  }

  const sort = searchSortBySchema.safeParse(first(raw['sortBy']));
  const rating = ratingSchema.safeParse(first(raw['minRating']));
  const page = z.coerce.number().int().min(1).max(LISTING_MAX_PAGE).safeParse(first(raw['page']));

  const params: ListingParams = {
    brands,
    inStockOnly: first(raw['inStockOnly']) === 'true',
    digitalOnly: first(raw['digitalOnly']) === 'true',
    onSaleOnly: first(raw['onSaleOnly']) === 'true',
    sortBy: sort.success ? sort.data : 'relevance',
    page: page.success ? page.data : 1,
  };
  if (q) params.q = q;
  if (categoryPath && SLUG.test(categoryPath)) params.categoryPath = categoryPath;
  if (minPrice !== undefined) params.minPrice = minPrice;
  if (maxPrice !== undefined) params.maxPrice = maxPrice;
  if (rating.success) params.minRating = rating.data;
  return params;
}

/** True when any narrowing filter is applied (drives `noindex` and "Clear all"). */
export function hasActiveFilters(p: ListingParams): boolean {
  return (
    p.brands.length > 0 ||
    p.minPrice !== undefined ||
    p.maxPrice !== undefined ||
    p.minRating !== undefined ||
    p.inStockOnly ||
    p.digitalOnly ||
    p.onSaleOnly ||
    p.categoryPath !== undefined
  );
}

/** plan/49 CM-T48: the "Featured" row shows on the plain first page only (a department is fine). */
export function showsFeaturedRow(p: ListingParams): boolean {
  const { categoryPath: _department, ...rest } = p;
  return p.page === 1 && p.sortBy === 'relevance' && !hasActiveFilters(rest);
}

/**
 * Build a listing URL. Defaults (page 1, relevance) are omitted so equivalent
 * states share one URL. Any filter change resets to page 1 unless `page` is
 * given explicitly.
 */
export function listingHref(
  basePath: string,
  current: ListingParams,
  patch: ListingPatch = {},
): string {
  const next: ListingPatch = { ...current, page: 1, ...patch };
  const qs = new URLSearchParams();
  if (next.q) qs.set('q', next.q);
  if (next.categoryPath) qs.set('categoryPath', next.categoryPath);
  for (const b of next.brands ?? []) qs.append('brand', b);
  if (next.minPrice !== undefined) qs.set('minPrice', String(next.minPrice));
  if (next.maxPrice !== undefined) qs.set('maxPrice', String(next.maxPrice));
  if (next.minRating !== undefined) qs.set('minRating', String(next.minRating));
  if (next.inStockOnly) qs.set('inStockOnly', 'true');
  if (next.digitalOnly) qs.set('digitalOnly', 'true');
  if (next.onSaleOnly) qs.set('onSaleOnly', 'true');
  if (next.sortBy && next.sortBy !== 'relevance') qs.set('sortBy', next.sortBy);
  if (next.page && next.page > 1) qs.set('page', String(next.page));
  const s = qs.toString();
  return s ? `${basePath}?${s}` : basePath;
}

/** Remove one key (or one brand) from the current state — used by filter chips. */
export function withoutFilter(
  current: ListingParams,
  key:
    | 'categoryPath'
    | 'brand'
    | 'price'
    | 'minRating'
    | 'inStockOnly'
    | 'digitalOnly'
    | 'onSaleOnly',
  brand?: string,
): ListingPatch {
  switch (key) {
    case 'categoryPath':
      return { categoryPath: undefined };
    case 'brand':
      return { brands: current.brands.filter((b) => b !== brand) };
    case 'price':
      return { minPrice: undefined, maxPrice: undefined };
    case 'minRating':
      return { minRating: undefined };
    case 'inStockOnly':
      return { inStockOnly: false };
    case 'digitalOnly':
      return { digitalOnly: false };
    case 'onSaleOnly':
      return { onSaleOnly: false };
  }
}

export function toggleBrand(current: ListingParams, slug: string): ListingPatch {
  return current.brands.includes(slug)
    ? { brands: current.brands.filter((b) => b !== slug) }
    : { brands: [...current.brands, slug] };
}

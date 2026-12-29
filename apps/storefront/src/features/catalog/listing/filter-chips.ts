import { listingHref, withoutFilter, type ListingParams } from './params';

/** Which filters a scope shows as chips (the scope's own axis is never a chip). */
export interface ChipScope {
  /** A category page is already scoped by its path — no department chip. */
  categoryFixed: boolean;
  /** A brand page is already scoped to one brand — no brand chips. */
  brandFixed: boolean;
}

export interface FilterChip {
  /** Stable identity (not the href, which changes with every other filter) so chips animate, not remount. */
  key: string;
  label: string;
  href: string;
}

export interface ChipLabels {
  categoryName: (slug: string) => string;
  brandName: (slug: string) => string;
  price: (min: number | undefined, max: number | undefined) => string;
  rating: (min: number) => string;
  inStock: string;
  digital: string;
  onSale: string;
}

/** Active-filter chips; each removes exactly one filter. Pure (unit-tested). */
export function buildFilterChips(
  basePath: string,
  params: ListingParams,
  scope: ChipScope,
  labels: ChipLabels,
): FilterChip[] {
  const chips: FilterChip[] = [];
  if (!scope.categoryFixed && params.categoryPath) {
    chips.push({
      key: 'category',
      label: labels.categoryName(params.categoryPath),
      href: listingHref(basePath, params, withoutFilter(params, 'categoryPath')),
    });
  }
  if (!scope.brandFixed) {
    for (const slug of params.brands) {
      chips.push({
        key: `brand:${slug}`,
        label: labels.brandName(slug),
        href: listingHref(basePath, params, withoutFilter(params, 'brand', slug)),
      });
    }
  }
  if (params.minPrice !== undefined || params.maxPrice !== undefined) {
    chips.push({
      key: 'price',
      label: labels.price(params.minPrice, params.maxPrice),
      href: listingHref(basePath, params, withoutFilter(params, 'price')),
    });
  }
  if (params.minRating !== undefined) {
    chips.push({
      key: 'rating',
      label: labels.rating(params.minRating),
      href: listingHref(basePath, params, withoutFilter(params, 'minRating')),
    });
  }
  if (params.inStockOnly) {
    chips.push({
      key: 'stock',
      label: labels.inStock,
      href: listingHref(basePath, params, withoutFilter(params, 'inStockOnly')),
    });
  }
  if (params.digitalOnly) {
    chips.push({
      key: 'digital',
      label: labels.digital,
      href: listingHref(basePath, params, withoutFilter(params, 'digitalOnly')),
    });
  }
  if (params.onSaleOnly) {
    chips.push({
      key: 'sale',
      label: labels.onSale,
      href: listingHref(basePath, params, withoutFilter(params, 'onSaleOnly')),
    });
  }
  return chips;
}

/** How many chips a state shows — the "Filters (n)" count, without needing labels. */
export function countActiveChips(params: ListingParams, scope: ChipScope): number {
  return (
    (!scope.categoryFixed && params.categoryPath ? 1 : 0) +
    (scope.brandFixed ? 0 : params.brands.length) +
    (params.minPrice !== undefined || params.maxPrice !== undefined ? 1 : 0) +
    (params.minRating !== undefined ? 1 : 0) +
    (params.inStockOnly ? 1 : 0) +
    (params.digitalOnly ? 1 : 0) +
    (params.onSaleOnly ? 1 : 0)
  );
}

/** URL with every chip filter removed (query and sort kept). */
export function clearAllHref(basePath: string, params: ListingParams): string {
  return listingHref(basePath, params, {
    categoryPath: undefined,
    brands: [],
    minPrice: undefined,
    maxPrice: undefined,
    minRating: undefined,
    inStockOnly: false,
    digitalOnly: false,
    onSaleOnly: false,
  });
}

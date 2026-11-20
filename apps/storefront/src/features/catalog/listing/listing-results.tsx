import type { ReactNode } from 'react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { AlertTriangle } from 'lucide-react';
import { getCurrencyFactor, type SearchQueryResponse } from '@shopnetic/contracts';
import { searchProducts, type CategoryItem } from '../api';
import { EmptyState, Surface } from '@shopnetic/ui';
import { localized } from '@/lib/localized';
import { JsonLd, absoluteUrl } from '@/lib/json-ld';
import { FacetPanel, type DepartmentNav } from './facet-panel';
import { FilterDrawer } from './filter-drawer';
import { ListingGridStream } from './listing-grid-stream';
import { Pagination } from './pagination';
import { SortSelect } from './sort-select';
import { clearAllHref as clearAllHrefOf, countActiveChips, type ChipScope } from './filter-chips';
import {
  LISTING_PAGE_SIZE,
  MARKETPLACE_CURRENCY,
  hasActiveFilters,
  listingHref,
  type ListingParams,
} from './params';

export { MARKETPLACE_CURRENCY } from './params';

export type ListingScope =
  | { kind: 'search' }
  /** Root→leaf chain of the category being browsed. */
  | { kind: 'category'; chain: CategoryItem[] }
  /** One shop's products; cards show that shop's price (plan/04 Group 8). */
  | { kind: 'shop'; sellerSlug: string }
  /** One brand's products (plan/04 Group 12). */
  | { kind: 'brand'; brandSlug: string; brandName: string };

interface ListingResultsProps {
  locale: string;
  basePath: string;
  params: ListingParams;
  scope: ListingScope;
  categories: CategoryItem[];
  /** Rendered instead of the error card when search fails (shop page: DB-backed grid). */
  fallback?: ReactNode;
}

const SORTS = [
  ['relevance', 'relevance'],
  ['price_asc', 'priceAsc'],
  ['price_desc', 'priceDesc'],
  ['newest', 'newest'],
  ['best_selling', 'bestSelling'],
] as const;

/** Which filter axes a scope already fixes (they never show as chips). */
export function chipScopeOf(scope: ListingScope): ChipScope {
  return { categoryFixed: scope.kind === 'category', brandFixed: scope.kind === 'brand' };
}

/**
 * Sorts a scope can honour. Inside a shop the index can only sort by the
 * buy-box price, not that shop's, so price sorts (and "best selling" =
 * seller count) are hidden there rather than ordering by someone else's price.
 */
export function sortsFor(scope: ListingScope) {
  return scope.kind === 'shop'
    ? SORTS.filter(([value]) => value === 'relevance' || value === 'newest')
    : SORTS;
}

/**
 * Fetch + render one listing state: facets, toolbar, grid, pagination. The
 * active-filter chips row lives in the page above this boundary
 * (`ListingChips`) so it can animate across filter changes.
 * Rendered inside a `<Suspense key={url}>` by the page, so every filter/sort/
 * page change shows `ListingSkeleton` instead of leaving stale rows on screen.
 */
export async function ListingResults({
  locale,
  basePath,
  params,
  scope,
  categories,
  fallback,
}: ListingResultsProps) {
  const t = await getTranslations('catalog');
  const factor = getCurrencyFactor(MARKETPLACE_CURRENCY);
  const leaf = scope.kind === 'category' ? scope.chain[scope.chain.length - 1] : undefined;

  const result = await searchProducts({
    q: params.q,
    categoryPath: leaf?.slug ?? params.categoryPath,
    sellerSlug: scope.kind === 'shop' ? scope.sellerSlug : undefined,
    brandSlugs:
      scope.kind === 'brand'
        ? [scope.brandSlug]
        : params.brands.length > 0
          ? params.brands
          : undefined,
    minPrice: params.minPrice !== undefined ? Math.round(params.minPrice * factor) : undefined,
    maxPrice: params.maxPrice !== undefined ? Math.round(params.maxPrice * factor) : undefined,
    inStockOnly: params.inStockOnly || undefined,
    sortBy: params.sortBy,
    page: params.page,
    limit: LISTING_PAGE_SIZE,
  });

  const selfHref = listingHref(basePath, params, { page: params.page });

  if (!result && fallback) return <>{fallback}</>;
  if (!result) {
    // Failure is not "no results" (section E5) — say so, offer a retry.
    return (
      <section
        role="alert"
        className="flex flex-col items-center gap-3 rounded-card bg-surface px-6 py-16 text-center shadow-1"
      >
        <AlertTriangle className="h-10 w-10 text-warning" aria-hidden="true" />
        <h2 className="text-lg font-semibold">{t('listing.errorTitle')}</h2>
        <p className="max-w-md text-sm text-muted-foreground">{t('listing.errorBody')}</p>
        {/* Full reload on purpose: re-runs the server fetch even for the same URL. */}
        <a
          href={selfHref}
          className="inline-flex h-11 items-center rounded-control border bg-surface px-4 text-sm font-medium hover:bg-muted"
        >
          {t('listing.retry')}
        </a>
      </section>
    );
  }

  const departments = buildDepartments({
    scope,
    params,
    basePath,
    locale,
    categories,
    result,
    anyDepartment: t('filter.anyDepartment'),
  });
  const currencySymbol = currencySymbolOf(MARKETPLACE_CURRENCY, locale);
  const activeCount = countActiveChips(params, chipScopeOf(scope));
  const clearAllHref = clearAllHrefOf(basePath, params);

  const panel = (idPrefix: string) => (
    <FacetPanel
      basePath={basePath}
      params={params}
      brands={result.facets.brands}
      departments={departments}
      currencySymbol={currencySymbol}
      showPrice={scope.kind !== 'shop'}
      showBrands={scope.kind !== 'brand'}
      idPrefix={idPrefix}
    />
  );

  const from = result.totalHits === 0 ? 0 : (params.page - 1) * LISTING_PAGE_SIZE + 1;
  const to = Math.min(params.page * LISTING_PAGE_SIZE, result.totalHits);
  const totalPages = Math.min(result.totalPages, Math.ceil(5000 / LISTING_PAGE_SIZE));

  return (
    <div className="flex gap-6">
      {scope.kind === 'category' && result.hits.length > 0 && (
        // Category pages carry an ItemList of the products shown (plan/10 section 4).
        <JsonLd
          data={{
            '@context': 'https://schema.org',
            '@type': 'ItemList',
            itemListElement: result.hits.map((h, i) => ({
              '@type': 'ListItem',
              position: from + i,
              url: absoluteUrl(`/${locale}/p/${h.slug}`),
              name: h.title,
            })),
          }}
        />
      )}
      <aside
        aria-label={t('filter.title')}
        className="sticky top-4 hidden max-h-[calc(100dvh-2rem)] w-[16.5rem] shrink-0 self-start overflow-y-auto rounded-card bg-surface p-4 shadow-1 lg:block"
      >
        {panel('desktop')}
      </aside>

      <section
        aria-label={t('listing.resultsLabel')}
        className="flex min-w-0 flex-1 flex-col gap-4"
      >
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-3">
          <p className="text-body-sm text-muted-foreground" aria-live="polite">
            {result.hits.length > 0
              ? t('listing.range', { from, to, total: result.totalHits })
              : // Past the last page: a "193–13" range would be nonsense.
                t('listing.total', { total: result.totalHits })}
          </p>
          <div className="flex items-center gap-2">
            <FilterDrawer
              label={t('filter.title')}
              closeLabel={t('filter.close')}
              activeCount={activeCount}
            >
              {panel('mobile')}
            </FilterDrawer>
            <SortSelect
              value={params.sortBy}
              label={t('sort.label')}
              options={sortsFor(scope).map(([value, key]) => ({
                value,
                label: t(`sort.${key}`),
                href: listingHref(basePath, params, { sortBy: value }),
              }))}
            />
          </div>
        </div>

        {result.hits.length > 0 ? (
          <ListingGridStream
            initialHits={result.hits}
            initialPage={params.page}
            totalPages={totalPages}
            totalHits={result.totalHits}
            locale={locale}
            basePath={basePath}
            params={params}
            {...(scope.kind === 'shop' ? { shopSlug: scope.sellerSlug } : {})}
            {...(scope.kind === 'brand' ? { brandSlug: scope.brandSlug } : {})}
          >
            <Pagination
              page={params.page}
              totalPages={totalPages}
              hrefFor={(page) => listingHref(basePath, params, { page })}
            />
          </ListingGridStream>
        ) : result.totalHits > 0 ? (
          // `?page=` beyond the last page (stale link / hand-edited URL) — not "nothing matches".
          <Surface className="flex flex-col items-center gap-3 px-6 py-16 text-center">
            <p className="text-body-sm text-muted-foreground">{t('listing.pastEnd')}</p>
            <Link
              href={listingHref(basePath, params, { page: 1 })}
              className="text-sm font-medium text-primary hover:underline"
            >
              {t('listing.backToFirst')}
            </Link>
          </Surface>
        ) : (
          <Surface className="py-6">
            <EmptyState
              illustration="search"
              title={
                scope.kind === 'brand' && !hasActiveFilters(params)
                  ? t('brands.noProductsTitle')
                  : t('search.zeroResults')
              }
              description={
                hasActiveFilters(params)
                  ? t('listing.zeroWithFilters')
                  : scope.kind === 'shop'
                    ? t('seller.noListings')
                    : scope.kind === 'brand'
                      ? t('brands.noProducts')
                      : t('search.zeroResultsHint')
              }
              action={{
                href: hasActiveFilters(params)
                  ? clearAllHref
                  : scope.kind === 'brand'
                    ? `/${locale}/brands`
                    : `/${locale}/search`,
                label: hasActiveFilters(params)
                  ? t('filter.clearAll')
                  : scope.kind === 'brand'
                    ? t('brands.browseAllBrands')
                    : t('listing.browseAll'),
              }}
            />
          </Surface>
        )}
      </section>
    </div>
  );
}

function currencySymbolOf(currency: string, locale: string): string {
  return (
    new Intl.NumberFormat(locale, { style: 'currency', currency })
      .formatToParts(0)
      .find((p) => p.type === 'currency')?.value ?? currency
  );
}

function buildDepartments({
  scope,
  params,
  basePath,
  locale,
  categories,
  result,
  anyDepartment,
}: {
  scope: ListingScope;
  params: ListingParams;
  basePath: string;
  locale: string;
  categories: CategoryItem[];
  result: SearchQueryResponse;
  anyDepartment: string;
}): DepartmentNav {
  const counts = new Map(result.facets.categories.map((c) => [c.id, c.count]));
  const name = (c: CategoryItem) => localized(c.nameI18n, locale, c.slug);
  const childrenOf = (id: string | null) =>
    categories
      .filter((c) => c.parentId === id)
      .sort((a, b) => a.position - b.position)
      .filter((c) => (counts.get(c.slug) ?? 0) > 0);

  if (scope.kind === 'category') {
    const current = scope.chain[scope.chain.length - 1];
    const parent = scope.chain[scope.chain.length - 2];
    const pathOf = (n: number) =>
      `/${locale}/c/${scope.chain
        .slice(0, n)
        .map((c) => c.slug)
        .join('/')}`;
    return {
      up: parent
        ? { href: pathOf(scope.chain.length - 1), name: name(parent) }
        : { href: `/${locale}/search`, name: anyDepartment },
      ...(current ? { current: name(current) } : {}),
      children: current
        ? childrenOf(current.id).map((c) => ({
            href: `${basePath}/${c.slug}`,
            name: name(c),
            count: counts.get(c.slug) ?? 0,
          }))
        : [],
    };
  }

  // Search: narrow by department via the `categoryPath` param.
  const scoped = params.categoryPath
    ? categories.find((c) => c.slug === params.categoryPath)
    : undefined;
  if (params.categoryPath) {
    return {
      up: {
        href: listingHref(basePath, params, { categoryPath: undefined }),
        name: anyDepartment,
      },
      current: scoped ? name(scoped) : params.categoryPath,
      children: scoped
        ? childrenOf(scoped.id).map((c) => ({
            href: listingHref(basePath, params, { categoryPath: c.slug }),
            name: name(c),
            count: counts.get(c.slug) ?? 0,
          }))
        : [],
    };
  }
  return {
    children: childrenOf(null).map((c) => ({
      href: listingHref(basePath, params, { categoryPath: c.slug }),
      name: name(c),
      count: counts.get(c.slug) ?? 0,
    })),
  };
}

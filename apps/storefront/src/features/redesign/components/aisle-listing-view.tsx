import Link from 'next/link';
import { getCurrencyFactor, type SearchDocument } from '@shopnetic/contracts';
import { fetchFeaturedSlot, searchProducts, type CategoryItem } from '@/features/catalog/api';
import { FeaturedRow } from '@/features/slots/featured-row';
import {
  LISTING_PAGE_SIZE,
  MARKETPLACE_CURRENCY,
  listingHref,
  showsFeaturedRow,
  type ListingParams,
} from '@/features/catalog/listing/params';
import { localized } from '@/lib/localized';
import { aisleClassName, resolveAisleColor, type AisleColorToken } from '../aisle-palette';
import { AisleProductTile } from './aisle-product-tile';

interface AisleListingViewProps {
  locale: string;
  title: string;
  subtitle?: string | undefined;
  basePath: string;
  params: ListingParams;
  categorySlug?: string | undefined;
  categoryToken?: AisleColorToken | undefined;
  subcategories?: CategoryItem[] | undefined;
}

const SORT_OPTIONS = [
  { value: 'relevance', label: 'Featured' },
  { value: 'rating_desc', label: 'Top rated' },
  { value: 'price_asc', label: 'Price: Low to high' },
  { value: 'price_desc', label: 'Price: High to low' },
  { value: 'newest', label: 'Newest' },
  { value: 'best_selling', label: 'Best selling' },
] as const;

/**
 * Redesigned department / search listing view (plan/54 SR2, REPORT Must-fix 5 & 7).
 * Keeps full parity: server-side rating & price filters, all brand facets, Featured
 * slot row, mobile-accessible sort links, edge-to-edge quilt, and pagination.
 */
export async function AisleListingView({
  locale,
  title,
  subtitle,
  basePath,
  params,
  categorySlug,
  categoryToken,
  subcategories = [],
}: AisleListingViewProps) {
  const factor = getCurrencyFactor(MARKETPLACE_CURRENCY);
  const token =
    categoryToken ??
    resolveAisleColor({
      slug: categorySlug ?? params.categoryPath,
    });

  const featuredCategory = categorySlug ?? params.categoryPath;
  const hasFeatured =
    showsFeaturedRow(params) && (params.q !== undefined || featuredCategory !== undefined);

  const [featured, result] = await Promise.all([
    hasFeatured
      ? fetchFeaturedSlot({ q: params.q, category: featuredCategory }).catch(() => null)
      : Promise.resolve(null),
    searchProducts({
      q: params.q,
      categoryPath: categorySlug ?? params.categoryPath,
      brandSlugs: params.brands.length > 0 ? params.brands : undefined,
      minPrice: params.minPrice !== undefined ? Math.round(params.minPrice * factor) : undefined,
      maxPrice: params.maxPrice !== undefined ? Math.round(params.maxPrice * factor) : undefined,
      minRating: params.minRating,
      inStockOnly: params.inStockOnly || undefined,
      digitalOnly: params.digitalOnly || undefined,
      sortBy: params.sortBy,
      page: params.page,
      limit: LISTING_PAGE_SIZE,
    }),
  ]);

  if (!result) {
    return (
      <main>
        <section className={`aisle-lead ${aisleClassName(token)}`}>
          <div>
            <h1>{title}</h1>
          </div>
        </section>
        <div className="px-[var(--gut)] py-16 text-center">
          <p className="text-lg font-semibold text-[var(--ink)]">
            We couldn&rsquo;t load products right now.
          </p>
          <a href={listingHref(basePath, params, { page: params.page })} className="aisle-btn mt-5">
            Try again
          </a>
        </div>
      </main>
    );
  }

  const hits: SearchDocument[] = result.hits;
  const brandFacets = result.facets.brands ?? [];
  const leadCutouts = hits
    .filter((p) => p.primaryImageUrl)
    .slice(0, 3)
    .map((p) => p.primaryImageUrl!);

  const rating4Href = listingHref(basePath, params, {
    minRating: params.minRating === 4 ? undefined : 4,
  });

  const inStockHref = listingHref(basePath, params, {
    inStockOnly: !params.inStockOnly,
    page: 1,
  });
  const digitalHref = listingHref(basePath, params, {
    digitalOnly: !params.digitalOnly,
    page: 1,
  });

  const hasFiltersActive =
    params.inStockOnly ||
    params.digitalOnly ||
    params.brands.length > 0 ||
    params.minPrice !== undefined ||
    params.maxPrice !== undefined ||
    params.minRating !== undefined;

  return (
    <main>
      {/* Full-bleed department lead banner */}
      <section className={`aisle-lead ${aisleClassName(token)}`}>
        <div>
          <p className="mb-2 text-sm font-semibold uppercase tracking-[0.05em] opacity-85">
            {result.totalHits.toLocaleString('en-US')} products
          </p>
          <h1>{title}</h1>
          {subtitle ? <p className="mt-3 max-w-[46ch] text-base opacity-90">{subtitle}</p> : null}
        </div>
        {leadCutouts.length > 0 ? (
          <div className="stack" aria-hidden="true">
            {leadCutouts.map((src, i) => (
              <img key={`${src}-${i}`} src={src} alt="" loading="eager" />
            ))}
          </div>
        ) : null}
      </section>

      {/* Sticky filter / price / brand / sort bar (works on ALL screen sizes including mobile) */}
      <div className="sticky top-[var(--aisle-hh)] z-20 transition-[top] duration-300 border-b border-[var(--line)] bg-[var(--paper)] px-[var(--gut)] py-2.5">
        <div
          className="flex items-center gap-2 overflow-x-auto pb-1"
          style={{ scrollbarWidth: 'none' }}
        >
          <Link
            href={inStockHref}
            aria-pressed={params.inStockOnly}
            className={`inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-sm font-semibold transition ${
              params.inStockOnly
                ? 'bg-[var(--ink)] text-[var(--paper)]'
                : 'shadow-[inset_0_0_0_1.5px_var(--line)] hover:shadow-[inset_0_0_0_1.5px_var(--ink)]'
            }`}
          >
            In stock
          </Link>

          <Link
            href={rating4Href}
            aria-pressed={params.minRating === 4}
            className={`inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-sm font-semibold transition ${
              params.minRating === 4
                ? 'bg-[var(--ink)] text-[var(--paper)]'
                : 'shadow-[inset_0_0_0_1.5px_var(--line)] hover:shadow-[inset_0_0_0_1.5px_var(--ink)]'
            }`}
          >
            4&#9733; &amp; up
          </Link>

          <Link
            href={digitalHref}
            aria-pressed={params.digitalOnly}
            className={`inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-sm font-semibold transition ${
              params.digitalOnly
                ? 'bg-[var(--ink)] text-[var(--paper)]'
                : 'shadow-[inset_0_0_0_1.5px_var(--line)] hover:shadow-[inset_0_0_0_1.5px_var(--ink)]'
            }`}
          >
            Digital
          </Link>

          {/* Price range form (preserved per SR-P10 / Must-fix 7) */}
          <form method="get" action={basePath} className="flex shrink-0 items-center gap-1.5 pl-1">
            {params.q ? <input type="hidden" name="q" value={params.q} /> : null}
            {params.categoryPath ? (
              <input type="hidden" name="categoryPath" value={params.categoryPath} />
            ) : null}
            {params.inStockOnly ? <input type="hidden" name="inStockOnly" value="true" /> : null}
            {params.digitalOnly ? <input type="hidden" name="digitalOnly" value="true" /> : null}
            {params.minRating !== undefined ? (
              <input type="hidden" name="minRating" value={params.minRating} />
            ) : null}
            {params.sortBy !== 'relevance' ? (
              <input type="hidden" name="sortBy" value={params.sortBy} />
            ) : null}
            {params.brands.map((b) => (
              <input key={b} type="hidden" name="brand" value={b} />
            ))}
            <input
              type="number"
              name="minPrice"
              min="0"
              step="1"
              defaultValue={params.minPrice ?? ''}
              placeholder="Min $"
              aria-label="Minimum price"
              className="h-9 w-20 rounded-full border border-[var(--line)] bg-[var(--paper)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--ink)]"
            />
            <span className="text-xs text-[var(--soft)]">–</span>
            <input
              type="number"
              name="maxPrice"
              min="0"
              step="1"
              defaultValue={params.maxPrice ?? ''}
              placeholder="Max $"
              aria-label="Maximum price"
              className="h-9 w-20 rounded-full border border-[var(--line)] bg-[var(--paper)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--ink)]"
            />
            <button
              type="submit"
              className="inline-flex h-9 items-center rounded-full bg-[var(--mist)] px-3 text-xs font-semibold text-[var(--ink)] hover:brightness-95"
            >
              Go
            </button>
          </form>

          {hasFiltersActive ? (
            <Link
              href={basePath}
              className="inline-flex h-9 shrink-0 items-center rounded-full px-3 text-xs font-semibold text-[var(--link)] underline underline-offset-2"
            >
              Clear
            </Link>
          ) : null}
        </div>

        {/* Second slim scrollable row: subcategories, all brand facets, and sort (always visible on mobile!) */}
        <div
          className="mt-1.5 flex items-center gap-2 overflow-x-auto pb-0.5"
          style={{ scrollbarWidth: 'none' }}
        >
          {subcategories.map((sub) => (
            <Link
              key={sub.id}
              href={`/${locale}/c/${categorySlug ? `${categorySlug}/` : ''}${sub.slug}`}
              className="inline-flex h-8 shrink-0 items-center rounded-full px-3 text-xs font-medium shadow-[inset_0_0_0_1px_var(--line)] transition hover:shadow-[inset_0_0_0_1px_var(--ink)]"
            >
              {localized(sub.nameI18n, locale, sub.slug)}
            </Link>
          ))}

          {brandFacets.map((b) => {
            const active = params.brands.includes(b.slug);
            const nextBrands = active
              ? params.brands.filter((x) => x !== b.slug)
              : [...params.brands, b.slug];
            return (
              <Link
                key={b.slug}
                href={listingHref(basePath, params, { brands: nextBrands, page: 1 })}
                aria-pressed={active}
                className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-medium transition ${
                  active
                    ? 'bg-[var(--ink)] text-[var(--paper)]'
                    : 'shadow-[inset_0_0_0_1px_var(--line)] hover:shadow-[inset_0_0_0_1px_var(--ink)]'
                }`}
              >
                <span>{b.name}</span>
                <span className="opacity-65">({b.count})</span>
              </Link>
            );
          })}

          <div
            className="ml-auto flex shrink-0 items-center gap-1 pl-3"
            role="group"
            aria-label="Sort results"
          >
            {SORT_OPTIONS.map((opt) => (
              <Link
                key={opt.value}
                href={listingHref(basePath, params, { sortBy: opt.value, page: 1 })}
                aria-current={params.sortBy === opt.value ? 'true' : undefined}
                className={`inline-flex h-8 shrink-0 items-center rounded-full px-2.5 text-xs font-semibold transition ${
                  params.sortBy === opt.value
                    ? 'bg-[var(--ink)] text-[var(--paper)]'
                    : 'text-[var(--soft)] hover:bg-[var(--mist)] hover:text-[var(--ink)]'
                }`}
              >
                {opt.label}
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* Featured merchandising slot row (preserved per SR-P10 / Must-fix 7) */}
      {featured && featured.products.length > 0 ? (
        <div className="px-[var(--gut)] py-6">
          <FeaturedRow featured={featured} locale={locale} />
        </div>
      ) : null}

      {/* Edge-to-edge touching quilt grid */}
      {hits.length === 0 ? (
        <div className="px-[var(--gut)] py-20 text-center">
          <h2 className="aisle-heading text-2xl text-[var(--ink)]">No matching products</h2>
          <p className="mt-2 text-sm text-[var(--soft)]">
            Try clearing a filter or exploring another department.
          </p>
          <Link href={basePath} className="aisle-btn mt-6">
            Clear filters
          </Link>
        </div>
      ) : (
        <div className="aisle-quilt">
          {hits.map((p, i) => (
            <AisleProductTile
              key={p.id}
              product={p}
              locale={locale}
              aisle={categorySlug ? token : undefined}
              priority={i < 4}
            />
          ))}
        </div>
      )}

      {/* Crawlable pagination */}
      {result.totalPages > 1 ? (
        <nav
          aria-label="Pagination"
          className="flex flex-wrap items-center justify-center gap-2 px-[var(--gut)] py-12"
        >
          {result.page > 1 ? (
            <Link
              href={listingHref(basePath, params, { page: result.page - 1 })}
              className="aisle-btn aisle-btn-line"
            >
              Previous
            </Link>
          ) : null}
          <span className="px-4 text-sm font-semibold tabular-nums text-[var(--soft)]">
            Page {result.page} of {result.totalPages}
          </span>
          {result.page < result.totalPages ? (
            <Link
              href={listingHref(basePath, params, { page: result.page + 1 })}
              className="aisle-btn"
            >
              Next page
            </Link>
          ) : null}
        </nav>
      ) : null}
    </main>
  );
}

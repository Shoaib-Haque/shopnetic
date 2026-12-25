import Link from 'next/link';
import { getCurrencyFactor, type SearchDocument } from '@shopnetic/contracts';
import { searchProducts, type CategoryItem } from '@/features/catalog/api';
import {
  LISTING_PAGE_SIZE,
  MARKETPLACE_CURRENCY,
  listingHref,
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
  minRating?: number | undefined;
}

const SORT_OPTIONS = [
  { value: 'relevance', label: 'Featured' },
  { value: 'price_asc', label: 'Price: Low to high' },
  { value: 'price_desc', label: 'Price: High to low' },
  { value: 'newest', label: 'Newest' },
  { value: 'best_selling', label: 'Best selling' },
] as const;

/**
 * Redesigned department / search listing view (plan/54 SR2).
 * Full-bleed department-colour header with stacked cutouts, sticky chip toolbar
 * (including "4★ and up" filter per SR-D15), edge-to-edge touching quilt grid,
 * and crawlable pagination.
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
  minRating,
}: AisleListingViewProps) {
  const factor = getCurrencyFactor(MARKETPLACE_CURRENCY);
  const token =
    categoryToken ??
    resolveAisleColor({
      slug: categorySlug ?? params.categoryPath,
    });

  const result = await searchProducts({
    q: params.q,
    categoryPath: categorySlug ?? params.categoryPath,
    brandSlugs: params.brands.length > 0 ? params.brands : undefined,
    minPrice: params.minPrice !== undefined ? Math.round(params.minPrice * factor) : undefined,
    maxPrice: params.maxPrice !== undefined ? Math.round(params.maxPrice * factor) : undefined,
    inStockOnly: params.inStockOnly || undefined,
    digitalOnly: params.digitalOnly || undefined,
    sortBy: params.sortBy,
    page: params.page,
    limit: LISTING_PAGE_SIZE,
  });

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

  let hits: SearchDocument[] = result.hits;
  if (minRating && minRating > 0) {
    hits = hits.filter((p) => p.ratingCount > 0 && p.ratingAvg >= minRating);
  }
  const leadCutouts = hits
    .filter((p) => p.primaryImageUrl)
    .slice(0, 3)
    .map((p) => p.primaryImageUrl!);

  const rating4Href = (() => {
    const base = listingHref(basePath, params, { page: 1 });
    const sep = base.includes('?') ? '&' : '?';
    return minRating === 4 ? base : `${base}${sep}minRating=4`;
  })();

  const inStockHref = listingHref(basePath, params, {
    inStockOnly: !params.inStockOnly,
    page: 1,
  });
  const digitalHref = listingHref(basePath, params, {
    digitalOnly: !params.digitalOnly,
    page: 1,
  });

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

      {/* Sticky filter / sort chip bar */}
      <div
        className="sticky top-[112px] z-20 flex items-center gap-2 overflow-x-auto border-b border-[var(--line)] bg-[var(--paper)] px-[var(--gut)] py-3"
        style={{ scrollbarWidth: 'none' }}
      >
        <Link
          href={inStockHref}
          aria-pressed={params.inStockOnly}
          className={`inline-flex h-10 shrink-0 items-center rounded-full px-4 text-sm font-semibold transition ${
            params.inStockOnly
              ? 'bg-[var(--ink)] text-[var(--paper)]'
              : 'shadow-[inset_0_0_0_1.5px_var(--line)] hover:shadow-[inset_0_0_0_1.5px_var(--ink)]'
          }`}
        >
          In stock
        </Link>

        <Link
          href={rating4Href}
          aria-pressed={minRating === 4}
          className={`inline-flex h-10 shrink-0 items-center rounded-full px-4 text-sm font-semibold transition ${
            minRating === 4
              ? 'bg-[var(--ink)] text-[var(--paper)]'
              : 'shadow-[inset_0_0_0_1.5px_var(--line)] hover:shadow-[inset_0_0_0_1.5px_var(--ink)]'
          }`}
        >
          4&#9733; &amp; up
        </Link>

        <Link
          href={digitalHref}
          aria-pressed={params.digitalOnly}
          className={`inline-flex h-10 shrink-0 items-center rounded-full px-4 text-sm font-semibold transition ${
            params.digitalOnly
              ? 'bg-[var(--ink)] text-[var(--paper)]'
              : 'shadow-[inset_0_0_0_1.5px_var(--line)] hover:shadow-[inset_0_0_0_1.5px_var(--ink)]'
          }`}
        >
          Digital
        </Link>

        {subcategories.slice(0, 6).map((sub) => (
          <Link
            key={sub.id}
            href={`/${locale}/c/${categorySlug ? `${categorySlug}/` : ''}${sub.slug}`}
            className="inline-flex h-10 shrink-0 items-center rounded-full px-4 text-sm font-medium shadow-[inset_0_0_0_1.5px_var(--line)] transition hover:shadow-[inset_0_0_0_1.5px_var(--ink)]"
          >
            {localized(sub.nameI18n, locale, sub.slug)}
          </Link>
        ))}

        <div className="ml-auto flex shrink-0 items-center gap-2 pl-4">
          {SORT_OPTIONS.map((opt) => (
            <Link
              key={opt.value}
              href={listingHref(basePath, params, { sortBy: opt.value, page: 1 })}
              aria-current={params.sortBy === opt.value ? 'true' : undefined}
              className={`hidden h-9 items-center rounded-full px-3 text-xs font-semibold transition xl:inline-flex ${
                params.sortBy === opt.value
                  ? 'bg-[var(--mist)] text-[var(--ink)]'
                  : 'text-[var(--soft)] hover:text-[var(--ink)]'
              }`}
            >
              {opt.label}
            </Link>
          ))}
        </div>
      </div>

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

import type { Metadata } from 'next';
import { Suspense, type ReactNode } from 'react';
import type { RecoRailsQuery } from '@shopnetic/contracts';
import { notFound, permanentRedirect } from 'next/navigation';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { Container } from '@/components/layout/container';
import { fetchCategories, fetchCategoryBanner, type CategoryItem } from '@/features/catalog/api';
import { CategoryBanner } from '@/features/slots/category-banner';
import { Breadcrumbs } from '@/features/catalog/components/breadcrumbs';
import { ListingResults } from '@/features/catalog/listing/listing-results';
import { RailSkeleton } from '@/features/reco/components/rail-skeleton';
import { SurfaceRails } from '@/features/reco/components/surface-rails';
import { fetchRecoRails, settleRails } from '@/features/reco/server/fetch-rails';
import { ListingChips } from '@/features/catalog/listing/listing-chips';
import { ListingSkeleton } from '@/features/catalog/listing/listing-skeleton';
import {
  hasActiveFilters,
  listingHref,
  parseListingParams,
  type RawSearchParams,
} from '@/features/catalog/listing/params';
import { JsonLd, breadcrumbListLd } from '@/lib/json-ld';
import { localized } from '@/lib/localized';
import { linkPreview } from '@/lib/link-preview';
import { isAislesEnabled } from '@/features/redesign/switch';
import { AisleLead, AisleLeadPictures } from '@/features/redesign/components/aisle-lead';
import { resolveAisleColor } from '@/features/redesign/aisle-palette';

interface Props {
  params: Promise<{ locale: string; path: string[] }>;
  searchParams: Promise<RawSearchParams>;
}

/** Root→leaf chain for the leaf slug, or null if the slug isn't a live category. */
function resolveChain(categories: CategoryItem[], leafSlug: string): CategoryItem[] | null {
  const byId = new Map(categories.map((c) => [c.id, c]));
  let node = categories.find((c) => c.slug === leafSlug);
  if (!node) return null;
  const chain: CategoryItem[] = [];
  const seen = new Set<string>();
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    chain.unshift(node);
    node = node.parentId ? byId.get(node.parentId) : undefined;
  }
  return chain;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, path } = await params;
  const listing = parseListingParams(await searchParams);
  const chain = resolveChain(await fetchCategories(), path[path.length - 1] ?? '');
  const leaf = chain?.[chain.length - 1];
  const t = await getTranslations({ locale, namespace: 'catalog.listing' });
  if (!chain || !leaf) return { title: t('categoryNotFound'), robots: { index: false } };

  const name = localized(leaf.nameI18n, locale, leaf.slug);
  const canonicalPath = `/${locale}/c/${chain.map((c) => c.slug).join('/')}`;
  // Filtered combos and deep pages are noindex,follow; the clean URL is canonical (plan/10 section 1, 8).
  const indexable = !hasActiveFilters(listing) && listing.page === 1 && !listing.q;
  return {
    title: t('categoryMetaTitle', { name }),
    description: t('categoryMetaDescription', { name }),
    robots: { index: indexable, follow: true },
    alternates: {
      canonical: listing.page > 1 ? `${canonicalPath}?page=${listing.page}` : canonicalPath,
    },
    ...linkPreview({
      title: t('categoryMetaTitle', { name }),
      description: t('categoryMetaDescription', { name }),
    }),
  };
}

export default async function CategoryPage({ params, searchParams }: Props) {
  const { locale, path } = await params;
  setRequestLocale(locale);
  const [t, tReco] = await Promise.all([
    getTranslations('common'),
    getTranslations('common.reco.rails'),
  ]);
  const raw = await searchParams;
  const listing = parseListingParams(raw);
  // The category comes from the path; a stray `categoryPath` param must not re-scope it.
  delete listing.categoryPath;

  const categories = await fetchCategories();
  const chain = resolveChain(categories, path[path.length - 1] ?? '');
  if (!chain) notFound();

  const basePath = `/${locale}/c/${chain.map((c) => c.slug).join('/')}`;
  // `/c/t-shirts` or a wrong parent → 308 to the one real path (plan/10 section 2).
  if (path.join('/') !== chain.map((c) => c.slug).join('/')) {
    permanentRedirect(listingHref(basePath, listing, { page: listing.page }));
  }

  const leaf = chain[chain.length - 1];
  const aisles = await isAislesEnabled();
  const showBanner = Boolean(
    leaf && listing.page === 1 && !listing.q && !hasActiveFilters(listing),
  );
  const banner = showBanner && leaf ? await fetchCategoryBanner(leaf.slug) : null;
  const name = leaf ? localized(leaf.nameI18n, locale, leaf.slug) : '';
  const crumbs = [
    { label: t('home'), href: `/${locale}` },
    ...chain.map((c, i) => ({
      label: localized(c.nameI18n, locale, c.slug),
      href: `/${locale}/c/${chain
        .slice(0, i + 1)
        .map((x) => x.slug)
        .join('/')}`,
    })),
  ];

  const results = (
    <>
      <ListingChips
        locale={locale}
        basePath={basePath}
        params={listing}
        scope={{ categoryFixed: true, brandFixed: false }}
        categories={categories}
      />
      <Suspense
        key={listingHref(basePath, listing, { page: listing.page })}
        fallback={<ListingSkeleton aisles={aisles} />}
      >
        <ListingResults
          locale={locale}
          basePath={basePath}
          params={listing}
          scope={{ kind: 'category', chain }}
          categories={categories}
        />
      </Suspense>
    </>
  );
  // plan/52 RC-T34: best sellers above the grid, below the curated banner; page 1 only.
  let bestSellers: ReactNode = null;
  if (showBanner && leaf) {
    const query: RecoRailsQuery = { surface: 'category', categoryId: leaf.id };
    const early = await settleRails(fetchRecoRails(query));
    bestSellers =
      'rails' in early ? (
        <SurfaceRails query={query} locale={locale} loaded={early.rails} />
      ) : (
        <Suspense fallback={<RailSkeleton label={tReco('loading')} aisles={aisles} />}>
          <SurfaceRails query={query} locale={locale} loaded={early.pending} />
        </Suspense>
      );
  }

  if (aisles && leaf) {
    return (
      <main>
        <JsonLd data={breadcrumbListLd(crumbs)} />
        <AisleLead
          title={name}
          crumbs={crumbs}
          token={resolveAisleColor({
            colorToken: chain[0]?.colorToken,
            categoryPath: chain.map((c) => c.slug),
          })}
          slim={chain.length > 1}
          pictures={
            chain.length === 1 ? (
              // Keyed like the results: an old boundary that waits again would hold back the
              // whole filter change, with the old products still on screen.
              <Suspense
                key={listingHref(basePath, listing, { page: listing.page })}
                fallback={<div className="stack" aria-hidden="true" />}
              >
                <AisleLeadPictures categorySlug={leaf.slug} />
              </Suspense>
            ) : null
          }
        />
        {banner && (
          <div className="px-[var(--gut)] pt-6">
            <CategoryBanner banner={banner} locale={locale} />
          </div>
        )}
        {bestSellers}
        <div className="aisle-list">{results}</div>
      </main>
    );
  }

  return (
    <main>
      <JsonLd data={breadcrumbListLd(crumbs)} />
      <Container className="flex flex-col gap-4 py-6">
        <Breadcrumbs items={crumbs} />
        <h1 className="text-h1 text-foreground">{name}</h1>
        {banner && <CategoryBanner banner={banner} locale={locale} />}
        {bestSellers}
        {results}
      </Container>
    </main>
  );
}

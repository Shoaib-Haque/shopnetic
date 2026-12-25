import type { Metadata } from 'next';
import { Suspense } from 'react';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { Container } from '@/components/layout/container';
import { fetchCategories } from '@/features/catalog/api';
import { ListingResults } from '@/features/catalog/listing/listing-results';
import { ListingChips } from '@/features/catalog/listing/listing-chips';
import { ListingSkeleton } from '@/features/catalog/listing/listing-skeleton';
import {
  listingHref,
  parseListingParams,
  type RawSearchParams,
} from '@/features/catalog/listing/params';
import { localized } from '@/lib/localized';
import { isAislesEnabled } from '@/features/redesign/switch';
import { AisleListingView } from '@/features/redesign/components/aisle-listing-view';

interface Props {
  params: Promise<{ locale: string }>;
  searchParams: Promise<RawSearchParams>;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale } = await params;
  const { q } = parseListingParams(await searchParams);
  const t = await getTranslations({ locale, namespace: 'catalog.listing' });
  return {
    title: q ? t('searchMetaTitle', { q }) : t('allMetaTitle'),
    description: t('searchMetaDescription'),
    // Search results are thin/duplicate content (plan/10 section 1).
    robots: { index: false, follow: true },
    alternates: { canonical: `/${locale}/search` },
  };
}

export default async function SearchPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('catalog');
  const listing = parseListingParams(await searchParams);
  const categories = await fetchCategories();

  const scoped = listing.categoryPath
    ? categories.find((c) => c.slug === listing.categoryPath)
    : undefined;
  const heading = listing.q
    ? t('search.resultsTitle', { q: listing.q })
    : scoped
      ? localized(scoped.nameI18n, locale, scoped.slug)
      : t('listing.allProducts');

  const basePath = `/${locale}/search`;
  const raw = await searchParams;
  const aisles = await isAislesEnabled();

  if (aisles) {
    const minRatingRaw = Number(Array.isArray(raw.minRating) ? raw.minRating[0] : raw.minRating);
    return (
      <AisleListingView
        locale={locale}
        title={heading}
        subtitle={
          listing.q
            ? `Search results for "${listing.q}"`
            : 'Browse every department across independent sellers.'
        }
        basePath={basePath}
        params={listing}
        minRating={Number.isFinite(minRatingRaw) ? minRatingRaw : undefined}
      />
    );
  }

  return (
    <main>
      <Container className="flex flex-col gap-4 py-6">
        <h1 className="text-h1 text-foreground">{heading}</h1>
        <ListingChips
          locale={locale}
          basePath={basePath}
          params={listing}
          scope={{ categoryFixed: false, brandFixed: false }}
          categories={categories}
        />
        {/* Keyed by the full URL: any filter/sort/page change remounts the boundary → skeleton (E4). */}
        <Suspense
          key={listingHref(basePath, listing, { page: listing.page })}
          fallback={<ListingSkeleton />}
        >
          <ListingResults
            locale={locale}
            basePath={basePath}
            params={listing}
            scope={{ kind: 'search' }}
            categories={categories}
          />
        </Suspense>
      </Container>
    </main>
  );
}

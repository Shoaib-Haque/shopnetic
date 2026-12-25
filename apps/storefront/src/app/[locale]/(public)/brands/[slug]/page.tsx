import type { Metadata } from 'next';
import { Suspense } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { Monogram } from '@shopnetic/ui';
import { Container } from '@/components/layout/container';
import { fetchBrandBySlug, fetchCategories } from '@/features/catalog/api';
import { Breadcrumbs } from '@/features/catalog/components/breadcrumbs';
import { ListingResults } from '@/features/catalog/listing/listing-results';
import { ListingChips } from '@/features/catalog/listing/listing-chips';
import { ListingSkeleton } from '@/features/catalog/listing/listing-skeleton';
import {
  hasActiveFilters,
  listingHref,
  parseListingParams,
  type RawSearchParams,
} from '@/features/catalog/listing/params';
import { JsonLd, breadcrumbListLd, absoluteUrl } from '@/lib/json-ld';
import { localized } from '@/lib/localized';
import { isAislesEnabled } from '@/features/redesign/switch';
import { AisleListingView } from '@/features/redesign/components/aisle-listing-view';
import { resolveAisleColor } from '@/features/redesign/aisle-palette';

export const revalidate = 300;

interface Props {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<RawSearchParams>;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  setRequestLocale(locale);

  let detail: Awaited<ReturnType<typeof fetchBrandBySlug>> = null;
  try {
    detail = await fetchBrandBySlug(slug);
  } catch {
    const t = await getTranslations({ locale, namespace: 'catalog.brands' });
    return {
      title: `${t('brandFallbackTitle')} — Shopnetic`,
      robots: { index: false, follow: false },
    };
  }

  if (!detail || detail.kind === 'redirect') {
    const t = await getTranslations({ locale, namespace: 'catalog.brands' });
    return {
      title: `${t('brandFallbackTitle')} — Shopnetic`,
      robots: { index: false, follow: false },
    };
  }

  const brand = detail.brand;
  const displayName = localized(brand.displayNameI18n, locale, brand.name);
  const t = await getTranslations({ locale, namespace: 'catalog.brands' });
  const listing = parseListingParams(await searchParams);

  const canonicalPath = `/${locale}/brands/${brand.slug}`;
  const indexable =
    brand.productCount > 0 && !hasActiveFilters(listing) && listing.page === 1 && !listing.q;

  return {
    title: t('brandMetaTitle', { name: displayName }),
    description: t('brandMetaDescription', { name: displayName }),
    robots: { index: indexable, follow: true },
    alternates: {
      canonical: listing.page > 1 ? `${canonicalPath}?page=${listing.page}` : canonicalPath,
    },
    openGraph: {
      title: t('brandMetaTitle', { name: displayName }),
      description: t('brandMetaDescription', { name: displayName }),
      type: 'website',
      ...(brand.logoUrl ? { images: [{ url: brand.logoUrl }] } : {}),
    },
  };
}

export default async function BrandDetailPage({ params, searchParams }: Props) {
  const { locale, slug } = await params;
  setRequestLocale(locale);

  const detail = await fetchBrandBySlug(slug);
  if (!detail) {
    notFound();
  }

  if (detail.kind === 'redirect') {
    permanentRedirect(`/${locale}/brands/${detail.canonicalSlug}`);
  }

  const brand = detail.brand;
  const displayName = localized(brand.displayNameI18n, locale, brand.name);
  const rawParams = await searchParams;
  const listingParams = parseListingParams(rawParams);

  const [t, tc, categories] = await Promise.all([
    getTranslations({ locale, namespace: 'catalog.brands' }),
    getTranslations({ locale, namespace: 'common' }),
    fetchCategories(),
  ]);

  const basePath = `/${locale}/brands/${brand.slug}`;
  const crumbs = [
    { label: tc('home'), href: `/${locale}` },
    { label: t('allBrands'), href: `/${locale}/brands` },
    { label: displayName, href: basePath },
  ];

  const brandLd = {
    '@context': 'https://schema.org',
    '@type': 'Brand',
    name: displayName,
    url: absoluteUrl(basePath),
    ...(brand.logoUrl ? { logo: brand.logoUrl, image: brand.logoUrl } : {}),
  };

  const aisles = await isAislesEnabled();
  if (aisles) {
    const minRatingRaw = Number(
      Array.isArray(rawParams.minRating) ? rawParams.minRating[0] : rawParams.minRating,
    );
    return (
      <>
        <JsonLd data={brandLd} />
        <JsonLd data={breadcrumbListLd(crumbs)} />
        <AisleListingView
          locale={locale}
          title={displayName}
          subtitle={`${brand.productCount} products from ${displayName}`}
          basePath={basePath}
          params={{ ...listingParams, brands: [brand.slug] }}
          categoryToken={resolveAisleColor({ slug: brand.slug })}
          minRating={Number.isFinite(minRatingRaw) ? minRatingRaw : undefined}
        />
      </>
    );
  }

  return (
    <main>
      <JsonLd data={brandLd} />
      <JsonLd data={breadcrumbListLd(crumbs)} />

      <Container className="flex flex-col gap-4 py-6">
        <Breadcrumbs items={crumbs} />

        {/* Brand header band (plan/40 section 5.7): logo or monogram, name, count. */}
        <header className="flex items-center gap-4 rounded-card bg-band p-4 sm:gap-6 md:p-6">
          <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-card bg-surface shadow-1">
            {brand.logoUrl ? (
              <img
                src={brand.logoUrl}
                alt={t('logoAlt', { name: displayName })}
                width={80}
                height={80}
                className="size-full object-contain p-2"
              />
            ) : (
              <Monogram name={displayName} size="lg" decorative className="size-full" />
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-h1 text-foreground">{displayName}</h1>
            <p className="text-body-sm text-muted-foreground">
              {t('productCount', { count: brand.productCount })}
            </p>
          </div>
        </header>

        <ListingChips
          locale={locale}
          basePath={basePath}
          params={listingParams}
          scope={{ categoryFixed: false, brandFixed: true }}
          categories={categories}
        />

        {/* Products Listing with Brand Scope */}
        <Suspense key={listingHref(basePath, listingParams)} fallback={<ListingSkeleton />}>
          <ListingResults
            locale={locale}
            basePath={basePath}
            params={listingParams}
            scope={{ kind: 'brand', brandSlug: brand.slug, brandName: displayName }}
            categories={categories}
          />
        </Suspense>
      </Container>
    </main>
  );
}

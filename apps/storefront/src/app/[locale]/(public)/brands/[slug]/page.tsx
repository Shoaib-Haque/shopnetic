import type { Metadata } from 'next';
import { Suspense } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { Container } from '@/components/layout/container';
import { fetchBrandBySlug, fetchCategories } from '@/features/catalog/api';
import { Breadcrumbs } from '@/features/catalog/components/breadcrumbs';
import { ListingResults } from '@/features/catalog/listing/listing-results';
import { ListingSkeleton } from '@/features/catalog/listing/listing-skeleton';
import {
  hasActiveFilters,
  listingHref,
  parseListingParams,
  type RawSearchParams,
} from '@/features/catalog/listing/params';
import { JsonLd, breadcrumbListLd, absoluteUrl } from '@/lib/json-ld';
import { localized } from '@/lib/localized';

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

  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((w: string) => w.charAt(0).toUpperCase())
    .join('');

  return (
    <main className="bg-background">
      <JsonLd data={brandLd} />
      <JsonLd data={breadcrumbListLd(crumbs)} />

      <Container className="flex flex-col gap-6 py-6">
        <Breadcrumbs items={crumbs} />

        {/* Brand Header */}
        <div className="flex flex-col gap-4 rounded-xl border bg-card p-6 shadow-sm sm:flex-row sm:items-center sm:gap-6">
          <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border bg-muted/30 p-2">
            {brand.logoUrl ? (
              <img
                src={brand.logoUrl}
                alt={t('logoAlt', { name: displayName })}
                width={64}
                height={64}
                className="max-h-16 max-w-full object-contain"
              />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-xl font-bold text-primary">
                {initials || displayName.charAt(0).toUpperCase()}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              {displayName}
            </h1>
            <p className="text-sm text-muted-foreground">
              {t('productCount', { count: brand.productCount })}
            </p>
          </div>
        </div>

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

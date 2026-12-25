import type { Metadata } from 'next';
import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import type { StorefrontSellerProfile } from '@shopnetic/contracts';
import { Container } from '@/components/layout/container';
import {
  fetchCategories,
  fetchPublicCoupons,
  fetchPublicSpendTiers,
  fetchPublicDeals,
  fetchSellerBySlug,
} from '@/features/catalog/api';
import { PublicCouponBadges } from '@/features/catalog/components/public-coupon-badges';
import { Breadcrumbs } from '@/features/catalog/components/breadcrumbs';
import { ListingResults, sortsFor } from '@/features/catalog/listing/listing-results';
import { ListingChips } from '@/features/catalog/listing/listing-chips';
import { ListingSkeleton } from '@/features/catalog/listing/listing-skeleton';
import {
  hasActiveFilters,
  listingHref,
  parseListingParams,
  type ListingParams,
  type RawSearchParams,
} from '@/features/catalog/listing/params';
import { ShopFallbackGrid } from '@/features/shop/components/shop-fallback-grid';
import { ShopHeader } from '@/features/shop/components/shop-header';
import { ShopPolicies } from '@/features/shop/components/shop-policies';
import { storeLd } from '@/features/shop/shop-ld';
import { JsonLd, breadcrumbListLd } from '@/lib/json-ld';
import { isAislesEnabled } from '@/features/redesign/switch';

interface Props {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<RawSearchParams>;
}

const META_DESCRIPTION_MAX = 155;
const SHOP_SCOPE = (sellerSlug: string) => ({ kind: 'shop' as const, sellerSlug });

/** Listing state for a shop: price filters/sorts are not offered there (see `sortsFor`). */
function shopListing(raw: RawSearchParams, sellerSlug: string): ListingParams {
  const listing = parseListingParams(raw);
  const allowed = sortsFor(SHOP_SCOPE(sellerSlug)).some(([value]) => value === listing.sortBy);
  const { minPrice: _min, maxPrice: _max, ...rest } = listing;
  return { ...rest, sortBy: allowed ? listing.sortBy : 'relevance' };
}

/** The DB-backed page used for the header and as the grid when search is down. */
function loadShop(slug: string, listing: ListingParams): Promise<StorefrontSellerProfile | null> {
  return fetchSellerBySlug(slug, { page: listing.page, sort: 'newest' });
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  const listing = shopListing(await searchParams, slug);
  // A failure throws (error boundary, 500) — never a "not found" for a live shop.
  const shop = await loadShop(slug, listing);
  if (!shop) {
    const tc = await getTranslations({ locale, namespace: 'common' });
    return { title: tc('notFoundTitle'), robots: { index: false } };
  }

  const t = await getTranslations({ locale, namespace: 'catalog.seller' });
  const path = `/${locale}/shop/${slug}`;
  const text = shop.description?.replace(/\s+/g, ' ').trim() ?? '';
  const description = text
    ? text.length > META_DESCRIPTION_MAX
      ? `${text.slice(0, META_DESCRIPTION_MAX - 1)}…`
      : text
    : t('metaDescriptionFallback', { name: shop.storeName });
  // Same rules as category pages (plan/10 section 1, 8): the clean store URL is
  // indexable; in-store search and filters are noindex,follow; page N self-canonical.
  const indexable = !hasActiveFilters(listing) && !listing.q && listing.page === 1;

  return {
    title: t('metaTitle', { name: shop.storeName }),
    description,
    robots: { index: indexable, follow: true },
    alternates: { canonical: listing.page > 1 ? `${path}?page=${listing.page}` : path },
    openGraph: {
      title: t('metaTitle', { name: shop.storeName }),
      description,
      type: 'website',
      ...(shop.logoUrl ? { images: [{ url: shop.logoUrl }] } : {}),
    },
  };
}

export default async function ShopPage({ params, searchParams }: Props) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const tc = await getTranslations('common');
  const listing = shopListing(await searchParams, slug);

  const [shop, categories, aisles] = await Promise.all([
    loadShop(slug, listing),
    fetchCategories(),
    isAislesEnabled(),
  ]);
  if (!shop) notFound();
  const [publicCoupons, publicSpendTiers, publicDeals] = await Promise.all([
    fetchPublicCoupons(shop.id),
    fetchPublicSpendTiers(shop.id),
    fetchPublicDeals({ sellerId: shop.id }),
  ]);

  const basePath = `/${locale}/shop/${slug}`;
  const crumbs = [
    { label: tc('home'), href: `/${locale}` },
    { label: shop.storeName, href: basePath },
  ];

  return (
    <main>
      <JsonLd data={storeLd(shop, basePath)} />
      <JsonLd data={breadcrumbListLd(crumbs)} />
      <Container className="flex flex-col gap-4 py-6">
        {aisles ? (
          <div className="a-tech -mx-3 bg-[var(--a)] px-[var(--gut)] py-8 text-[var(--on)] sm:mx-0 sm:rounded-2xl">
            <p className="text-xs font-bold uppercase tracking-[0.06em] opacity-80">
              Independent seller
            </p>
            <p className="aisle-heading mt-1 text-[clamp(2rem,4.5vw,3.6rem)]">{shop.storeName}</p>
            {shop.description ? (
              <p className="mt-2 max-w-[56ch] text-sm opacity-90">{shop.description}</p>
            ) : null}
          </div>
        ) : null}
        <Breadcrumbs items={crumbs} />
        <ShopHeader shop={shop} locale={locale} basePath={basePath} q={listing.q} />
        <PublicCouponBadges
          coupons={publicCoupons}
          spendTiers={publicSpendTiers}
          deals={publicDeals}
          locale={locale}
        />
        <ListingChips
          locale={locale}
          basePath={basePath}
          params={listing}
          scope={{ categoryFixed: false, brandFixed: false }}
          categories={categories}
        />
        {/* Keyed by URL: every filter/sort/page/query change shows the skeleton (E4). */}
        <Suspense
          key={listingHref(basePath, listing, { page: listing.page })}
          fallback={<ListingSkeleton aisles={aisles} />}
        >
          <ListingResults
            locale={locale}
            basePath={basePath}
            params={listing}
            scope={SHOP_SCOPE(slug)}
            categories={categories}
            fallback={
              <ShopFallbackGrid
                shop={shop}
                locale={locale}
                hrefFor={(page) => (page > 1 ? `${basePath}?page=${page}` : basePath)}
              />
            }
          />
        </Suspense>
        {shop.policy ? <ShopPolicies policy={shop.policy} locale={locale} /> : null}
      </Container>
    </main>
  );
}

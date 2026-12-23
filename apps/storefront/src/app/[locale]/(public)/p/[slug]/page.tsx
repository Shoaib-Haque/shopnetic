import type { Metadata } from 'next';
import { Suspense } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { Info } from 'lucide-react';
import {
  isDocEmpty,
  type StorefrontProductDetail,
  type StorefrontVariant,
} from '@shopnetic/contracts';
import { RatingStars, SectionHeader, Surface } from '@shopnetic/ui';
import { Container } from '@/components/layout/container';
import {
  fetchCategories,
  fetchProductBySlug,
  fetchPublicCoupons,
  fetchPublicSpendTiers,
  fetchPublicDeals,
  fetchPublicVolumePrice,
} from '@/features/catalog/api';
import { PublicCouponBadges } from '@/features/catalog/components/public-coupon-badges';
import {
  activeCampaign,
  buyBoxOffer,
  effectivePriceMinor,
} from '@/features/catalog/pdp/variant-model';
import { VolumePriceTable } from '@/features/catalog/pdp/volume-price-table';
import { serverEnv } from '@/config/server-env';
import type { ProductLdReview } from '@/features/catalog/pdp/product-ld';
import { Breadcrumbs } from '@/features/catalog/components/breadcrumbs';
import { PdpBuyBox } from '@/features/catalog/pdp/pdp-buy-box';
import { PdpGallery } from '@/features/catalog/pdp/pdp-gallery';
import { PdpSelectionProvider } from '@/features/catalog/pdp/pdp-selection';
import { PdpVariantPicker } from '@/features/catalog/pdp/pdp-variant-picker';
import { PdpViewTracker } from '@/features/reco/components/pdp-view-tracker';
import { PdpSuggestions } from '@/features/reco/components/pdp-suggestions';
import { RailSkeleton } from '@/features/reco/components/rail-skeleton';
import { RichText, docToSummary } from '@/features/catalog/pdp/rich-text';
import { PdpReviewsSection } from '@/features/reviews/pdp-reviews-section';
import { PdpQaSection } from '@/features/reviews/pdp-qa-section';
import { ReportProductButton } from '@/features/reviews/report-item-modal';
import { CatalogRealtimeSync } from '@/features/catalog/pdp/catalog-realtime-sync';
import { productLd } from '@/features/catalog/pdp/product-ld';
import { resolveGallery, resolveVariantParam } from '@/features/catalog/pdp/variant-model';
import { JsonLd, breadcrumbListLd } from '@/lib/json-ld';
import { localized } from '@/lib/localized';

interface Props {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{ v?: string | string[] }>;
}

/** plan/10 section 3. */
const META_DESCRIPTION_MAX = 155;

function descriptionDoc(product: StorefrontProductDetail, locale: string) {
  const all = product.descriptionI18n;
  if (!all) return null;
  const doc = all[locale] ?? Object.values(all)[0];
  return doc && !isDocEmpty(doc) ? doc : null;
}

function plainDescription(product: StorefrontProductDetail, locale: string): string {
  const doc = descriptionDoc(product, locale);
  const text = doc ? docToSummary(doc) : '';
  return text.length > META_DESCRIPTION_MAX ? `${text.slice(0, META_DESCRIPTION_MAX - 1)}…` : text;
}

function firstImageUrl(product: StorefrontProductDetail, variant: StorefrontVariant | undefined) {
  return resolveGallery(product.media, variant).find((m) => m.kind === 'image')?.url;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  const t = await getTranslations({ locale, namespace: 'catalog.pdp' });
  // A fetch failure throws here too → error boundary, never a "not found" title.
  const product = await fetchProductBySlug(slug);
  if (!product) {
    const tc = await getTranslations({ locale, namespace: 'common' });
    return { title: tc('notFoundTitle'), robots: { index: false } };
  }

  const title = localized(product.titleI18n, locale, slug);
  const description = plainDescription(product, locale) || t('metaDescriptionFallback', { title });
  const { variant } = resolveVariantParam(product, (await searchParams).v);
  const image = firstImageUrl(product, variant);
  // plan/10 section 3: `{Product} — {Brand} | Shopnetic`.
  const metaTitle = product.brandName
    ? t('metaTitle', { title, brand: product.brandName })
    : t('metaTitleNoBrand', { title });

  return {
    title: metaTitle,
    description,
    // One canonical PDP per product; `?v=` deep links point back to it (plan/26 section 4.7).
    alternates: { canonical: `/${locale}/p/${slug}` },
    openGraph: {
      title: metaTitle,
      description,
      type: 'website',
      ...(image ? { images: [{ url: image }] } : {}),
    },
  };
}

export default async function ProductDetailPage({ params, searchParams }: Props) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const [t, tc, tReco] = await Promise.all([
    getTranslations('catalog.pdp'),
    getTranslations('common'),
    getTranslations('common.reco.rails'),
  ]);

  const [product, categories] = await Promise.all([fetchProductBySlug(slug), fetchCategories()]);
  if (!product) notFound();

  const title = localized(product.titleI18n, locale, slug);
  // `?v=` is resolved on the server so the first paint (and JSON-LD) is that variant (plan/28 section 2).
  const { variant, staleParam } = resolveVariantParam(product, (await searchParams).v);
  const doc = descriptionDoc(product, locale);
  const buyBox = variant ? buyBoxOffer(variant) : undefined;
  const [publicCoupons, publicSpendTiers, publicDeals, volumePrice] = await Promise.all([
    fetchPublicCoupons(buyBox?.sellerId),
    fetchPublicSpendTiers(buyBox?.sellerId),
    // Deals of the buy-box seller whose buy list holds this product (BG13).
    buyBox ? fetchPublicDeals({ sellerId: buyBox.sellerId, productId: product.id }) : [],
    // C5: the buy-box seller's volume price on this product (VP9).
    buyBox ? fetchPublicVolumePrice(buyBox.sellerId, product.id) : null,
  ]);
  // A campaign price counts as a sale price (plan/49 CM-D5).
  const isSalePrice =
    buyBox !== undefined && (buyBox.salePriceMinor != null || activeCampaign(buyBox) !== undefined);

  const chain = product.categoryPath.map((seg, i) => {
    const cat = categories.find((c) => c.slug === seg);
    return {
      label: localized(cat?.nameI18n, locale, seg),
      href: `/${locale}/c/${product.categoryPath.slice(0, i + 1).join('/')}`,
    };
  });
  const crumbs = [
    { label: tc('home'), href: `/${locale}` },
    ...chain,
    { label: title, href: `/${locale}/p/${slug}` },
  ];
  const leaf = chain[chain.length - 1];

  let ldReviews: ProductLdReview[] = [];
  if (product.ratingCount > 0) {
    try {
      const res = await fetch(
        `${serverEnv.API_BASE_URL}/reviews/v1/products/${encodeURIComponent(product.id)}?sort=helpful&limit=5`,
        { next: { revalidate: 60 } },
      );
      if (res.ok) {
        const body = (await res.json()) as { data?: { items?: ProductLdReview[] } };
        if (Array.isArray(body.data?.items)) ldReviews = body.data.items;
      }
    } catch {
      // Non-fatal for PDP SSR; client section still loads reviews interactively.
    }
  }

  return (
    // Below md the sticky buy bar can cover the end of the page: reserve its height.
    <main className="pb-24 md:pb-0">
      <JsonLd
        data={productLd({
          product,
          variant,
          locale,
          title,
          description: plainDescription(product, locale),
          reviews: ldReviews,
        })}
      />
      <JsonLd data={breadcrumbListLd(crumbs)} />
      <PdpViewTracker productId={product.id} />
      <CatalogRealtimeSync
        productId={product.id}
        slug={product.slug}
        realtimeUrl={serverEnv.REALTIME_URL}
      />
      <Container className="flex flex-col gap-6 py-6">
        <Breadcrumbs items={crumbs} />

        {staleParam && (
          <p
            role="status"
            className="flex items-center gap-2 rounded-card bg-surface px-4 py-3 text-body-sm shadow-1"
          >
            <Info className="size-4 shrink-0 text-primary" aria-hidden="true" />
            {t('staleVariant')}
          </p>
        )}

        <PdpSelectionProvider
          product={product}
          locale={locale}
          initialVariantId={variant?.id ?? null}
        >
          {/* 390: gallery → title → buy box. lg+: gallery 7/12 (sticky) | info 5/12 (plan/40 section 5.4). */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:gap-10">
            <div className="lg:col-span-7">
              <div className="lg:sticky lg:top-4">
                <PdpGallery title={title} />
              </div>
            </div>

            <div className="flex flex-col gap-5 lg:col-span-5">
              <div className="flex flex-col gap-2">
                {product.brandName && product.brandSlug && (
                  <Link
                    href={`/${locale}/brands/${encodeURIComponent(product.brandSlug)}`}
                    className="w-fit text-body-sm font-medium text-primary hover:underline"
                  >
                    {t('brandStore', { brand: product.brandName })}
                  </Link>
                )}
                <h1 className="text-h1 text-foreground">{title}</h1>
                {product.ratingCount > 0 && (
                  <RatingStars
                    value={product.ratingAvg}
                    count={product.ratingCount}
                    label={title}
                  />
                )}
              </div>
              <PdpVariantPicker />
              <PublicCouponBadges
                coupons={publicCoupons}
                spendTiers={publicSpendTiers}
                deals={publicDeals}
                locale={locale}
                isSalePrice={isSalePrice}
                isDigital={product.kind === 'digital_file' || product.kind === 'digital_key'}
              />
              <VolumePriceTable rule={volumePrice} />
              <PdpBuyBox />
              <ReportProductButton productId={product.id} />
            </div>
          </div>
        </PdpSelectionProvider>

        {doc && (
          <section className="pt-4">
            <SectionHeader title={t('description')} />
            <Surface padding="md">
              <RichText
                doc={doc}
                className="flex max-w-prose flex-col gap-3 text-body [&_li]:mt-1"
              />
            </Surface>
          </section>
        )}

        {(product.brandName || leaf) && (
          <section className="pt-4">
            <SectionHeader title={t('details')} />
            <Surface padding="md">
              <dl className="grid max-w-xl grid-cols-[10rem_1fr] gap-y-3 text-body-sm">
                {product.brandName && (
                  <>
                    <dt className="text-muted-foreground">{t('brand')}</dt>
                    <dd>{product.brandName}</dd>
                  </>
                )}
                {leaf && (
                  <>
                    <dt className="text-muted-foreground">{t('category')}</dt>
                    <dd>
                      <Link href={leaf.href} className="text-primary hover:underline">
                        {leaf.label}
                      </Link>
                    </dd>
                  </>
                )}
              </dl>
            </Surface>
          </section>
        )}

        <PdpReviewsSection productId={product.id} locale={locale} />

        <PdpQaSection productId={product.id} locale={locale} />

        {/* plan/52 RC-T31, RC-T32: suggestions stream after the product and fail to nothing.
            "Best sellers in <category>" replaces the old "More in <category>" rail. */}
        <Suspense fallback={<RailSkeleton label={tReco('loading')} />}>
          <PdpSuggestions
            productId={product.id}
            locale={locale}
            buyBox={
              buyBox && buyBox.inStock
                ? {
                    offerId: buyBox.id,
                    priceMinor: effectivePriceMinor(buyBox),
                    currency: buyBox.currency,
                  }
                : undefined
            }
          />
        </Suspense>
      </Container>
    </main>
  );
}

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
import { RatingStars } from '@shopnetic/ui';
import { Container } from '@/components/layout/container';
import { fetchCategories, fetchProductBySlug } from '@/features/catalog/api';
import { Breadcrumbs } from '@/features/catalog/components/breadcrumbs';
import { PdpBuyBox } from '@/features/catalog/pdp/pdp-buy-box';
import { PdpGallery } from '@/features/catalog/pdp/pdp-gallery';
import { PdpSelectionProvider } from '@/features/catalog/pdp/pdp-selection';
import { PdpVariantPicker } from '@/features/catalog/pdp/pdp-variant-picker';
import { RelatedRail } from '@/features/catalog/pdp/related-rail';
import { RichText, docToSummary } from '@/features/catalog/pdp/rich-text';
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
  const [t, tc] = await Promise.all([getTranslations('catalog.pdp'), getTranslations('common')]);

  const [product, categories] = await Promise.all([fetchProductBySlug(slug), fetchCategories()]);
  if (!product) notFound();

  const title = localized(product.titleI18n, locale, slug);
  // `?v=` is resolved on the server so the first paint (and JSON-LD) is that variant (plan/28 section 2).
  const { variant, staleParam } = resolveVariantParam(product, (await searchParams).v);
  const doc = descriptionDoc(product, locale);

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
  const leafSlug = product.categoryPath[product.categoryPath.length - 1];

  return (
    <main className="bg-background">
      <JsonLd
        data={productLd({
          product,
          variant,
          locale,
          title,
          description: plainDescription(product, locale),
        })}
      />
      <JsonLd data={breadcrumbListLd(crumbs)} />
      <Container className="flex flex-col gap-5 py-5">
        <Breadcrumbs items={crumbs} />

        {staleParam && (
          <p
            role="status"
            className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
          >
            <Info className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            {t('staleVariant')}
          </p>
        )}

        <PdpSelectionProvider
          product={product}
          locale={locale}
          initialVariantId={variant?.id ?? null}
        >
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-12 lg:gap-8">
            <div className="lg:col-span-5">
              <div className="md:sticky md:top-4">
                <PdpGallery title={title} />
              </div>
            </div>

            <div className="flex flex-col gap-4 lg:col-span-4">
              <div className="flex flex-col gap-1.5">
                {product.brandName && product.brandSlug && (
                  <Link
                    href={`/${locale}/search?brand=${encodeURIComponent(product.brandSlug)}`}
                    className="w-fit text-sm text-primary hover:underline"
                  >
                    {t('brandStore', { brand: product.brandName })}
                  </Link>
                )}
                <h1 className="text-xl font-semibold leading-snug tracking-tight sm:text-2xl">
                  {title}
                </h1>
                {product.ratingCount > 0 && (
                  <RatingStars
                    value={product.ratingAvg}
                    count={product.ratingCount}
                    label={title}
                  />
                )}
              </div>
              <hr />
              <PdpVariantPicker />
              {doc && (
                <section aria-labelledby="pdp-about" className="flex flex-col gap-2 border-t pt-4">
                  <h2 id="pdp-about" className="text-base font-bold">
                    {t('description')}
                  </h2>
                  <RichText
                    doc={doc}
                    className="flex flex-col gap-2 text-sm leading-relaxed [&_li]:mt-1"
                  />
                </section>
              )}
            </div>

            <div className="md:col-span-2 lg:col-span-3">
              <div className="lg:sticky lg:top-4">
                <PdpBuyBox />
              </div>
            </div>
          </div>
        </PdpSelectionProvider>

        {(product.brandName || leaf) && (
          <section aria-labelledby="pdp-details" className="flex flex-col gap-2 border-t pt-5">
            <h2 id="pdp-details" className="text-lg font-bold">
              {t('details')}
            </h2>
            <dl className="grid max-w-xl grid-cols-[10rem_1fr] gap-y-2 text-sm">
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
          </section>
        )}

        {leaf && leafSlug && (
          // Low-priority section: streams after the product, fails to nothing (plan/28 section 2, group 4).
          <Suspense fallback={null}>
            <RelatedRail
              locale={locale}
              productId={product.id}
              categorySlug={leafSlug}
              title={t('moreInCategory', { category: leaf.label })}
              viewAllHref={leaf.href}
            />
          </Suspense>
        )}
      </Container>
    </main>
  );
}

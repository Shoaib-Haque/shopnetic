import type { Metadata } from 'next';
import { Container } from '@/components/layout/container';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { fetchProductBySlug, fetchCategories } from '@/features/catalog/api';
import { PdpMediaGallery } from '@/features/catalog/components/pdp-media-gallery';
import { PdpVariantSelector } from '@/features/catalog/components/pdp-variant-selector';

export const revalidate = 60;

interface Props {
  params: Promise<{ locale: string; slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  const product = await fetchProductBySlug(slug);

  if (!product) {
    return {
      title: 'Product Not Found — Shopnetic',
    };
  }

  const title = product.titleI18n[locale] || Object.values(product.titleI18n)[0] || slug;
  const description =
    product.descriptionI18n?.[locale] ||
    (product.descriptionI18n ? Object.values(product.descriptionI18n)[0] : '') ||
    `Shop ${title} on Shopnetic marketplace.`;

  const primaryImage = product.media.find((m) => m.kind === 'image')?.url;

  return {
    title: `${title} — Shopnetic`,
    description,
    openGraph: {
      title: `${title} — Shopnetic`,
      description,
      images: primaryImage ? [{ url: primaryImage }] : [],
    },
    alternates: {
      canonical: `/${locale}/p/${slug}`,
    },
  };
}

export default async function ProductDetailPage({ params }: Props) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('catalog.pdp');

  const [product, categories] = await Promise.all([fetchProductBySlug(slug), fetchCategories()]);

  if (!product) {
    notFound();
  }

  const title = product.titleI18n[locale] || Object.values(product.titleI18n)[0] || slug;
  const description =
    product.descriptionI18n?.[locale] ||
    (product.descriptionI18n ? Object.values(product.descriptionI18n)[0] : null);

  // Breadcrumbs path
  const breadcrumbs = [
    { label: 'Home', href: `/${locale}` },
    ...product.categoryPath.map((seg, idx) => {
      const segCat = categories.find((c) => c.slug === seg);
      const name = segCat
        ? segCat.nameI18n[locale] || Object.values(segCat.nameI18n)[0] || seg
        : seg;
      return {
        label: name,
        href: `/${locale}/c/${product.categoryPath.slice(0, idx + 1).join('/')}`,
      };
    }),
    { label: title, href: `/${locale}/p/${slug}` },
  ];

  // Schema.org JSON-LD Structured Data
  const primaryImage = product.media.find((m) => m.kind === 'image')?.url;
  const firstVariant = product.variants[0];
  const firstOffer = firstVariant?.offers[0];

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: title,
    description: description || undefined,
    image: primaryImage ? [primaryImage] : undefined,
    sku: firstVariant?.sku || undefined,
    brand: product.brandName ? { '@type': 'Brand', name: product.brandName } : undefined,
    category: product.categoryName[locale] || product.categorySlug,
    offers: firstOffer
      ? {
          '@type': 'Offer',
          price: (firstOffer.salePriceMinor ?? firstOffer.priceMinor) / 100,
          priceCurrency: firstOffer.currency,
          availability: firstOffer.inStock
            ? 'https://schema.org/InStock'
            : 'https://schema.org/OutOfStock',
          seller: {
            '@type': 'Organization',
            name: firstOffer.sellerName,
          },
        }
      : undefined,
  };

  return (
    <main>
      <Container className="flex flex-col gap-8 py-6 bg-background">
        {/* JSON-LD Script tag */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />

        {/* Breadcrumb Navigation */}
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-xs text-muted-foreground overflow-x-auto py-1"
        >
          {breadcrumbs.map((bc, idx) => (
            <div key={bc.href + idx} className="flex items-center gap-1.5 whitespace-nowrap">
              {idx > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/50" />}
              {idx === breadcrumbs.length - 1 ? (
                <span className="font-semibold text-foreground truncate max-w-[200px] sm:max-w-xs">
                  {bc.label}
                </span>
              ) : (
                <Link href={bc.href} className="hover:text-foreground transition-colors">
                  {bc.label}
                </Link>
              )}
            </div>
          ))}
        </nav>

        {/* Main 2-Column PDP Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* Left Column: Media Gallery */}
          <div className="lg:col-span-7">
            <PdpMediaGallery media={product.media} title={title} />
          </div>

          {/* Right Column: Title, Metadata, Variant Picker, Buy Box */}
          <div className="lg:col-span-5 space-y-4">
            <div>
              {product.brandName && (
                <Link
                  href={
                    product.brandSlug
                      ? `/${locale}/search?brand=${encodeURIComponent(product.brandSlug)}`
                      : `/${locale}/search`
                  }
                  className="text-xs font-bold uppercase tracking-wider text-primary hover:underline mb-1 inline-block"
                >
                  {product.brandName}
                </Link>
              )}
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
                {title}
              </h1>
            </div>

            {/* Interactive Variant Picker and Buy Box Island */}
            <PdpVariantSelector product={product} locale={locale} />
          </div>
        </div>

        {/* Product Description Section */}
        {description && (
          <section className="pt-8 border-t border-border/80 space-y-4 max-w-4xl">
            <h2 className="text-xl font-bold tracking-tight text-foreground">{t('description')}</h2>
            <div
              className="prose prose-sm dark:prose-invert text-muted-foreground leading-relaxed"
              dangerouslySetInnerHTML={{ __html: description }}
            />
          </section>
        )}
      </Container>
    </main>
  );
}

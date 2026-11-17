import type { Metadata } from 'next';
import { Container } from '@/components/layout/container';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { Store, ShieldCheck, MapPin, PackageOpen } from 'lucide-react';
import { fetchSellerBySlug } from '@/features/catalog/api';
import { formatMoney } from '@shopnetic/contracts';
import { ResponsiveImage, DUMMY_MEDIA_PLACEHOLDER, StatusBadge } from '@shopnetic/ui';

export const revalidate = 300;

interface Props {
  params: Promise<{ locale: string; slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  const seller = await fetchSellerBySlug(slug);

  if (!seller) {
    return {
      title: 'Store Not Found — Shopnetic',
    };
  }

  return {
    title: `${seller.storeName} — Merchant Store on Shopnetic`,
    description: seller.description || `Browse products from ${seller.storeName} on Shopnetic.`,
    alternates: {
      canonical: `/${locale}/shop/${slug}`,
    },
  };
}

export default async function SellerStorefrontPage({ params }: Props) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('catalog.seller');

  const seller = await fetchSellerBySlug(slug);
  if (!seller) {
    notFound();
  }

  const offers = seller.offers;

  return (
    <main>
      <Container className="flex flex-col gap-8 py-6 bg-background">
        {/* Seller Header Banner / Card */}
        <div className="relative overflow-hidden rounded-2xl border bg-card p-6 sm:p-8 shadow-sm">
          {seller.bannerUrl && (
            <div className="absolute inset-0 h-32 w-full overflow-hidden opacity-30">
              <img
                src={seller.bannerUrl}
                alt="Store banner"
                className="h-full w-full object-cover"
              />
            </div>
          )}

          <div className="relative flex flex-col sm:flex-row items-start sm:items-center gap-5">
            {/* Logo / Avatar */}
            <div className="h-20 w-20 shrink-0 overflow-hidden rounded-2xl border-2 border-background bg-muted flex items-center justify-center shadow">
              {seller.logoUrl ? (
                <img
                  src={seller.logoUrl}
                  alt={seller.storeName}
                  className="h-full w-full object-cover"
                />
              ) : (
                <Store className="h-10 w-10 text-muted-foreground/60" />
              )}
            </div>

            <div className="space-y-1.5 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
                  {seller.storeName}
                </h1>
                {seller.isVerified && (
                  <StatusBadge tone="success" className="gap-1 text-xs">
                    <ShieldCheck className="h-3.5 w-3.5 inline" />
                    <span>{t('verified')}</span>
                  </StatusBadge>
                )}
              </div>

              {seller.description && (
                <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl leading-relaxed">
                  {seller.description}
                </p>
              )}

              <div className="flex items-center gap-4 text-xs text-muted-foreground pt-1">
                <div className="flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" />
                  <span>Country: {seller.country}</span>
                </div>
                <span>·</span>
                <span>{t('listingsCount', { count: offers.length })}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Seller Listings Grid */}
        <section className="space-y-4">
          <h2 className="text-xl font-bold tracking-tight text-foreground">{t('listings')}</h2>

          {offers.length > 0 ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
              {offers.map((offer) => {
                const title =
                  offer.productTitleI18n[locale] ||
                  Object.values(offer.productTitleI18n)[0] ||
                  offer.productSlug;
                const priceDisplay = formatMoney(
                  offer.salePriceMinor ?? offer.priceMinor,
                  offer.currency,
                );

                return (
                  <Link
                    key={offer.id}
                    href={`/${locale}/p/${offer.productSlug}`}
                    className="group flex flex-col rounded-xl border bg-card p-3 shadow-sm transition-all hover:shadow-md hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-muted/40 mb-3 flex items-center justify-center">
                      {offer.primaryImageUrl ? (
                        <ResponsiveImage
                          src={offer.primaryImageUrl}
                          alt={title}
                          className="h-full w-full object-contain p-2 transition-transform duration-300 group-hover:scale-105"
                        />
                      ) : (
                        <img
                          src={DUMMY_MEDIA_PLACEHOLDER}
                          alt={title}
                          className="h-full w-full object-contain opacity-60 p-4"
                        />
                      )}
                    </div>

                    <div className="flex flex-1 flex-col justify-between">
                      <h3 className="text-sm font-medium line-clamp-2 group-hover:text-primary transition-colors">
                        {title}
                      </h3>

                      <div className="mt-3 pt-2 border-t border-border/50 flex items-baseline justify-between gap-2">
                        <span className="text-base font-bold text-foreground">{priceDisplay}</span>
                        {offer.salePriceMinor != null && (
                          <span className="text-xs text-muted-foreground line-through">
                            {formatMoney(offer.priceMinor, offer.currency)}
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed py-16 text-center space-y-3 bg-muted/10">
              <PackageOpen className="mx-auto h-12 w-12 text-muted-foreground/50" />
              <h3 className="text-base font-semibold text-foreground">{t('noListings')}</h3>
            </div>
          )}
        </section>
      </Container>
    </main>
  );
}

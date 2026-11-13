import type { Metadata } from 'next';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { hasLocale } from 'next-intl';
import Link from 'next/link';
import { ShoppingBag, Sparkles } from 'lucide-react';
import { routing } from '@/i18n/routing';
import { fetchMerchandisingRails } from '@/features/catalog/api';
import { ProductRail } from '@/features/catalog/components/product-rail';

export const revalidate = 300;

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const safeLocale = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({ locale: safeLocale, namespace: 'common' });
  return {
    title: `${t('appName')} — Multi-Vendor Marketplace`,
    description: t('tagline'),
    alternates: {
      canonical: `/${safeLocale}`,
    },
  };
}

export default async function HomePage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('catalog');
  const tCommon = await getTranslations('common');

  const { newArrivals, deals, trending } = await fetchMerchandisingRails();

  const hasProducts = newArrivals.length > 0 || deals.length > 0 || trending.length > 0;

  return (
    <main className="flex flex-col gap-8 pb-12">
      {/* Hero Merchandising Banner */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary/10 via-primary/5 to-muted/40 p-8 sm:p-12 border border-primary/20">
        <div className="max-w-2xl space-y-4">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Next-Generation Multi-Vendor Marketplace</span>
          </div>

          <h1 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-5xl">
            {tCommon('appName')}
          </h1>

          <p className="text-base text-muted-foreground sm:text-lg leading-relaxed">
            {tCommon('tagline')}
          </p>

          <div className="pt-2 flex flex-wrap gap-3">
            <Link
              href={`/${locale}/search`}
              className="inline-flex items-center justify-center rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 transition-colors"
            >
              Browse Products
            </Link>
            <a
              href="http://localhost:3001"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center rounded-lg border border-input bg-background/80 px-5 py-2.5 text-sm font-medium hover:bg-muted transition-colors"
            >
              Seller Central
            </a>
          </div>
        </div>
      </section>

      {/* Merchandising Rails */}
      {hasProducts ? (
        <div className="space-y-6">
          <ProductRail
            title={t('rails.trending')}
            subtitle={t('rails.trendingSub')}
            products={trending}
            locale={locale}
            viewAllHref={`/${locale}/search?sortBy=best_selling`}
          />

          <ProductRail
            title={t('rails.deals')}
            subtitle={t('rails.dealsSub')}
            products={deals}
            locale={locale}
            viewAllHref={`/${locale}/search?sortBy=price_asc&inStockOnly=true`}
          />

          <ProductRail
            title={t('rails.newArrivals')}
            subtitle={t('rails.newArrivalsSub')}
            products={newArrivals}
            locale={locale}
            viewAllHref={`/${locale}/search?sortBy=newest`}
          />
        </div>
      ) : (
        <section className="py-16 text-center border rounded-2xl bg-muted/10 p-8 space-y-3">
          <ShoppingBag className="mx-auto h-10 w-10 text-muted-foreground/60" />
          <h2 className="text-lg font-semibold">Catalog Index Refreshing</h2>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">
            Products and merchant offers are being synchronized by the search indexer pipeline.
          </p>
          <div className="pt-2">
            <Link
              href={`/${locale}/search`}
              className="inline-flex items-center text-sm font-medium text-primary hover:underline"
            >
              Explore all search results →
            </Link>
          </div>
        </section>
      )}
    </main>
  );
}

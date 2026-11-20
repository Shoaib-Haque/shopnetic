import type { Metadata } from 'next';
import Link from 'next/link';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { hasLocale } from 'next-intl';
import { ShoppingBag, Store } from 'lucide-react';
import { routing } from '@/i18n/routing';
import { serverEnv } from '@/config/server-env';
import { fetchCategories, fetchMerchandisingRails } from '@/features/catalog/api';
import { ProductRail } from '@/features/catalog/components/product-rail';
import { CategoryCards } from '@/features/home/components/category-cards';
import { Container } from '@/components/layout/container';

export const revalidate = 300;

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const safeLocale = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({ locale: safeLocale, namespace: 'common' });
  return {
    title: t('metaTitle'),
    description: t('tagline'),
    alternates: { canonical: `/${safeLocale}` },
    openGraph: { title: t('metaTitle'), description: t('tagline'), type: 'website' },
  };
}

export default async function HomePage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('catalog');
  const tCommon = await getTranslations('common');

  const [rails, categories] = await Promise.all([fetchMerchandisingRails(), fetchCategories()]);
  const { newArrivals = [], deals = [], trending = [] } = rails ?? {};
  const hasProducts = newArrivals.length > 0 || deals.length > 0 || trending.length > 0;
  // Rails fetch failed → render no rails at all (not the "empty catalog" message).
  const railsFailed = rails === null;

  return (
    <main>
      {/* Hero band — full-bleed; department cards overlap its lower edge. */}
      <section className="bg-gradient-to-b from-primary via-primary/60 to-transparent pb-28 pt-10 text-white sm:pb-36 sm:pt-14">
        <Container>
          <div className="max-w-2xl space-y-3">
            <h1 className="text-3xl font-extrabold tracking-tight sm:text-5xl text-white">
              {t('home.heroTitle')}
            </h1>
            <p className="text-base text-white/90 sm:text-lg">{tCommon('tagline')}</p>
            <div className="pt-2">
              <Link
                href={`/${locale}/search`}
                className="inline-flex h-11 items-center justify-center rounded-md bg-white px-6 text-sm font-semibold text-slate-900 shadow-sm transition-colors hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-primary dark:bg-primary dark:text-slate-950 dark:hover:bg-primary/90"
              >
                {t('home.heroCta')}
              </Link>
            </div>
          </div>
        </Container>
      </section>

      <Container className="-mt-24 flex flex-col gap-5 sm:-mt-28">
        <CategoryCards categories={categories} locale={locale} />

        {hasProducts ? (
          <>
            <ProductRail
              title={t('rails.trending')}
              subtitle={t('rails.trendingSub')}
              products={trending}
              locale={locale}
              viewAllHref={`/${locale}/search?sortBy=best_selling`}
              priority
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
          </>
        ) : railsFailed ? null : (
          <section className="flex flex-col items-center gap-3 rounded-md bg-background px-6 py-14 text-center shadow-sm">
            <ShoppingBag className="h-10 w-10 text-muted-foreground/60" aria-hidden="true" />
            <h2 className="text-lg font-semibold">{t('home.emptyTitle')}</h2>
            <p className="max-w-md text-sm text-muted-foreground">{t('home.emptyBody')}</p>
            <Link
              href={`/${locale}/search`}
              className="text-sm font-medium text-primary hover:underline"
            >
              {t('home.heroCta')}
            </Link>
          </section>
        )}

        {/* Seller acquisition band */}
        <section className="flex flex-col items-start gap-4 rounded-md bg-background p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Store className="h-6 w-6" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-tight">{t('home.sellTitle')}</h2>
              <p className="text-sm text-muted-foreground">{t('home.sellBody')}</p>
            </div>
          </div>
          <a
            href={serverEnv.SELLER_APP_URL}
            className="inline-flex h-10 shrink-0 items-center justify-center rounded-md bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            {t('home.sellCta')}
          </a>
        </section>
      </Container>
    </main>
  );
}

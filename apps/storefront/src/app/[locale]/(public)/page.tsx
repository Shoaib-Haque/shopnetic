import type { Metadata } from 'next';
import Link from 'next/link';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { hasLocale } from 'next-intl';
import { ArrowRight, PackageCheck, Store, Truck } from 'lucide-react';
import { EmptyState, Reveal, Surface, cn } from '@shopnetic/ui';
import { routing } from '@/i18n/routing';
import { serverEnv } from '@/config/server-env';
import { NAV_CATEGORY_SLUGS } from '@/config/nav';
import {
  fetchCategories,
  fetchDepartmentTiles,
  fetchMerchandisingRails,
} from '@/features/catalog/api';
import { ProductRail } from '@/features/catalog/components/product-rail';
import { DepartmentTiles, fallbackTiles } from '@/features/home/components/department-tiles';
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

const ctaPrimary =
  'inline-flex h-11 items-center justify-center rounded-control bg-primary px-6 text-body-sm font-semibold text-primary-foreground shadow-1 transition-[background-color,transform] duration-fast ease-out-soft hover:bg-primary/90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-band';

/** Home (plan/40 section 5.2): hero → department tiles → rails in bands → seller band. */
export default async function HomePage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('catalog');
  const tCommon = await getTranslations('common');

  const [rails, categories, tiles] = await Promise.all([
    fetchMerchandisingRails(),
    fetchCategories(),
    fetchDepartmentTiles(NAV_CATEGORY_SLUGS),
  ]);
  const { newArrivals = [], deals = [], trending = [] } = rails ?? {};
  const hasProducts = newArrivals.length > 0 || deals.length > 0 || trending.length > 0;
  // Rails fetch failed → render no rails at all (not the "empty catalog" message).
  const railsFailed = rails === null;

  const railBands = [
    {
      key: 'trending',
      title: t('rails.trending'),
      subtitle: t('rails.trendingSub'),
      products: trending,
      href: `/${locale}/search?sortBy=best_selling`,
    },
    {
      key: 'deals',
      title: t('rails.deals'),
      subtitle: t('rails.dealsSub'),
      products: deals,
      href: `/${locale}/search?sortBy=price_asc&inStockOnly=true`,
    },
    {
      key: 'new',
      title: t('rails.newArrivals'),
      subtitle: t('rails.newArrivalsSub'),
      products: newArrivals,
      href: `/${locale}/search?sortBy=newest`,
    },
  ].filter((r) => r.products.length > 0);

  const sellerPoints = [
    { icon: Store, label: t('home.sellPointShop') },
    { icon: PackageCheck, label: t('home.sellPointOffers') },
    { icon: Truck, label: t('home.sellPointOrders') },
  ];

  return (
    <main>
      {/* 1. Hero — the image is the LCP element: eager, high priority, no Reveal. */}
      <section className="bg-band">
        <Container className="grid items-center gap-6 py-8 sm:py-10 lg:grid-cols-2 lg:gap-12 lg:py-14">
          <div className="max-w-xl space-y-4">
            <h1 className="text-display text-foreground">{t('home.heroTitle')}</h1>
            <p className="line-clamp-2 text-body text-muted-foreground">{tCommon('tagline')}</p>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2">
              <Link href={`/${locale}/search`} className={ctaPrimary}>
                {t('home.heroCta')}
              </Link>
              <Link
                href={`/${locale}/brands`}
                className="inline-flex min-h-11 items-center gap-1.5 text-body-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t('home.heroBrands')}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
          <picture className="block overflow-hidden rounded-card shadow-2">
            <source srcSet="/home/hero.avif" type="image/avif" />
            <img
              src="/home/hero.webp"
              alt={t('home.heroImageAlt')}
              width={1440}
              height={960}
              loading="eager"
              fetchPriority="high"
              decoding="async"
              className="aspect-[3/2] h-auto w-full object-cover"
            />
          </picture>
        </Container>
      </section>

      {/* 2. Department tiles — one request; monograms if it fails. */}
      <Container className="py-6 sm:py-8">
        <DepartmentTiles tiles={tiles ?? fallbackTiles(categories)} locale={locale} />
      </Container>

      {/* 3. Rails, each in its own band (canvas / band alternating), revealed on scroll. */}
      {hasProducts
        ? railBands.map((rail, i) => (
            <section key={rail.key} className={cn('py-6 sm:py-8', i % 2 === 0 && 'bg-band')}>
              <Container>
                <Reveal>
                  <ProductRail
                    variant="band"
                    title={rail.title}
                    subtitle={rail.subtitle}
                    products={rail.products}
                    locale={locale}
                    viewAllHref={rail.href}
                  />
                </Reveal>
              </Container>
            </section>
          ))
        : !railsFailed && (
            <Container className="py-6">
              <Surface variant="raised">
                <EmptyState
                  illustration="search"
                  title={t('home.emptyTitle')}
                  description={t('home.emptyBody')}
                  action={{ label: t('home.heroCta'), href: `/${locale}/search` }}
                />
              </Surface>
            </Container>
          )}

      {/* 4. Seller band */}
      <Container className="py-6 sm:py-8">
        <Reveal>
          <Surface
            as="section"
            variant="raised"
            padding="md"
            className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between"
          >
            <div className="flex items-start gap-4">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Store className="size-6" aria-hidden="true" />
              </span>
              <div className="space-y-3">
                <div>
                  <h2 className="text-h2 text-foreground">{t('home.sellTitle')}</h2>
                  <p className="text-body-sm text-muted-foreground">{t('home.sellBody')}</p>
                </div>
                <ul className="grid gap-2 sm:grid-cols-3 sm:gap-4">
                  {sellerPoints.map(({ icon: Icon, label }) => (
                    <li
                      key={label}
                      className="flex items-center gap-2 text-body-sm text-foreground"
                    >
                      <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                      {label}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <a
              href={serverEnv.SELLER_APP_URL}
              className="inline-flex h-11 shrink-0 items-center justify-center self-start rounded-control bg-primary px-6 text-body-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 lg:self-center"
            >
              {t('home.sellCta')}
            </a>
          </Surface>
        </Reveal>
      </Container>
    </main>
  );
}

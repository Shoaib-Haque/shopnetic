import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { SearchDocument } from '@shopnetic/contracts';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { hasLocale } from 'next-intl';
import { ArrowRight, PackageCheck, Store, Truck } from 'lucide-react';
import { EmptyState, Reveal, Surface, cn } from '@shopnetic/ui';
import { routing } from '@/i18n/routing';
import { serverEnv } from '@/config/server-env';
import { NAV_CATEGORY_SLUGS } from '@/config/nav';
import {
  fetchBrandDirectory,
  fetchCategories,
  fetchDepartmentTiles,
  fetchFeaturedShops,
  fetchHomeSlots,
  fetchMerchandisingRails,
  fetchPublicCampaignBySlug,
  fetchPublicCampaignProducts,
  fetchPublicCampaigns,
  searchProducts,
} from '@/features/catalog/api';
import { HomeHeroCarousel } from '@/features/slots/home-hero-carousel';
import { slotHref } from '@/features/slots/slot-picture';
import { localized } from '@/lib/localized';
import { linkPreview } from '@/lib/link-preview';
import { ProductRail } from '@/features/catalog/components/product-rail';
import { HomePersonalRails } from '@/features/reco/components/home-personal-rails';
import { DepartmentTiles, fallbackTiles } from '@/features/home/components/department-tiles';
import { Container } from '@/components/layout/container';
import { loadDepartmentMenu } from '@/features/redesign/load-department-menu';
import { isAislesEnabled } from '@/features/redesign/switch';
import { AisleHomeView } from '@/features/redesign/components/aisle-home-view';
import { STANDARD_PANELS } from '@/features/redesign/home-panels';

/**
 * Rendered per request, so an ended sale in the hero is gone within a minute even for the first
 * visitor after a quiet time (plan/49 CM-T49). The other data keeps its own `revalidate` cache.
 */
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const safeLocale = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({ locale: safeLocale, namespace: 'common' });
  return {
    title: t('metaTitle'),
    description: t('tagline'),
    alternates: { canonical: `/${safeLocale}` },
    ...linkPreview({ title: t('metaTitle'), description: t('tagline') }),
  };
}

const ctaPrimary =
  'inline-flex h-11 items-center justify-center rounded-control bg-primary px-6 text-body-sm font-semibold text-primary-foreground shadow-1 transition-[background-color,transform] duration-fast ease-out-soft hover:bg-primary/90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-band';

interface RailBand {
  key: string;
  title: string;
  subtitle?: string;
  products: SearchDocument[];
  href?: string;
}

/** Home (plan/40 section 5.2): hero → department tiles → rails in bands → seller band. */
export default async function HomePage({ params }: Props) {
  const { locale } = await params;
  // The layout answers 404 too, but this page would still load everything for e.g. `/favicon.ico`.
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations('catalog');
  const tCommon = await getTranslations('common');

  const [rails, categories, tiles, homeSlots, aisles] = await Promise.all([
    fetchMerchandisingRails(),
    fetchCategories(),
    fetchDepartmentTiles(NAV_CATEGORY_SLUGS),
    fetchHomeSlots(),
    isAislesEnabled(),
  ]);

  if (aisles) {
    const known = new Set(categories.map((c) => c.slug));
    const [menu, departmentPools, generalPool, campaigns, brands, featuredShops] =
      await Promise.all([
        loadDepartmentMenu(categories, locale),
        // Every standard panel shows products of its own department.
        Promise.all(
          STANDARD_PANELS.filter((p) => known.has(p.slug)).map((p) =>
            searchProducts({ categoryPath: p.slug, inStockOnly: true, page: 1, limit: 8 }),
          ),
        ),
        searchProducts({ inStockOnly: true, page: 1, limit: 24 }),
        fetchPublicCampaigns().catch(() => []),
        fetchBrandDirectory().catch(() => []),
        fetchFeaturedShops(3),
      ]);
    const flashSummary = campaigns.find((c) => c.status === 'live' && c.type === 'flash') ?? null;
    let liveFlash: {
      campaign: NonNullable<Awaited<ReturnType<typeof fetchPublicCampaignBySlug>>>;
      products: NonNullable<Awaited<ReturnType<typeof fetchPublicCampaignProducts>>>['products'];
    } | null = null;
    if (flashSummary) {
      const [detail, productsRes] = await Promise.all([
        fetchPublicCampaignBySlug(flashSummary.slug).catch(() => null),
        fetchPublicCampaignProducts(flashSummary.slug, { page: 1 }).catch(() => null),
      ]);
      if (detail && detail.status === 'live' && productsRes && productsRes.products.length > 0) {
        liveFlash = { campaign: detail, products: productsRes.products };
      }
    }
    return (
      <AisleHomeView
        locale={locale}
        categories={categories}
        rails={rails}
        menu={menu}
        sellerAppUrl={serverEnv.SELLER_APP_URL}
        homeSlots={homeSlots}
        catalogPool={[
          ...departmentPools.flatMap((pool) => pool?.hits ?? []),
          ...(generalPool?.hits ?? []),
        ]}
        liveFlash={liveFlash}
        brands={brands}
        featuredShops={featuredShops}
      />
    );
  }
  const { newArrivals = [], deals = [], trending = [] } = rails ?? {};
  const curatedRails = (homeSlots?.rails ?? []).map(
    (rail): RailBand => ({
      key: `slot-${rail.id}`,
      title: localized(rail.title, locale, ''),
      products: rail.products,
      ...(rail.href ? { href: slotHref(locale, rail.href) } : {}),
    }),
  );
  // Rails fetch failed → render no rails at all (not the "empty catalog" message).
  const railsFailed = rails === null;

  const railBands: RailBand[] = [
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
  ];
  // The admin's rails stand above the automatic ones (plan/49 CM-T46); a curated product is not
  // repeated in the automatic rails below (plan/52 D5).
  const curated = curatedRails.filter((r) => r.products.length > 0);
  const curatedIds = new Set(curated.flatMap((r) => r.products.map((p) => p.productId)));
  const generalBands = railBands
    .map((r) => ({ ...r, products: r.products.filter((p) => !curatedIds.has(p.productId)) }))
    .filter((r) => r.products.length > 0);
  const allRailBands = [...curated, ...generalBands];

  const sellerPoints = [
    { icon: Store, label: t('home.sellPointShop') },
    { icon: PackageCheck, label: t('home.sellPointOffers') },
    { icon: Truck, label: t('home.sellPointOrders') },
  ];

  return (
    <main>
      {/* 1. Hero — curated carousel when slots exist; static fallback hero otherwise. */}
      {homeSlots && homeSlots.hero.length > 0 ? (
        <section className="bg-band">
          <Container className="py-6 sm:py-8">
            <h1 className="sr-only">{t('home.heroTitle')}</h1>
            <HomeHeroCarousel slides={homeSlots.hero} locale={locale} />
          </Container>
        </section>
      ) : (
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
      )}

      {/* 2. Department tiles — one request; monograms if it fails. */}
      <Container className="py-6 sm:py-8">
        <DepartmentTiles tiles={tiles ?? fallbackTiles(categories)} locale={locale} />
      </Container>

      {/* 3. Rails, each in its own band (canvas / band alternating), revealed on scroll:
          curated, then the buyer's own rails in one band (plan/52 RC-T33), then the general ones.
          The personal band takes the tone opposite to the first general band (it may match the
          last curated one; most visitors have no personal band). */}
      {curated.map((rail, i) => (
        <RailBandSection key={rail.key} rail={rail} tonal={i % 2 === 0} locale={locale} />
      ))}
      <HomePersonalRails
        locale={locale}
        exclude={[...curatedIds]}
        tonal={curated.length % 2 === 1}
      />
      {generalBands.map((rail, i) => (
        <RailBandSection
          key={rail.key}
          rail={rail}
          tonal={(curated.length + i) % 2 === 0}
          locale={locale}
        />
      ))}
      {allRailBands.length === 0 && !railsFailed && (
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

/** One home rail in its full-width band (plan/40 section 5.2). */
function RailBandSection({
  rail,
  tonal,
  locale,
}: {
  rail: RailBand;
  tonal: boolean;
  locale: string;
}) {
  return (
    <section className={cn('py-6 sm:py-8', tonal && 'bg-band')}>
      <Container>
        <Reveal>
          <ProductRail
            variant="band"
            title={rail.title}
            products={rail.products}
            locale={locale}
            {...(rail.subtitle ? { subtitle: rail.subtitle } : {})}
            {...(rail.href ? { viewAllHref: rail.href } : {})}
          />
        </Reveal>
      </Container>
    </section>
  );
}

import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { EmptyState, cn } from '@shopnetic/ui';
import type {
  PublicCampaignDetail,
  PublicCampaignProductsResponse,
  PublicHomeSlotsResponse,
  SearchDocument,
} from '@shopnetic/contracts';
import type { CategoryItem, MerchandisingRails } from '@/features/catalog/api';
import { SlotPicture, slotHref } from '@/features/slots/slot-picture';
import { localized } from '@/lib/localized';
import { aisleClassName, resolveAisleColor } from '../aisle-palette';
import type { DepartmentMenu } from '../department-menu';
import { buildHomePanels, splitHeroBanners } from '../home-panels';
import { AisleDepartments } from './aisle-departments';
import { AisleRail } from './aisle-rail';
import { AisleHall } from './aisle-hall';
import { AisleCampaignTile } from './aisle-campaign-tile';
import { CampaignCountdown } from '@/features/campaigns/campaign-countdown';
import { slideCountdown } from '@/features/slots/slide-countdown';
import { AisleClock } from './aisle-clock';
import { AisleProductTile } from './aisle-product-tile';
import { HomePersonalRails } from '@/features/reco/components/home-personal-rails';

export interface LiveFlashCampaignData {
  campaign: PublicCampaignDetail;
  products: PublicCampaignProductsResponse['products'];
}

interface AisleHomeViewProps {
  locale: string;
  categories: CategoryItem[];
  rails: MerchandisingRails | null;
  menu: DepartmentMenu;
  sellerAppUrl: string;
  homeSlots: PublicHomeSlotsResponse | null;
  catalogPool?: SearchDocument[];
  /** Real live flash campaign (plan/49). Never fakes a sale or midnight timer (REPORT Must-fix 1). */
  liveFlash?: LiveFlashCampaignData | null;
}

/**
 * Redesigned "aisles" home page (plan/54 SR2).
 * Five interactive department aisles (with live campaign takeover per SR-D8),
 * flash sale night strip with live countdown, edge-to-edge mixed quilt grid,
 * and three-column independent shop spotlight.
 */
export async function AisleHomeView({
  locale,
  categories,
  rails,
  menu,
  sellerAppUrl,
  homeSlots,
  catalogPool = [],
  liveFlash = null,
}: AisleHomeViewProps) {
  const [t, tDepartment, tCarousel] = await Promise.all([
    getTranslations('catalog'),
    getTranslations('catalog.redesign.departments'),
    getTranslations('common.carousel'),
  ]);
  const trending = rails?.trending ?? [];
  const deals = rails?.deals ?? [];
  const newArrivals = rails?.newArrivals ?? [];
  const curatedProducts = (homeSlots?.rails ?? []).flatMap((r) => r.products);

  // De-duplicated pool for aisles & quilt — prefer real catalog items over test fixtures (fx-/itest-)
  const isFixture = (p: SearchDocument) =>
    /^(fx[- ]|itest[- ]|published bulk test|mega combinatorial|combinatorial tee)/i.test(p.title) ||
    /^(fx-|itest-)/i.test(p.slug);
  const seenPool = new Set<string>();
  const allProductsRaw: SearchDocument[] = [];
  for (const p of [...catalogPool, ...curatedProducts, ...trending, ...deals, ...newArrivals]) {
    if (!seenPool.has(p.productId)) {
      seenPool.add(p.productId);
      allProductsRaw.push(p);
    }
  }
  const realProducts = allProductsRaw.filter((p) => !isFixture(p) && p.primaryImageUrl);
  const allProducts = realProducts.length >= 6 ? realProducts : allProductsRaw;

  const panels = buildHomePanels({
    locale,
    slots: homeSlots,
    products: allProducts,
    departmentNames: new Map(
      categories.map((c) => [c.slug, localized(c.nameI18n, locale, c.slug)]),
    ),
    departmentColors: new Map(
      categories.flatMap((c): [string, string][] => (c.colorToken ? [[c.slug, c.colorToken]] : [])),
    ),
    texts: {
      label: (token) => tDepartment(token),
      headline: (token) => t(`home.panels.${token}.headline`),
      tagline: (token) => t(`home.panels.${token}.tagline`),
      shopDepartment: (name) => t('home.panels.shopDepartment', { name }),
      featured: t('home.panels.featured'),
      featuredEvent: t('home.panels.featuredEvent'),
      shopEvent: t('home.panels.shopEvent'),
      explore: t('home.bannerCta'),
    },
  });

  // Banners without a panel show their wide picture under the aisles (SR-P11, SR-T10).
  const { strips } = splitHeroBanners(homeSlots?.hero ?? []);

  // A product staff picked is not repeated in the automatic rows below (plan/52 D5).
  const staffRails = (homeSlots?.rails ?? []).filter((r) => r.products.length > 0);
  const staffIds = new Set(curatedProducts.map((p) => p.productId));
  const notPicked = (products: SearchDocument[]) =>
    products.filter((p) => !staffIds.has(p.productId));
  const trendingTiles = notPicked(trending).slice(0, 12);
  const generalRails = [
    {
      key: 'deals',
      title: t('rails.deals'),
      subtitle: t('rails.dealsSub'),
      products: notPicked(deals),
      href: `/${locale}/search?sortBy=price_asc&inStockOnly=true`,
    },
    {
      key: 'new',
      title: t('rails.newArrivals'),
      subtitle: t('rails.newArrivalsSub'),
      products: notPicked(newArrivals),
      href: `/${locale}/search?sortBy=newest`,
    },
  ].filter((r) => r.products.length > 0);
  const nothingToShow =
    staffRails.length === 0 && trendingTiles.length === 0 && generalRails.length === 0;
  // Without any row (the request failed) the home page still shows products from the catalog.
  const fallbackTiles = nothingToShow ? allProducts.slice(0, 12) : [];
  const railLabels = { prevLabel: tCarousel('prev'), nextLabel: tCarousel('next') };

  // Group real sellers for "Shops worth a visit"
  const bySeller = new Map<string, { name: string; slug: string; products: SearchDocument[] }>();
  for (const p of allProducts) {
    const slug = p.sellerSlugs[0];
    const name = p.buyBoxWinningSellerName;
    if (!slug || !name || !p.primaryImageUrl) continue;
    const bucket = bySeller.get(slug) ?? { name, slug, products: [] };
    if (bucket.products.length < 3) bucket.products.push(p);
    bySeller.set(slug, bucket);
  }
  const featuredShops = Array.from(bySeller.values())
    .filter((s) => s.products.length >= 2)
    .slice(0, 3);

  return (
    <main>
      <h1 className="sr-only">{t('home.panels.title')}</h1>

      {/* 1. Five interactive aisles */}
      <AisleHall panels={panels} locale={locale} />

      <AisleDepartments menu={menu} locale={locale} />

      {/* Personal "Where you left off" / recommended rails (plan/54 section 2, plan/52 RC-T33) */}
      <HomePersonalRails locale={locale} exclude={[...staffIds]} tonal={false} aisles />

      {/* Banners staff made in Slots (SR-P11) */}
      {strips.length > 0 ? (
        <section
          aria-label={t('home.panels.featured')}
          className={cn('grid gap-3 px-[var(--gut)] py-6', strips.length > 1 && 'md:grid-cols-2')}
        >
          {strips.map((b) => {
            const countdown = slideCountdown(b.campaign);
            return (
              <Link
                key={b.id}
                href={slotHref(locale, b.href)}
                className="group block overflow-hidden rounded-2xl bg-[var(--mist)]"
              >
                {/* The title is right below, so the picture adds nothing for screen readers. */}
                <SlotPicture
                  imageUrl={b.imageUrl}
                  imageMobileUrl={b.imageMobileUrl}
                  alt=""
                  priority={false}
                />
                <span className="flex items-center justify-between gap-4 px-5 py-4">
                  <span className="aisle-heading text-lg text-[var(--ink)] group-hover:underline">
                    {localized(b.title, locale, t('home.bannerFallback'))}
                  </span>
                  {countdown ? (
                    <CampaignCountdown
                      {...countdown}
                      refreshOnZero
                      locale={locale}
                      className="ml-auto text-sm font-semibold text-[var(--ink)]"
                    />
                  ) : null}
                  <span aria-hidden="true" className="text-xl font-bold text-[var(--ink)]">
                    &rarr;
                  </span>
                </span>
              </Link>
            );
          })}
        </section>
      ) : null}

      {/* 2. Real live flash sale strip ONLY when a plan/49 flash campaign is live (Must-fix 1) */}
      {liveFlash && liveFlash.products.length > 0 ? (
        <section className="aisle-night mt-12 pb-9">
          <div className="aisle-head !pt-12">
            <div>
              <h2 className="aisle-heading aisle-h2 text-white">
                {localized(liveFlash.campaign.name, locale, liveFlash.campaign.slug)}
              </h2>
              {liveFlash.campaign.description ? (
                <p className="mt-2 text-white/75">
                  {localized(liveFlash.campaign.description, locale, '')}
                </p>
              ) : null}
            </div>
            <AisleClock
              targetAt={liveFlash.campaign.endsAt}
              className="text-[clamp(2.4rem,5.5vw,4.8rem)] text-white"
            />
            <Link
              href={`/${locale}/campaigns/${liveFlash.campaign.slug}`}
              className="font-semibold text-white underline decoration-[1.5px] underline-offset-4 hover:decoration-[3px]"
            >
              {t('home.flashAll')}
            </Link>
          </div>
          <div
            className="aisle-rail aisle-rail-gap"
            tabIndex={0}
            role="group"
            aria-label={t('home.flashLabel')}
          >
            {liveFlash.products.slice(0, 10).map((p) => (
              <AisleCampaignTile key={p.productId} product={p} locale={locale} />
            ))}
          </div>
        </section>
      ) : null}

      {/* 3. Rows staff made in Slots, with their own title and link (plan/49 CM-T46) */}
      {staffRails.map((rail) => (
        <AisleRail
          key={rail.id}
          title={localized(rail.title, locale, t('home.pickedByTeam'))}
          tag={t('home.pickedByTeam')}
          viewAll={
            rail.href ? { href: slotHref(locale, rail.href), label: t('rails.viewAll') } : undefined
          }
          {...railLabels}
        >
          {rail.products.map((p) => (
            <AisleProductTile key={p.id} product={p} locale={locale} />
          ))}
        </AisleRail>
      ))}

      {/* 4. Trending as a mixed grid, then top deals and new arrivals as rows */}
      {trendingTiles.length > 0 ? (
        <TileGrid
          id="home-trending"
          title={t('rails.trending')}
          subtitle={t('rails.trendingSub')}
          viewAll={{
            href: `/${locale}/search?sortBy=best_selling`,
            label: t('rails.viewAll'),
          }}
          products={trendingTiles}
          locale={locale}
        />
      ) : null}
      {generalRails.map((rail) => (
        <AisleRail
          key={rail.key}
          title={rail.title}
          subtitle={rail.subtitle}
          viewAll={{ href: rail.href, label: t('rails.viewAll') }}
          {...railLabels}
        >
          {rail.products.map((p) => (
            <AisleProductTile key={p.id} product={p} locale={locale} />
          ))}
        </AisleRail>
      ))}
      {fallbackTiles.length > 0 ? (
        <TileGrid
          id="home-all"
          title={t('home.emptyFallbackTitle')}
          viewAll={{ href: `/${locale}/search`, label: t('rails.viewAll') }}
          products={fallbackTiles}
          locale={locale}
        />
      ) : null}
      {nothingToShow && fallbackTiles.length === 0 && rails !== null ? (
        <div className="px-[var(--gut)] pt-12">
          <div className="aisle-nil py-6">
            <EmptyState
              illustration="search"
              title={t('home.emptyTitle')}
              description={t('home.emptyBody')}
              action={{ label: t('home.heroCta'), href: `/${locale}/search` }}
            />
          </div>
        </div>
      ) : null}

      {/* 5. Shops worth a visit */}
      {featuredShops.length > 0 ? (
        <section>
          <div className="aisle-head">
            <h2 className="aisle-heading aisle-h2 text-[var(--ink)]">{t('home.shopsTitle')}</h2>
            <p className="max-w-[38ch] text-sm text-[var(--soft)]">{t('home.shopsBody')}</p>
          </div>
          <div className="aisle-shops">
            {featuredShops.map((shop) => (
              <article key={shop.slug} className="aisle-shop">
                <div>
                  <h3 className="text-[var(--ink)]">{shop.name}</h3>
                  <p className="mt-1.5 text-sm text-[var(--soft)]">{t('home.shopNote')}</p>
                </div>
                <div className="trio">
                  {shop.products.slice(0, 3).map((prod) => {
                    const token = resolveAisleColor({
                      colorToken: prod.categoryColorToken,
                      categoryPath: prod.categoryPath,
                    });
                    return (
                      <Link
                        key={prod.productId}
                        href={`/${locale}/p/${prod.slug}`}
                        aria-label={prod.title}
                        className={aisleClassName(token)}
                      >
                        {prod.primaryImageUrl ? (
                          <img
                            src={prod.primaryImageUrl}
                            alt=""
                            loading="lazy"
                            className={cn(prod.primaryImageIsCutout === false && 'photo')}
                          />
                        ) : null}
                      </Link>
                    );
                  })}
                </div>
                <Link href={`/${locale}/shop/${shop.slug}`} className="aisle-tx w-fit">
                  {t('home.shopVisit')}
                </Link>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {/* 6. Sell on Shopnetic */}
      <section className="aisle-sell">
        <div>
          <h2 className="aisle-heading aisle-h2 text-[var(--ink)]">{t('home.sellTitle')}</h2>
          <p className="mt-3 max-w-[40ch] text-[var(--soft)]">{t('home.sellBody')}</p>
        </div>
        <ul>
          <li>{t('home.sellPointShop')}</li>
          <li>{t('home.sellPointOffers')}</li>
          <li>{t('home.sellPointOrders')}</li>
        </ul>
        <a href={sellerAppUrl} className="aisle-btn">
          {t('home.sellCta')}
        </a>
      </section>
    </main>
  );
}

const GRID_SPANS: Readonly<Record<number, 'tall' | 'wide'>> = { 0: 'tall', 3: 'wide', 7: 'wide' };

/** A grid of mixed tile sizes with a title and "View all". */
function TileGrid({
  id,
  title,
  subtitle,
  viewAll,
  products,
  locale,
}: {
  id: string;
  title: string;
  subtitle?: string;
  viewAll: { href: string; label: string };
  products: SearchDocument[];
  locale: string;
}) {
  // Larger tiles need enough others around them, or the grid shows holes.
  const mixed = products.length >= 8;
  return (
    <section aria-labelledby={id}>
      <div className="aisle-row-head">
        <div className="min-w-0">
          <h2 id={id} className="aisle-heading aisle-h2 text-[var(--ink)]">
            {title}
          </h2>
          {subtitle ? <p className="mt-1.5 text-[var(--soft)]">{subtitle}</p> : null}
        </div>
        <Link href={viewAll.href} className="aisle-tx shrink-0">
          {viewAll.label}
        </Link>
      </div>
      <ul className="aisle-quilt aisle-quilt-gap px-[var(--gut)]">
        {products.map((p, i) => {
          // The last large tile only in a full grid; in a shorter one it would stand alone.
          const span = mixed && (i < 7 || products.length >= 12) ? GRID_SPANS[i] : undefined;
          return (
            <li key={p.id} className={span}>
              <AisleProductTile product={p} locale={locale} span={span} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { EmptyState } from '@shopnetic/ui';
import type {
  PublicCampaignDetail,
  PublicCampaignProductsResponse,
  PublicHomeSlotsResponse,
  SearchDocument,
} from '@shopnetic/contracts';
import type { CategoryItem, MerchandisingRails } from '@/features/catalog/api';
import { slotHref } from '@/features/slots/slot-picture';
import { localized } from '@/lib/localized';
import { aisleClassName, resolveAisleColor, type AisleColorToken } from '../aisle-palette';
import type { DepartmentMenu } from '../department-menu';
import { AisleDepartments } from './aisle-departments';
import { AisleRail } from './aisle-rail';
import { AisleSafeImage } from './aisle-safe-image';
import { AisleHall, type AisleHallPanel } from './aisle-hall';
import { AisleClock } from './aisle-clock';
import { AislePrice } from './aisle-price';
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

const AISLE_COPY: Record<AisleColorToken, { headline: string; tagline: string; label: string }> = {
  kitchen: {
    label: 'Kitchen',
    headline: 'Bright tools for everyday cooking',
    tagline: 'Cookware, appliances, and pantry favourites from independent shops.',
  },
  home: {
    label: 'Home',
    headline: 'Pieces that change a room',
    tagline: 'Furniture, lamps, and decor made to live with every day.',
  },
  tech: {
    label: 'Tech',
    headline: 'Built sharp, ready to ship',
    tagline: 'Phones, laptops, audio, and gear tested by trusted sellers.',
  },
  sport: {
    label: 'Sport',
    headline: 'Gear up and get moving',
    tagline: 'Fitness equipment, outdoors, and accessories for every pace.',
  },
  style: {
    label: 'Style',
    headline: 'Shoes, bags, and everyday wear',
    tagline: 'Curated looks and timeless staples from independent brands.',
  },
};

function pickByToken(
  products: SearchDocument[],
  token: AisleColorToken,
  usedIds: Set<string>,
): SearchDocument[] {
  const matched = products.filter(
    (p) =>
      p.primaryImageUrl &&
      !usedIds.has(p.productId) &&
      resolveAisleColor({ categoryPath: p.categoryPath }) === token,
  );
  if (matched.length > 0) return matched;
  return products.filter((p) => p.primaryImageUrl && !usedIds.has(p.productId));
}

function toHeroProduct(p: SearchDocument | undefined) {
  if (!p) return null;
  const price = p.buyBoxPriceMinor ?? p.priceRangeMinor.min;
  return {
    slug: p.slug,
    title: p.title,
    priceMinor: price,
    currency: p.buyBoxCurrency || 'USD',
    imageUrl: p.primaryImageUrl,
  };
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
  const [t, tCarousel] = await Promise.all([
    getTranslations('catalog'),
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

  // Build 5 interactive aisle panels (SR-D8, SR-D9, SR-D10)
  const usedInAisles = new Set<string>();
  const tokens: readonly AisleColorToken[] = ['kitchen', 'tech', 'home', 'sport', 'style'];
  const slugByToken: Partial<Record<AisleColorToken, string>> = {
    kitchen: 'home-kitchen',
    tech: 'electronics',
    home: 'home-decor',
    sport: 'sports-outdoors',
    style: 'fashion',
  };

  const panels: AisleHallPanel[] = tokens.map((token, idx) => {
    const copy = AISLE_COPY[token];
    const preferredSlug = slugByToken[token];
    const catExists = preferredSlug ? categories.some((c) => c.slug === preferredSlug) : false;
    const picks = pickByToken(allProducts, token, usedInAisles).slice(0, 3);
    for (const p of picks) usedInAisles.add(p.productId);
    const hero = picks[0];

    // First live hero banner takes over aisle 0 (SR-D8 / SR-P11)
    const banner = idx === 0 ? homeSlots?.hero[0] : undefined;
    const bannerTitle = banner?.title ? localized(banner.title, locale, copy.headline) : null;
    const bannerHref = banner?.href ? slotHref(locale, banner.href) : null;

    return {
      key: `${token}-${idx}`,
      token,
      name: bannerTitle ? 'Featured' : copy.label,
      headline: bannerTitle ?? copy.headline,
      tagline: copy.tagline,
      href:
        bannerHref ??
        (catExists && preferredSlug ? `/${locale}/c/${preferredSlug}` : `/${locale}/search`),
      ctaLabel: bannerTitle ? 'Shop the event' : `Shop ${copy.label.toLowerCase()}`,
      ...(bannerTitle ? { badge: 'Featured event' } : {}),
      heroProduct: toHeroProduct(hero),
      secondaryImages: picks
        .slice(1)
        .map((p) => p.primaryImageUrl)
        .filter((u): u is string => Boolean(u)),
    };
  });

  // Extra campaign banners render as a strip under the aisles (SR-P11)
  const extraBanners = (homeSlots?.hero ?? []).slice(1);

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
      <h1 className="sr-only">Shopnetic: shop five departments from independent sellers</h1>

      {/* 1. Five interactive aisles */}
      <AisleHall panels={panels} locale={locale} />

      <AisleDepartments menu={menu} locale={locale} />

      {/* Personal "Where you left off" / recommended rails (plan/54 section 2, plan/52 RC-T33) */}
      <HomePersonalRails locale={locale} exclude={[...staffIds]} tonal={false} aisles />

      {/* Extra banners strip (SR-P11) */}
      {extraBanners.length > 0 ? (
        <section className="grid gap-3 px-[var(--gut)] py-6 md:grid-cols-2 lg:grid-cols-3">
          {extraBanners.map((b) => (
            <Link
              key={b.id}
              href={b.href ? slotHref(locale, b.href) : `/${locale}/search`}
              className="group flex items-center justify-between gap-4 rounded-2xl bg-[var(--mist)] px-6 py-5 transition hover:brightness-95"
            >
              <div>
                <p className="aisle-heading text-lg text-[var(--ink)]">
                  {b.title
                    ? localized(b.title, locale, t('home.bannerFallback'))
                    : t('home.bannerFallback')}
                </p>
                <span className="aisle-tx mt-1 inline-block text-sm">{t('home.bannerCta')}</span>
              </div>
              <span aria-hidden="true" className="text-xl font-bold text-[var(--ink)]">
                &rarr;
              </span>
            </Link>
          ))}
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
            {liveFlash.products.slice(0, 10).map((p) => {
              const title = localized(p.titleI18n, locale, p.slug);
              const hasSale = p.listPriceMinor !== null && p.listPriceMinor > p.priceMinor;
              const discountPct =
                hasSale && p.listPriceMinor
                  ? Math.max(
                      1,
                      Math.round(((p.listPriceMinor - p.priceMinor) / p.listPriceMinor) * 100),
                    )
                  : 0;
              return (
                <article
                  key={`flash-${p.productId}-${p.variantId}`}
                  className="aisle-tile a-kitchen"
                >
                  {p.campaignSoldOut ? (
                    <span className="aisle-off">{t('card.outOfStock')}</span>
                  ) : discountPct > 0 ? (
                    <span className="aisle-off">&minus;{discountPct}%</span>
                  ) : null}
                  <div className="aisle-tile-im">
                    {p.primaryImageUrl ? (
                      <AisleSafeImage src={p.primaryImageUrl} alt={title} className="main-img" />
                    ) : null}
                  </div>
                  <div className="aisle-tile-body flex flex-1 flex-col">
                    <h3 className="aisle-tile-tt">
                      <Link href={`/${locale}/p/${p.slug}`}>{title}</Link>
                    </h3>
                    <div className="aisle-tile-row">
                      <AislePrice
                        amountMinor={p.priceMinor}
                        compareAtMinor={hasSale ? p.listPriceMinor : null}
                        currency={p.currency}
                        size="md"
                      />
                    </div>
                  </div>
                </article>
              );
            })}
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
                    const token = resolveAisleColor({ categoryPath: prod.categoryPath });
                    return (
                      <Link
                        key={prod.productId}
                        href={`/${locale}/p/${prod.slug}`}
                        aria-label={prod.title}
                        className={aisleClassName(token)}
                      >
                        {prod.primaryImageUrl ? (
                          <img src={prod.primaryImageUrl} alt="" loading="lazy" />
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

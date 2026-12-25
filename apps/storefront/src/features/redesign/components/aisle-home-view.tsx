import Link from 'next/link';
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
export function AisleHomeView({
  locale,
  categories,
  rails,
  homeSlots,
  catalogPool = [],
  liveFlash = null,
}: AisleHomeViewProps) {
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

  // Mixed-size edge-to-edge quilt grid
  const quiltProducts = [...allProducts].slice(0, 12);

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

      {/* Personal "Where you left off" / recommended rails (plan/54 section 2, plan/52 RC-T33) */}
      <HomePersonalRails locale={locale} exclude={[]} tonal={false} />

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
                  {b.title ? localized(b.title, locale, 'Featured deal') : 'Featured deal'}
                </p>
                <span className="aisle-tx mt-1 inline-block text-sm">Explore</span>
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
        <section className="aisle-night">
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
              See every deal
            </Link>
          </div>
          <div className="aisle-rail" tabIndex={0} aria-label="Flash sale products">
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
                    <span className="aisle-off">Sold out</span>
                  ) : discountPct > 0 ? (
                    <span className="aisle-off">&minus;{discountPct}%</span>
                  ) : null}
                  <div className="aisle-tile-im">
                    {p.primaryImageUrl ? (
                      <img
                        src={p.primaryImageUrl}
                        alt={title}
                        loading="lazy"
                        className="main-img"
                      />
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

      {/* 3. Mixed-size edge-to-edge quilt grid */}
      {quiltProducts.length > 0 ? (
        <section>
          <div className="aisle-head">
            <h2 className="aisle-heading aisle-h2 text-[var(--ink)]">
              Good things, all over the shop
            </h2>
            <Link href={`/${locale}/search`} className="aisle-tx">
              Browse everything
            </Link>
          </div>
          <div className="aisle-quilt">
            {quiltProducts.map((p, i) => {
              const span = i === 0 ? 'tall' : i === 3 || i === 7 ? 'wide' : 'normal';
              return (
                <AisleProductTile
                  key={`quilt-${p.productId}`}
                  product={p}
                  locale={locale}
                  span={span}
                />
              );
            })}
          </div>
        </section>
      ) : null}

      {/* 4. Shops worth a visit */}
      {featuredShops.length > 0 ? (
        <section>
          <div className="aisle-head">
            <h2 className="aisle-heading aisle-h2 text-[var(--ink)]">Shops worth a visit</h2>
            <p className="max-w-[38ch] text-sm text-[var(--soft)]">
              Every order comes from an independent seller you can message directly.
            </p>
          </div>
          <div className="aisle-shops">
            {featuredShops.map((shop) => (
              <article key={shop.slug} className="aisle-shop">
                <div>
                  <h3 className="text-[var(--ink)]">{shop.name}</h3>
                  <p className="mt-1.5 text-sm text-[var(--soft)]">
                    Independent seller with direct buyer messaging.
                  </p>
                </div>
                <div className="trio">
                  {shop.products.slice(0, 3).map((prod) => {
                    const t = resolveAisleColor({ categoryPath: prod.categoryPath });
                    return (
                      <Link
                        key={prod.productId}
                        href={`/${locale}/p/${prod.slug}`}
                        aria-label={prod.title}
                        className={aisleClassName(t)}
                      >
                        {prod.primaryImageUrl ? (
                          <img src={prod.primaryImageUrl} alt="" loading="lazy" />
                        ) : null}
                      </Link>
                    );
                  })}
                </div>
                <Link href={`/${locale}/shop/${shop.slug}`} className="aisle-tx w-fit">
                  Visit the shop
                </Link>
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </main>
  );
}

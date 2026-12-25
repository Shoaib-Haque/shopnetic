import Link from 'next/link';
import type { PublicHomeSlotsResponse, SearchDocument } from '@shopnetic/contracts';
import type { CategoryItem, MerchandisingRails } from '@/features/catalog/api';
import { slotHref } from '@/features/slots/slot-picture';
import { localized } from '@/lib/localized';
import { aisleClassName, resolveAisleColor, type AisleColorToken } from '../aisle-palette';
import { AisleHall, type AisleHallPanel } from './aisle-hall';
import { AisleClock } from './aisle-clock';
import { AisleProductTile } from './aisle-product-tile';

interface AisleHomeViewProps {
  locale: string;
  categories: CategoryItem[];
  rails: MerchandisingRails | null;
  homeSlots: PublicHomeSlotsResponse | null;
  catalogPool?: SearchDocument[];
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

  // Flash sale rail (prefer non-fixture deals, then pad from clean catalog pool so the rail fills edge-to-edge)
  const cleanDeals = deals.filter((p) => !isFixture(p) && p.primaryImageUrl);
  const dealIds = new Set(cleanDeals.map((p) => p.productId));
  const flashDeals = [...cleanDeals, ...allProducts.filter((p) => !dealIds.has(p.productId))].slice(
    0,
    10,
  );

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

      {/* 2. Night flash sale strip */}
      {flashDeals.length > 0 ? (
        <section className="aisle-night">
          <div className="aisle-head !pt-12">
            <div>
              <h2 className="aisle-heading aisle-h2 text-white">Tonight&rsquo;s flash sale</h2>
              <p className="mt-2 text-white/75">Fresh price drops before midnight.</p>
            </div>
            <AisleClock className="text-[clamp(2.4rem,5.5vw,4.8rem)] text-white" />
            <Link
              href={`/${locale}/search?sortBy=price_asc&inStockOnly=true`}
              className="font-semibold text-white underline decoration-[1.5px] underline-offset-4 hover:decoration-[3px]"
            >
              See every deal
            </Link>
          </div>
          <div className="aisle-rail" tabIndex={0} aria-label="Flash sale products">
            {flashDeals.map((p, i) => (
              <AisleProductTile
                key={`deal-${p.productId}`}
                product={p}
                locale={locale}
                priority={i < 2}
              />
            ))}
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

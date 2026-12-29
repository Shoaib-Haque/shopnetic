import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { formatMoney, type SearchDocument } from '@shopnetic/contracts';
import { DUMMY_MEDIA_PLACEHOLDER, cn } from '@shopnetic/ui';
import { ProductMorph } from '@/features/catalog/view-transition/product-morph';
import { localized } from '@/lib/localized';
import { aisleClassName, resolveAisleColor, type AisleColorToken } from '../aisle-palette';
import { tileImageSizes } from '../tile-image-sizes';
import { AislePrice } from './aisle-price';
import { AisleQuickAdd } from './aisle-quick-add';
import { AisleSafeImage } from './aisle-safe-image';
import { AisleTileKicker, AisleTileRating } from './aisle-tile-parts';
import { AisleWishlistHeart } from './aisle-wishlist-heart';
import { CampaignCountdown } from '@/features/campaigns/campaign-countdown';

export interface AisleTileProps {
  product: SearchDocument;
  locale: string;
  /** Override department colour token (e.g. inside a department listing). */
  aisle?: AisleColorToken | undefined;
  /** Tile layout size in the edge-to-edge quilt grid. */
  span?: 'normal' | 'wide' | 'tall' | undefined;
  /** LCP priority hint for above-the-fold images. */
  priority?: boolean | undefined;
  /** Optional secondary image URL for hover/swipe preview (SR-D14, SR-T20). */
  altImageUrl?: string | null | undefined;
  /** Optional swatch hex dots (max 5 + "+N") per SR-D14, SR-T20. */
  swatches?: readonly string[] | undefined;
  /** Number of variants if known (SR-T4). */
  variantCount?: number | undefined;
  /** On a shop page: that shop's own price and stock, not the best offer's. */
  shopSlug?: string | undefined;
  /** Grows into the product page; only where a product can appear once (plan/40 section 6.1). */
  morph?: boolean | undefined;
  className?: string | undefined;
}

/**
 * The product tile (plan/54 SR-D20, SR-D21 M1): a white card, the photo on a pale tint of its department
 * colour, price and "+" on one line at the bottom.
 */
export function AisleProductTile({
  product,
  locale,
  aisle,
  span = 'normal',
  priority = false,
  altImageUrl = null,
  swatches,
  variantCount,
  shopSlug,
  morph = false,
  className,
}: AisleTileProps) {
  const t = useTranslations('catalog.card');
  const tDepartment = useTranslations('catalog.redesign.departments');
  const shopOffer = shopSlug
    ? product.sellerOffers.find((o) => o.sellerSlug === shopSlug)
    : undefined;
  const token =
    aisle ??
    resolveAisleColor({
      colorToken: product.categoryColorToken ?? undefined,
      categoryPath: product.categoryPath,
    });
  const deptLabel = localized(product.department?.name, locale, tDepartment(token));
  // A photo with its own background fills the top of the tile (SR-P2); tinted, it looked like a box.
  const photoStyle = Boolean(product.primaryImageUrl) && product.primaryImageIsCutout === false;
  const effectiveAltImage = altImageUrl ?? product.secondaryImageUrl ?? null;
  const sizes = tileImageSizes(span);
  const effectiveSwatches =
    Array.isArray(swatches) && swatches.length > 0 ? swatches : product.swatchHexes;
  const effectiveVariantCount = variantCount ?? product.variantCount;
  const priceMinor =
    shopOffer?.priceMinor ??
    product.buyBoxPriceMinor ??
    // 0 means that nobody sells it (L3).
    (product.priceRangeMinor.min > 0 ? product.priceRangeMinor.min : null);
  const listPriceMinor = shopOffer
    ? shopOffer.listPriceMinor
    : (product.buyBoxRegularPriceMinor ?? product.buyBoxListPriceMinor ?? null);
  const currency = shopOffer?.currency ?? (product.buyBoxCurrency || 'USD');
  const inStock = shopOffer ? shopOffer.inStock : product.inStock;
  const campaign = shopOffer
    ? {
        name: shopOffer.campaignName,
        soldOut: shopOffer.campaignSoldOut,
        type: shopOffer.campaignType,
        endsAt: shopOffer.campaignEndsAt,
      }
    : {
        name: product.buyBoxCampaignName,
        soldOut: product.buyBoxCampaignSoldOut,
        type: product.buyBoxCampaignType,
        endsAt: product.buyBoxCampaignEndsAt,
      };
  const hasVolumePrice = (shopSlug ? shopOffer?.volumeMaxBps : product.buyBoxVolumeMaxBps) != null;
  // The plus button adds the best offer. On a shop page that can be another shop's, so it only
  // shows there when this shop is the only seller.
  const canQuickAdd =
    !shopSlug || (product.sellerSlugs.length === 1 && product.sellerSlugs[0] === shopSlug);
  const hasSale = priceMinor !== null && listPriceMinor !== null && listPriceMinor > priceMinor;
  const discountPct = hasSale
    ? Math.max(1, Math.round(((listPriceMinor - priceMinor) / listPriceMinor) * 100))
    : null;
  const isDigital =
    product.isDigital ||
    product.productKind === 'digital_file' ||
    product.productKind === 'digital_key';
  // On a shop page this number could be another shop's.
  const unitsLeft = !shopSlug && inStock && !isDigital ? (product.buyBoxLowStock ?? null) : null;
  // The shop page already says whose offer it is.
  const sellerLine = shopSlug
    ? null
    : product.sellerCount > 1
      ? product.priceRangeMinor.min > 0 && product.priceRangeMinor.max > product.priceRangeMinor.min
        ? t('offersFrom', {
            count: product.sellerCount,
            price: formatMoney(product.priceRangeMinor.min, currency, locale),
          })
        : t('offers', { count: product.sellerCount })
      : product.buyBoxWinningSellerName
        ? t('soldBy', { seller: product.buyBoxWinningSellerName })
        : null;
  const showSwatches = Array.isArray(effectiveSwatches) && effectiveSwatches.length > 0;
  const visibleSwatches = showSwatches ? effectiveSwatches.slice(0, 5) : [];
  const extraSwatches =
    showSwatches && effectiveSwatches.length > 5 ? effectiveSwatches.length - 5 : 0;

  return (
    <article
      className={cn(
        'aisle-tile group',
        aisleClassName(token),
        photoStyle && 'photo-style',
        isDigital && 'is-digital',
        span === 'wide' && 'wide',
        span === 'tall' && 'tall',
        className,
      )}
    >
      {/* Out of stock or the discount, and next to it the kind of digital product (L7) */}
      <div className="aisle-offs">
        {!inStock ? (
          <span className="aisle-off">{t('outOfStock')}</span>
        ) : discountPct ? (
          <span className="aisle-off">&minus;{discountPct}%</span>
        ) : null}
        {isDigital ? (
          <span className="aisle-off">
            {t(product.productKind === 'digital_file' ? 'instantDownload' : 'licenceKey')}
          </span>
        ) : null}
      </div>

      {/* Wishlist heart (SR-D11) */}
      <AisleWishlistHeart
        entry={{
          productId: product.productId,
          slug: product.slug,
          title: product.title,
          imageUrl: product.primaryImageUrl ?? null,
          priceMinor,
          currency,
          aisle: token,
          departmentName: product.department?.name ?? null,
          imageIsCutout: product.primaryImageIsCutout ?? null,
          inStock,
        }}
      />

      {/* Image stage */}
      <div className={cn('aisle-tile-im', effectiveAltImage && 'has-alt')}>
        {product.primaryImageUrl ? (
          <>
            <ProductMorph slug={product.slug} enabled={morph}>
              <AisleSafeImage
                src={product.primaryImageUrl}
                srcSet={product.primaryImageSrcSet}
                sizes={sizes}
                alt={product.title}
                loading={priority ? 'eager' : 'lazy'}
                fetchPriority={priority ? 'high' : 'auto'}
                className="main-img"
              />
            </ProductMorph>
            {effectiveAltImage ? (
              <AisleSafeImage
                src={effectiveAltImage}
                srcSet={altImageUrl ? null : product.secondaryImageSrcSet}
                sizes={sizes}
                alt=""
                ariaHidden
                loading="lazy"
                className="alt-img"
              />
            ) : null}
          </>
        ) : (
          <img
            src={DUMMY_MEDIA_PLACEHOLDER}
            alt=""
            className="main-img opacity-40"
            loading="lazy"
          />
        )}
      </div>

      {/* Text & price body (aligned consistently per SR-T14) */}
      <div className="aisle-tile-body flex flex-1 flex-col">
        <AisleTileKicker
          department={deptLabel}
          brandName={product.brandName}
          brandSlug={product.brandSlug}
          locale={locale}
        />

        <h3 className="aisle-tile-tt">
          <Link href={`/${locale}/p/${product.slug}`} className="focus-visible:outline-none">
            {product.title}
          </Link>
        </h3>

        {/* Swatch dots (SR-D14, SR-T20): max 5 + "+N" */}
        {showSwatches ? (
          <div className="mt-1.5 flex items-center gap-1.5" role="img" aria-label={t('colours')}>
            {visibleSwatches.map((hex, i) => (
              <span
                key={`${hex}-${i}`}
                className="inline-block size-3.5 rounded-full border border-[var(--dot)]"
                style={{ backgroundColor: hex }}
              />
            ))}
            {extraSwatches > 0 ? (
              <span className="text-[0.75rem] font-semibold">+{extraSwatches}</span>
            ) : null}
          </div>
        ) : null}

        <div className="aisle-tile-meta">
          {product.ratingCount > 0 ? (
            <AisleTileRating average={product.ratingAvg} count={product.ratingCount} />
          ) : null}
          {sellerLine ? <span className="block truncate">{sellerLine}</span> : null}
          {hasVolumePrice ? (
            <span className="block text-[0.8rem] font-semibold">{t('volumeDiscount')}</span>
          ) : null}
          {unitsLeft !== null ? (
            <span className="aisle-few block">{t('onlyLeft', { count: unitsLeft })}</span>
          ) : null}
        </div>

        {campaign.name && campaign.soldOut ? (
          <p className="mt-2 text-[0.78rem] font-semibold">{t('dealSoldOut')}</p>
        ) : campaign.name ? (
          <div className="mt-2">
            <span className="inline-block rounded-full bg-[var(--mist)] px-2.5 py-0.5 text-[0.72rem] font-semibold">
              {campaign.name}
            </span>
            {campaign.endsAt && campaign.type ? (
              <div className="mt-1 text-[0.78rem] font-semibold">
                <CampaignCountdown
                  targetAt={campaign.endsAt}
                  type={campaign.type}
                  refreshOnZero={false}
                  locale={locale}
                />
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="aisle-tile-row">
          <div className="min-w-0">
            {priceMinor !== null ? (
              <AislePrice
                amountMinor={priceMinor}
                currency={currency}
                compareAtMinor={hasSale ? listPriceMinor : null}
                locale={locale}
                size="md"
              />
            ) : (
              <span className="text-sm font-semibold">{t('unavailable')}</span>
            )}
          </div>
          {canQuickAdd ? (
            <AisleQuickAdd
              slug={product.slug}
              locale={locale}
              title={product.title}
              inStock={inStock}
              offerId={product.buyBoxWinnerOfferId}
              variantId={product.variantId}
              variantCount={effectiveVariantCount}
            />
          ) : null}
        </div>
      </div>
    </article>
  );
}

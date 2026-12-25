import Link from 'next/link';
import type { SearchDocument } from '@shopnetic/contracts';
import { DUMMY_MEDIA_PLACEHOLDER, cn } from '@shopnetic/ui';
import {
  aisleClassName,
  aisleShortLabel,
  resolveAisleColor,
  type AisleColorToken,
} from '../aisle-palette';
import { AislePrice } from './aisle-price';
import { AisleQuickAdd } from './aisle-quick-add';
import { AisleSafeImage } from './aisle-safe-image';
import { AisleWishlistHeart } from './aisle-wishlist-heart';
import { CampaignCountdown } from '@/features/campaigns/campaign-countdown';

export interface AisleTileProps {
  product: SearchDocument;
  locale: string;
  /** Override department colour token (e.g. inside a department listing). */
  aisle?: AisleColorToken | undefined;
  /** Tile layout size in the edge-to-edge quilt grid. */
  span?: 'normal' | 'wide' | 'tall' | undefined;
  /** Render the photo tile style (edge-to-edge photo top, text on colour below) per SR-P2. */
  photoStyle?: boolean | undefined;
  /** LCP priority hint for above-the-fold images. */
  priority?: boolean | undefined;
  /** Optional secondary image URL for hover/swipe preview (SR-D14, SR-T20). */
  altImageUrl?: string | null | undefined;
  /** Optional swatch hex dots (max 5 + "+N") per SR-D14, SR-T20. */
  swatches?: readonly string[] | undefined;
  /** Number of variants if known (SR-T4). */
  variantCount?: number | undefined;
  className?: string | undefined;
}

/**
 * Edge-to-edge "aisles" product tile (plan/54 sections 1, 5 SR-P2, SR-P4, SR-P19, SR-T14).
 * Zero cards, borders, or drop-shadow boxes — the product sits directly on its department colour.
 */
export function AisleProductTile({
  product,
  locale,
  aisle,
  span = 'normal',
  photoStyle = false,
  priority = false,
  altImageUrl = null,
  swatches,
  variantCount,
  className,
}: AisleTileProps) {
  const token =
    aisle ??
    resolveAisleColor({
      colorToken: product.categoryColorToken ?? undefined,
      categoryPath: product.categoryPath,
    });
  const deptLabel = aisleShortLabel(token);
  const effectiveAltImage = altImageUrl ?? product.secondaryImageUrl ?? null;
  const effectiveSwatches =
    Array.isArray(swatches) && swatches.length > 0 ? swatches : product.swatchHexes;
  const effectiveVariantCount = variantCount ?? product.variantCount;
  const priceMinor = product.buyBoxPriceMinor ?? product.priceRangeMinor.min ?? null;
  const listPriceMinor = product.buyBoxListPriceMinor ?? null;
  const currency = product.buyBoxCurrency || 'USD';
  const hasSale = priceMinor !== null && listPriceMinor !== null && listPriceMinor > priceMinor;
  const discountPct = hasSale
    ? Math.max(1, Math.round(((listPriceMinor - priceMinor) / listPriceMinor) * 100))
    : null;
  const isDigital =
    product.isDigital ||
    product.productKind === 'digital_file' ||
    product.productKind === 'digital_key';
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
      {/* Top badges: discount or out-of-stock or digital */}
      {!product.inStock ? (
        <span className="aisle-off">Sold out</span>
      ) : discountPct ? (
        <span className="aisle-off">&minus;{discountPct}%</span>
      ) : isDigital ? (
        <span className="aisle-off">
          {product.productKind === 'digital_file' ? 'Instant download' : 'Licence key'}
        </span>
      ) : null}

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
          inStock: product.inStock,
        }}
      />

      {/* Image stage */}
      <div className={cn('aisle-tile-im', effectiveAltImage && 'has-alt')}>
        {product.primaryImageUrl ? (
          <>
            <AisleSafeImage
              src={product.primaryImageUrl}
              alt={product.title}
              loading={priority ? 'eager' : 'lazy'}
              fetchPriority={priority ? 'high' : 'auto'}
              className="main-img"
            />
            {effectiveAltImage ? (
              <AisleSafeImage
                src={effectiveAltImage}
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
        <div className="mb-1 flex items-center gap-2 text-[0.75rem] font-semibold uppercase tracking-[0.04em] opacity-85">
          <span>{deptLabel}</span>
          {product.brandName ? (
            <>
              <span aria-hidden="true">&middot;</span>
              <span className="truncate normal-case tracking-normal font-medium">
                {product.brandName}
              </span>
            </>
          ) : null}
        </div>

        <h3 className="aisle-tile-tt">
          <Link href={`/${locale}/p/${product.slug}`} className="focus-visible:outline-none">
            {product.title}
          </Link>
        </h3>

        {/* Swatch dots (SR-D14, SR-T20): max 5 + "+N" */}
        {showSwatches ? (
          <div className="mt-1.5 flex items-center gap-1.5" aria-label="Available colours">
            {visibleSwatches.map((hex, i) => (
              <span
                key={`${hex}-${i}`}
                className="inline-block size-3.5 rounded-full border border-[rgb(13_31_43/0.25)]"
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
            <span className="font-semibold">
              &#9733; {product.ratingAvg.toFixed(1)}{' '}
              <span className="font-normal">({product.ratingCount})</span>
            </span>
          ) : product.sellerCount > 1 ? (
            <span>{product.sellerCount} sellers</span>
          ) : product.buyBoxWinningSellerName ? (
            <span className="truncate">{product.buyBoxWinningSellerName}</span>
          ) : (
            <span>&nbsp;</span>
          )}
        </div>

        {/* Campaign countdown */}
        {product.buyBoxCampaignName && !product.buyBoxCampaignSoldOut ? (
          <div className="mt-2">
            <span className="inline-block rounded-full bg-[rgb(13_31_43/0.12)] px-2.5 py-0.5 text-[0.72rem] font-semibold">
              {product.buyBoxCampaignName}
            </span>
            {product.buyBoxCampaignEndsAt && product.buyBoxCampaignType ? (
              <div className="mt-1 text-[0.78rem] font-semibold">
                <CampaignCountdown
                  targetAt={product.buyBoxCampaignEndsAt}
                  type={product.buyBoxCampaignType}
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
              <span className="text-sm font-semibold">Unavailable</span>
            )}
          </div>
          <AisleQuickAdd
            slug={product.slug}
            locale={locale}
            title={product.title}
            inStock={product.inStock}
            offerId={product.buyBoxWinnerOfferId}
            variantCount={effectiveVariantCount}
          />
        </div>
      </div>
    </article>
  );
}

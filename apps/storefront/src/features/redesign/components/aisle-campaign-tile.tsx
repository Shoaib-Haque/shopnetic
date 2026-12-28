import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { PublicCampaignProduct } from '@shopnetic/contracts';
import { DUMMY_MEDIA_PLACEHOLDER, cn } from '@shopnetic/ui';
import { localized } from '@/lib/localized';
import { aisleClassName, resolveAisleColor } from '../aisle-palette';
import { tileImageSizes } from '../tile-image-sizes';
import { AislePrice } from './aisle-price';
import { AisleSafeImage } from './aisle-safe-image';
import { AisleTileKicker, AisleTileRating } from './aisle-tile-parts';
import { AisleWishlistHeart } from './aisle-wishlist-heart';

interface AisleCampaignTileProps {
  product: PublicCampaignProduct;
  locale: string;
  priority?: boolean;
  /** Bar with how much of the deal is taken (plan/49). */
  showClaimed?: boolean;
}

/** One campaign product on its department's colour: the flash row on home and the campaign page. */
export function AisleCampaignTile({
  product,
  locale,
  priority = false,
  showClaimed = false,
}: AisleCampaignTileProps) {
  const t = useTranslations('catalog.card');
  const title = localized(product.titleI18n, locale, product.slug);
  const token = resolveAisleColor({
    colorToken: product.department?.colorToken,
    slug: product.department?.slug,
  });
  const listPriceMinor = product.listPriceMinor;
  const discountPct =
    listPriceMinor !== null && listPriceMinor > product.priceMinor
      ? Math.max(1, Math.round(((listPriceMinor - product.priceMinor) / listPriceMinor) * 100))
      : null;

  return (
    <article
      className={cn(
        'aisle-tile h-full',
        aisleClassName(token),
        product.primaryImageUrl && product.primaryImageIsCutout === false && 'photo-style',
      )}
    >
      {!product.inStock ? (
        <span className="aisle-off">{t('outOfStock')}</span>
      ) : discountPct && !product.campaignSoldOut ? (
        <span className="aisle-off">&minus;{discountPct}%</span>
      ) : null}
      <AisleWishlistHeart
        entry={{
          productId: product.productId,
          slug: product.slug,
          title,
          imageUrl: product.primaryImageUrl,
          priceMinor: product.priceMinor,
          currency: product.currency,
          aisle: token,
          departmentName: product.department?.name ?? null,
          imageIsCutout: product.primaryImageIsCutout ?? null,
          inStock: product.inStock,
        }}
      />
      <div className="aisle-tile-im">
        {product.primaryImageUrl ? (
          <AisleSafeImage
            src={product.primaryImageUrl}
            srcSet={product.primaryImageSrcSet}
            sizes={tileImageSizes()}
            alt={title}
            loading={priority ? 'eager' : 'lazy'}
            fetchPriority={priority ? 'high' : 'auto'}
            className="main-img"
          />
        ) : (
          <img
            src={DUMMY_MEDIA_PLACEHOLDER}
            alt=""
            className="main-img opacity-40"
            loading="lazy"
          />
        )}
      </div>
      <div className="aisle-tile-body flex flex-1 flex-col">
        <AisleTileKicker
          department={
            product.department
              ? localized(product.department.name, locale, product.department.slug)
              : null
          }
          brandName={product.brandName}
          brandSlug={product.brandSlug}
          locale={locale}
        />
        <h3 className="aisle-tile-tt">
          <Link href={`/${locale}/p/${product.slug}`} className="focus-visible:outline-none">
            {title}
          </Link>
        </h3>
        {product.ratingCount > 0 ? (
          <div className="aisle-tile-meta">
            <AisleTileRating average={product.ratingAvg} count={product.ratingCount} />
          </div>
        ) : null}
        {product.campaignSoldOut ? (
          <p className="mt-2 text-[0.78rem] font-semibold">{t('dealSoldOut')}</p>
        ) : null}
        {showClaimed && !product.campaignSoldOut && product.dealClaimedPct !== null ? (
          <div className="mt-2 text-[0.78rem] font-semibold">
            <div className="mb-1 h-1.5 overflow-hidden rounded-full bg-[rgb(13_31_43/0.18)]">
              <div
                className="h-full bg-[#0d1f2b]"
                style={{ width: `${product.dealClaimedPct}%` }}
              />
            </div>
            {t('dealClaimed', { pct: product.dealClaimedPct })}
          </div>
        ) : null}
        <div className="aisle-tile-row">
          <AislePrice
            amountMinor={product.priceMinor}
            compareAtMinor={discountPct ? listPriceMinor : null}
            currency={product.currency}
            locale={locale}
            size="md"
          />
        </div>
      </div>
    </article>
  );
}

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { formatMoney, type SearchDocument } from '@shopnetic/contracts';
import {
  ResponsiveImage,
  DUMMY_MEDIA_PLACEHOLDER,
  PriceTag,
  RatingStars,
  StatusBadge,
  Surface,
  cn,
} from '@shopnetic/ui';
import { ProductMorph } from '../view-transition/product-morph';
import { CampaignCountdown } from '@/features/campaigns/campaign-countdown';

interface ProductCardProps {
  product: SearchDocument;
  locale: string;
  /** LCP hint for the first visible row (plan/28 section 7). */
  priority?: boolean;
  /** On a shop page: show that shop's own offer (price, stock), not the buy-box winner's. */
  shopSlug?: string;
  className?: string;
  /** Morph the image into the PDP gallery (plan/40 section 6.1); unique-per-page grids only. */
  morph?: boolean;
}

/** What a tile shows — built from a search hit or a shop-endpoint product. */
export interface ProductTileData {
  slug: string;
  title: string;
  brandName: string | null;
  brandSlug?: string | null;
  imageUrl: string | null;
  priceMinor: number | null;
  /** Struck-through regular price when on sale. */
  listPriceMinor: number | null;
  currency: string;
  inStock: boolean;
  ratingAvg: number;
  ratingCount: number;
  /** Already-localized line under the price ("3 offers from $25", "Sold by …"). */
  sellerLine: string | null;
  /** C5: the shown seller has a live volume price (plan/34 VP9/VP10). */
  volumeDiscount?: boolean;
  /** plan/51 DG-T58: "Instant download" / "Licence key" badge; absent for physical products. */
  digitalKind?: 'digital_file' | 'digital_key' | null;
  /** Campaign of the shown offer (plan/49); `soldOut`: its price is gone, the own price is shown. */
  campaign?: {
    name: string;
    soldOut: boolean;
    type?: 'event' | 'flash' | null;
    endsAt?: string | null;
    dealClaimedPct?: number | null;
    showClaimedPct?: boolean;
  } | null;
}

interface ProductTileProps {
  data: ProductTileData;
  locale: string;
  priority?: boolean;
  className?: string;
  morph?: boolean;
}

/**
 * Listing/rail product tile (plan/40 section 5.3). Server-rendered (indexable
 * title + price); a full-card overlay link is the primary click target while
 * the brand link stays separately interactive. Hover lift is mouse-only
 * (`Surface interactive`); no press scale on cards (it fights scrolling).
 */
export function ProductTile({
  data,
  locale,
  priority = false,
  className,
  morph = false,
}: ProductTileProps) {
  const t = useTranslations('catalog.card');

  return (
    <Surface
      variant="interactive"
      padding="sm"
      className={cn('group relative flex h-full flex-col', className)}
    >
      <Link
        href={`/${locale}/p/${data.slug}`}
        className="absolute inset-0 z-[1] rounded-card"
        aria-hidden="true"
        tabIndex={-1}
      />
      <div className="relative mb-3 flex aspect-square w-full items-center justify-center overflow-hidden rounded-[calc(var(--radius-card)-4px)] bg-surface-sunken">
        {data.imageUrl ? (
          <ProductMorph slug={data.slug} enabled={morph}>
            <ResponsiveImage
              src={data.imageUrl}
              alt={data.title}
              loading={priority ? 'eager' : 'lazy'}
              fetchPriority={priority ? 'high' : 'auto'}
              sizes="(max-width: 768px) 50vw, (max-width: 1280px) 33vw, 25vw"
              pictureClassName="block h-full w-full"
              className="h-full w-full object-contain p-3 transition-transform duration-slow ease-out-soft motion-safe:pointer-fine:group-hover:scale-[1.03]"
            />
          </ProductMorph>
        ) : (
          <img
            src={DUMMY_MEDIA_PLACEHOLDER}
            alt=""
            className="h-full w-full object-contain p-6 opacity-60"
          />
        )}
        {!data.inStock && (
          <span className="absolute left-2 top-2 z-10">
            <StatusBadge tone="danger">{t('outOfStock')}</StatusBadge>
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1">
        {data.brandName &&
          (data.brandSlug ? (
            // 24px target (WCAG 2.5.8): grows up only, so the one-line title below keeps its spacing.
            <Link
              href={`/${locale}/brands/${data.brandSlug}`}
              className="relative z-10 -mx-1 -mt-2 block w-fit min-w-6 max-w-full self-start truncate px-1 pt-2 text-caption text-muted-foreground hover:text-primary hover:underline focus-visible:underline focus-visible:outline-none"
            >
              <span className="block min-w-0 max-w-full truncate">{data.brandName}</span>
            </Link>
          ) : (
            <p className="truncate text-caption text-muted-foreground">{data.brandName}</p>
          ))}
        <h3 className="line-clamp-2 text-body-sm font-medium text-foreground pointer-fine:group-hover:text-primary pointer-fine:group-hover:underline">
          <Link
            href={`/${locale}/p/${data.slug}`}
            className="relative z-10 block min-h-6 -my-0.5 py-0.5 focus-visible:outline-none"
          >
            {data.title}
          </Link>
        </h3>
        {data.digitalKind ? (
          <StatusBadge tone="neutral" className="w-fit">
            {t(data.digitalKind === 'digital_file' ? 'instantDownload' : 'licenceKey')}
          </StatusBadge>
        ) : null}

        {data.ratingCount > 0 && (
          <RatingStars
            value={data.ratingAvg}
            count={data.ratingCount}
            label={t('rating', { rating: data.ratingAvg.toFixed(1) })}
          />
        )}

        <div className="mt-auto pt-2">
          {data.priceMinor != null ? (
            <PriceTag
              amountMinor={data.priceMinor}
              currency={data.currency}
              compareAtMinor={data.listPriceMinor}
              locale={locale}
              size="sm"
            />
          ) : (
            <span className="text-body-sm text-muted-foreground">{t('unavailable')}</span>
          )}
          {data.campaign ? (
            data.campaign.soldOut ? (
              <p className="mt-1 truncate text-caption text-muted-foreground">{t('dealSoldOut')}</p>
            ) : (
              <div className="mt-1 flex flex-col gap-1">
                <StatusBadge tone="success" className="w-fit max-w-full">
                  <span className="truncate">{data.campaign.name}</span>
                </StatusBadge>
                {data.campaign.type && data.campaign.endsAt ? (
                  <CampaignCountdown
                    targetAt={data.campaign.endsAt}
                    type={data.campaign.type}
                    refreshOnZero={false}
                    locale={locale}
                  />
                ) : null}
                {data.campaign.showClaimedPct &&
                data.campaign.dealClaimedPct !== null &&
                data.campaign.dealClaimedPct !== undefined ? (
                  <div className="space-y-0.5">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-primary"
                        style={{ width: `${data.campaign.dealClaimedPct}%` }}
                      />
                    </div>
                    <p className="text-caption text-muted-foreground">
                      {t('dealClaimed', { pct: data.campaign.dealClaimedPct })}
                    </p>
                  </div>
                ) : null}
              </div>
            )
          ) : null}
          {data.sellerLine && (
            <p className="mt-1 truncate text-caption text-muted-foreground">{data.sellerLine}</p>
          )}
          {data.volumeDiscount ? (
            <p className="mt-1 truncate text-caption font-semibold text-success">
              {t('volumeDiscount')}
            </p>
          ) : null}
        </div>
      </div>
    </Surface>
  );
}

/** A search hit as a tile. With `shopSlug`, that shop's offer replaces the buy box. */
export function ProductCard({
  product,
  locale,
  priority = false,
  shopSlug,
  className,
  morph = false,
}: ProductCardProps) {
  const t = useTranslations('catalog.card');

  const shopOffer = shopSlug
    ? product.sellerOffers.find((o) => o.sellerSlug === shopSlug)
    : undefined;
  const campaignName = shopOffer ? shopOffer.campaignName : product.buyBoxCampaignName;
  const campaignSoldOut = shopOffer ? shopOffer.campaignSoldOut : product.buyBoxCampaignSoldOut;
  const campaignType = shopOffer ? shopOffer.campaignType : product.buyBoxCampaignType;
  const campaignEndsAt = shopOffer ? shopOffer.campaignEndsAt : product.buyBoxCampaignEndsAt;
  const hasRange = product.priceRangeMinor.max > product.priceRangeMinor.min;
  const sellerLine = shopOffer
    ? null
    : product.sellerCount > 1
      ? hasRange
        ? t('offersFrom', {
            count: product.sellerCount,
            price: formatMoney(product.priceRangeMinor.min, product.buyBoxCurrency, locale),
          })
        : t('offers', { count: product.sellerCount })
      : product.buyBoxWinningSellerName
        ? t('soldBy', { seller: product.buyBoxWinningSellerName })
        : null;

  return (
    <ProductTile
      locale={locale}
      priority={priority}
      morph={morph}
      {...(className ? { className } : {})}
      data={{
        slug: product.slug,
        title: product.title,
        brandName: product.brandName,
        brandSlug: product.brandSlug,
        imageUrl: product.primaryImageUrl,
        priceMinor:
          shopOffer?.priceMinor ??
          product.buyBoxPriceMinor ??
          (product.priceRangeMinor.min > 0 ? product.priceRangeMinor.min : null),
        listPriceMinor: shopOffer ? shopOffer.listPriceMinor : product.buyBoxListPriceMinor,
        campaign: campaignName
          ? {
              name: campaignName,
              soldOut: campaignSoldOut,
              type: campaignType ?? null,
              endsAt: campaignEndsAt ?? null,
            }
          : null,
        currency: shopOffer?.currency ?? product.buyBoxCurrency,
        inStock: shopOffer ? shopOffer.inStock : product.inStock,
        ratingAvg: product.ratingAvg,
        ratingCount: product.ratingCount,
        sellerLine,
        digitalKind: product.productKind === 'physical' ? null : product.productKind,
        // C5: on a shop page that shop's volume price, else the buy-box seller's (VP10).
        volumeDiscount: shopSlug
          ? (shopOffer?.volumeMaxBps ?? null) !== null
          : product.buyBoxVolumeMaxBps !== null,
      }}
    />
  );
}

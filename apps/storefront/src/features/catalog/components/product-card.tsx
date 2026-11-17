import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { formatMoney, type SearchDocument } from '@shopnetic/contracts';
import {
  ResponsiveImage,
  DUMMY_MEDIA_PLACEHOLDER,
  PriceTag,
  RatingStars,
  StatusBadge,
  cn,
} from '@shopnetic/ui';

interface ProductCardProps {
  product: SearchDocument;
  locale: string;
  /** LCP hint for the first visible row (plan/28 section 7). */
  priority?: boolean;
  className?: string;
}

/**
 * Listing/rail product tile. Server-rendered (indexable title + price); the
 * whole tile is one link so there are no nested interactive targets.
 */
export function ProductCard({ product, locale, priority = false, className }: ProductCardProps) {
  const t = useTranslations('catalog.card');

  const priceMinor =
    product.buyBoxPriceMinor ??
    (product.priceRangeMinor.min > 0 ? product.priceRangeMinor.min : null);
  const hasRange = product.priceRangeMinor.max > product.priceRangeMinor.min;

  return (
    <Link
      href={`/${locale}/p/${product.slug}`}
      className={cn(
        'group flex h-full flex-col rounded-md bg-background p-3 ring-1 ring-border/70 transition-shadow duration-200 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <div className="relative mb-3 flex aspect-square w-full items-center justify-center overflow-hidden rounded bg-muted/40">
        {product.primaryImageUrl ? (
          <ResponsiveImage
            src={product.primaryImageUrl}
            alt={product.title}
            loading={priority ? 'eager' : 'lazy'}
            fetchPriority={priority ? 'high' : 'auto'}
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 20vw"
            className="h-full w-full object-contain p-2 transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <img
            src={DUMMY_MEDIA_PLACEHOLDER}
            alt=""
            className="h-full w-full object-contain p-6 opacity-60"
          />
        )}
        {!product.inStock && (
          <span className="absolute left-2 top-2">
            <StatusBadge tone="danger">{t('outOfStock')}</StatusBadge>
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1">
        {product.brandName && (
          <p className="truncate text-xs text-muted-foreground">{product.brandName}</p>
        )}
        <h3 className="line-clamp-2 text-sm leading-snug text-foreground group-hover:text-primary group-hover:underline">
          {product.title}
        </h3>

        {product.ratingCount > 0 && (
          <RatingStars
            value={product.ratingAvg}
            count={product.ratingCount}
            label={t('rating', { rating: product.ratingAvg.toFixed(1) })}
          />
        )}

        <div className="mt-auto pt-2">
          {priceMinor != null ? (
            <PriceTag
              amountMinor={priceMinor}
              currency={product.buyBoxCurrency}
              locale={locale}
              size="sm"
            />
          ) : (
            <span className="text-sm text-muted-foreground">{t('unavailable')}</span>
          )}

          {product.sellerCount > 1 ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {hasRange
                ? t('offersFrom', {
                    count: product.sellerCount,
                    price: formatMoney(product.priceRangeMinor.min, product.buyBoxCurrency, locale),
                  })
                : t('offers', { count: product.sellerCount })}
            </p>
          ) : product.buyBoxWinningSellerName ? (
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {t('soldBy', { seller: product.buyBoxWinningSellerName })}
            </p>
          ) : null}
        </div>
      </div>
    </Link>
  );
}

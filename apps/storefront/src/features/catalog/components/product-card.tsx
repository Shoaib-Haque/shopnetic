import * as React from 'react';
import Link from 'next/link';
import type { SearchDocument } from '@shopnetic/contracts';
import { formatMoney } from '@shopnetic/contracts';
import { ResponsiveImage, DUMMY_MEDIA_PLACEHOLDER, StatusBadge } from '@shopnetic/ui';

interface ProductCardProps {
  product: SearchDocument;
  locale: string;
}

export function ProductCard({ product, locale }: ProductCardProps) {
  const priceDisplay =
    product.buyBoxPriceMinor != null
      ? formatMoney(product.buyBoxPriceMinor, product.buyBoxCurrency)
      : product.priceRangeMinor.min > 0
        ? formatMoney(product.priceRangeMinor.min, product.buyBoxCurrency)
        : null;

  return (
    <Link
      href={`/${locale}/p/${product.slug}`}
      className="group flex flex-col rounded-xl border bg-card p-3 shadow-sm transition-all hover:shadow-md hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-muted/40 mb-3 flex items-center justify-center">
        {product.primaryImageUrl ? (
          <ResponsiveImage
            src={product.primaryImageUrl}
            alt={product.title}
            className="h-full w-full object-contain p-2 transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <img
            src={DUMMY_MEDIA_PLACEHOLDER}
            alt={product.title}
            className="h-full w-full object-contain opacity-60 p-4"
          />
        )}
        {!product.inStock && (
          <div className="absolute top-2 right-2">
            <StatusBadge tone="danger">Out of stock</StatusBadge>
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col justify-between">
        <div>
          {product.brandName && (
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate mb-0.5">
              {product.brandName}
            </p>
          )}
          <h3 className="text-sm font-medium line-clamp-2 group-hover:text-primary transition-colors">
            {product.title}
          </h3>
        </div>

        <div className="mt-3 pt-2 border-t border-border/50 flex items-baseline justify-between gap-2">
          {priceDisplay ? (
            <span className="text-base font-bold text-foreground">{priceDisplay}</span>
          ) : (
            <span className="text-xs text-muted-foreground">See details</span>
          )}

          {product.sellerCount > 1 ? (
            <span className="text-[11px] font-medium text-muted-foreground">
              {product.sellerCount} offers
            </span>
          ) : product.buyBoxWinningSellerName ? (
            <span className="text-[11px] text-muted-foreground truncate max-w-[100px]">
              {product.buyBoxWinningSellerName}
            </span>
          ) : null}
        </div>
      </div>
    </Link>
  );
}

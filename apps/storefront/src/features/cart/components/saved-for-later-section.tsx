'use client';

import { useTranslations } from 'next-intl';
import { Bookmark, ShoppingCart, Trash2 } from 'lucide-react';
import { formatMoney, type SavedItem } from '@shopnetic/contracts';
import { Button } from '@shopnetic/ui';
import { localized } from '@/lib/localized';
import { ProductMedia } from '@/components/product-media';

interface SavedForLaterSectionProps {
  savedItems: SavedItem[];
  locale: string;
  onMoveToCart: (id: string) => Promise<void>;
  onRemoveSaved: (id: string) => Promise<void>;
  isBusy?: boolean;
}

export function SavedForLaterSection({
  savedItems,
  locale,
  onMoveToCart,
  onRemoveSaved,
  isBusy = false,
}: SavedForLaterSectionProps) {
  const t = useTranslations('cart.savedForLater');

  if (savedItems.length === 0) {
    return null;
  }

  return (
    <div className="rounded-card bg-surface p-4 shadow-1 md:p-6">
      <div className="flex items-center gap-2 border-b border-border pb-3">
        <Bookmark className="h-4 w-4 text-primary" />
        <h2 className="text-h3 text-foreground">{t('title', { count: savedItems.length })}</h2>
      </div>

      <div className="mt-3 divide-y divide-border">
        {savedItems.map((item) => {
          const productTitle = localized(item.snapshot.productTitle, locale, 'Product');

          return (
            <div
              key={item.id}
              className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-center gap-3">
                <div className="relative size-16 shrink-0 overflow-hidden rounded-control bg-surface-sunken">
                  <ProductMedia
                    fileKey={item.snapshot.mediaStorageKey}
                    alt={productTitle}
                    className="h-full w-full object-contain p-1"
                  />
                </div>
                <div>
                  <h3 className="line-clamp-1 text-body-sm font-medium text-foreground">
                    {productTitle}
                  </h3>
                  {item.snapshot.variantTitle ? (
                    <p className="text-caption text-muted-foreground">
                      {item.snapshot.variantTitle}
                    </p>
                  ) : null}
                  <div className="mt-1 text-body-sm font-semibold tabular-nums text-foreground">
                    {formatMoney(item.savedPriceMinor, 'USD', locale)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="inline-flex h-11 min-h-[44px] items-center gap-1.5 px-3.5"
                  onClick={() => onMoveToCart(item.id)}
                  disabled={isBusy}
                >
                  <ShoppingCart className="h-4 w-4" />
                  {t('moveToCart')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="inline-flex h-11 min-h-[44px] items-center px-3 text-muted-foreground hover:text-destructive"
                  onClick={() => onRemoveSaved(item.id)}
                  disabled={isBusy}
                  aria-label={t('removeLabel')}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

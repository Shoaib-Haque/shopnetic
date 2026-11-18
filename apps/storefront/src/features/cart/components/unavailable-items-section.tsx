'use client';

import { useTranslations } from 'next-intl';
import { AlertCircle, Bookmark, Trash2 } from 'lucide-react';
import { formatMoney, type CartLineItem } from '@shopnetic/contracts';
import { Button, StatusBadge } from '@shopnetic/ui';
import { localized } from '@/lib/localized';
import { ProductMedia } from '@/components/product-media';

interface UnavailableItemsSectionProps {
  items: CartLineItem[];
  locale: string;
  onRemove: (id: string) => void;
  onSaveForLater: (id: string) => Promise<void>;
  isBusy?: boolean;
}

export function UnavailableItemsSection({
  items,
  locale,
  onRemove,
  onSaveForLater,
  isBusy = false,
}: UnavailableItemsSectionProps) {
  const t = useTranslations('cart.unavailable');
  const tLine = useTranslations('cart.line');
  const tAlerts = useTranslations('cart.alerts');

  if (items.length === 0) {
    return null;
  }

  const getReasonMessage = (item: CartLineItem): string => {
    const alert = item.alerts.find(
      (a) => a.severity === 'blocking' || a.changeType === 'out_of_stock',
    );
    if (!alert) return tAlerts('outOfStock');
    switch (alert.changeType) {
      case 'out_of_stock':
        return tAlerts('outOfStock');
      case 'listing_paused':
        return tAlerts('listingPaused');
      case 'listing_removed':
        return tAlerts('listingRemoved');
      case 'seller_suspended':
        return tAlerts('sellerSuspended');
      default:
        return tAlerts('outOfStock');
    }
  };

  return (
    <div className="mt-8 rounded-lg border border-border bg-muted/40 p-4 shadow-2xs sm:p-5">
      <div className="flex items-center gap-2 border-b border-border pb-3">
        <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
        <h2 className="text-sm font-bold text-foreground">
          {t('title')} ({items.length})
        </h2>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{t('explanation')}</p>

      <div className="mt-3 divide-y divide-border">
        {items.map((item) => {
          const productTitle = localized(item.snapshot.productTitle, locale, 'Product');
          const reason = getReasonMessage(item);

          return (
            <div
              key={item.id}
              className="flex flex-col gap-3 py-3 opacity-70 grayscale-30 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-center gap-3">
                <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md border bg-muted">
                  <ProductMedia
                    fileKey={item.snapshot.mediaStorageKey}
                    alt={productTitle}
                    className="h-full w-full object-cover"
                  />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-foreground line-clamp-1">
                    {productTitle}
                  </h3>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2">
                    <StatusBadge tone="danger">{t('badge')}</StatusBadge>
                    <span className="text-xs text-destructive font-medium">{reason}</span>
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {formatMoney(item.unitPriceMinor, item.currency, locale)} ·{' '}
                    {t('qtyLabel', { count: item.qty })}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-11 min-h-[44px] px-3.5 text-xs inline-flex items-center"
                  onClick={() => onSaveForLater(item.id)}
                  disabled={isBusy}
                >
                  <Bookmark className="mr-1 h-3.5 w-3.5" />
                  {tLine('saveForLater')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-11 min-h-[44px] px-3.5 text-xs text-destructive hover:bg-destructive/10 inline-flex items-center"
                  onClick={() => onRemove(item.id)}
                  disabled={isBusy}
                >
                  <Trash2 className="mr-1 h-3.5 w-3.5" />
                  {tLine('remove')}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

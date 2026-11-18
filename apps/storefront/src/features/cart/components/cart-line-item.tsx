'use client';

import { useTranslations } from 'next-intl';
import { Minus, Plus, Trash2, Bookmark, AlertTriangle, TrendingDown } from 'lucide-react';
import { formatMoney, type CartLineItem as CartLineItemType } from '@shopnetic/contracts';
import { Button, StatusBadge } from '@shopnetic/ui';
import { localized } from '@/lib/localized';
import { ProductMedia } from '@/components/product-media';

interface CartLineItemProps {
  item: CartLineItemType;
  locale: string;
  onUpdateQty: (id: string, qty: number, expectedUpdatedAt: string) => Promise<void>;
  onRemove: (id: string) => void;
  onSaveForLater: (id: string) => Promise<void>;
  onAcknowledgeAlert: (alertId: string) => Promise<void>;
  isBusy?: boolean;
}

export function CartLineItem({
  item,
  locale,
  onUpdateQty,
  onRemove,
  onSaveForLater,
  onAcknowledgeAlert,
  isBusy = false,
}: CartLineItemProps) {
  const t = useTranslations('cart.line');
  const tAlerts = useTranslations('cart.alerts');

  const { snapshot } = item;
  const productTitle = localized(snapshot.productTitle, locale, 'Product');

  // Check for open price decrease alert (was $X)
  const priceDropAlert = item.alerts.find(
    (a) => a.changeType === 'price_decreased' && !a.acknowledgedAt,
  );
  const oldPriceMinor = (priceDropAlert?.oldValue as { oldPriceMinor?: number } | undefined)
    ?.oldPriceMinor;

  // Check for open price increase alert (action required)
  const priceRiseAlert = item.alerts.find(
    (a) => a.changeType === 'price_increased' && !a.acknowledgedAt,
  );
  const riseOldPrice = (priceRiseAlert?.oldValue as { oldPriceMinor?: number } | undefined)
    ?.oldPriceMinor;
  const riseNewPrice = (priceRiseAlert?.newValue as { newPriceMinor?: number } | undefined)
    ?.newPriceMinor;

  // Check for qty reduced alert
  const qtyReducedAlert = item.alerts.find(
    (a) => a.changeType === 'qty_reduced' && !a.acknowledgedAt,
  );

  const canDecrease = item.qty > item.minQty && !isBusy;
  const canIncrease = item.qty < item.maxQty && !isBusy;

  return (
    <div
      id={`cart-item-${item.id}`}
      className="flex flex-col gap-3 py-4 border-b border-border last:border-none"
    >
      <div className="flex gap-4">
        {/* Media Thumbnail */}
        <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-md border bg-muted">
          <ProductMedia
            fileKey={snapshot.mediaStorageKey}
            alt={productTitle}
            className="h-full w-full object-cover"
          />
        </div>

        {/* Item Details */}
        <div className="flex flex-1 flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground line-clamp-2">{productTitle}</h3>
              <div className="text-right">
                <div className="text-sm font-bold text-foreground">
                  {formatMoney(item.unitPriceMinor, item.currency, locale)}
                </div>
                {priceDropAlert && oldPriceMinor != null && oldPriceMinor > item.unitPriceMinor ? (
                  <div className="flex items-center justify-end gap-1 text-xs text-muted-foreground">
                    <TrendingDown className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                    <span className="line-through">
                      {formatMoney(oldPriceMinor, item.currency, locale)}
                    </span>
                  </div>
                ) : null}
              </div>
            </div>

            {snapshot.variantTitle ? (
              <p className="mt-0.5 text-xs text-muted-foreground">{snapshot.variantTitle}</p>
            ) : null}

            {snapshot.condition && snapshot.condition !== 'new' ? (
              <div className="mt-1">
                <StatusBadge tone="neutral">
                  {t('condition', { condition: snapshot.condition.replace(/_/g, ' ') })}
                </StatusBadge>
              </div>
            ) : null}
          </div>

          {/* Stepper + Actions */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            {/* Quantity Stepper */}
            <div className="flex items-center rounded-md border border-input bg-background shadow-xs">
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                onClick={() => onUpdateQty(item.id, item.qty - 1, item.updatedAt)}
                disabled={!canDecrease}
                aria-label={t('decreaseQty')}
              >
                <Minus className="h-3.5 w-3.5" />
              </Button>
              <span
                className="w-8 text-center text-xs font-semibold tabular-nums"
                aria-label={`${t('quantity')}: ${item.qty}`}
              >
                {item.qty}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                onClick={() => onUpdateQty(item.id, item.qty + 1, item.updatedAt)}
                disabled={!canIncrease}
                aria-label={t('increaseQty')}
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </div>

            {/* Quick Actions */}
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                className="h-8 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => onSaveForLater(item.id)}
                disabled={isBusy}
              >
                <Bookmark className="mr-1 h-3.5 w-3.5" />
                {t('saveForLater')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 text-xs text-muted-foreground hover:text-destructive"
                onClick={() => onRemove(item.id)}
                disabled={isBusy}
              >
                <Trash2 className="mr-1 h-3.5 w-3.5" />
                {t('remove')}
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Action-required Price Increase Alert */}
      {priceRiseAlert && riseOldPrice != null && riseNewPrice != null ? (
        <div
          role="alert"
          className="mt-2 flex flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-foreground sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              {tAlerts('priceIncreased', {
                oldPrice: formatMoney(riseOldPrice, item.currency, locale),
                newPrice: formatMoney(riseNewPrice, item.currency, locale),
              })}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => onAcknowledgeAlert(priceRiseAlert.id)}
              disabled={isBusy}
            >
              {tAlerts('acceptNewPrice')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs text-destructive"
              onClick={() => onRemove(item.id)}
              disabled={isBusy}
            >
              {t('remove')}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Info Qty Reduced Alert */}
      {qtyReducedAlert ? (
        <div className="mt-1 text-xs text-amber-600 dark:text-amber-400">
          {tAlerts('qtyReduced', { count: item.qty })}
        </div>
      ) : null}
    </div>
  );
}

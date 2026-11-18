'use client';

import { useState, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { Minus, Plus, Trash2, Bookmark, AlertTriangle, TrendingDown } from 'lucide-react';
import {
  formatMoney,
  priceChangedAlertPayloadSchema,
  type CartLineItem as CartLineItemType,
} from '@shopnetic/contracts';
import { Button, Spinner, StatusBadge } from '@shopnetic/ui';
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
  /** A request for this line is in flight. */
  isSaving?: boolean;
}

export function CartLineItem({
  item,
  locale,
  onUpdateQty,
  onRemove,
  onSaveForLater,
  onAcknowledgeAlert,
  isBusy = false,
  isSaving = false,
}: CartLineItemProps) {
  const t = useTranslations('cart.line');
  const tAlerts = useTranslations('cart.alerts');
  const tConditions = useTranslations('cart.conditions');

  const { snapshot } = item;
  const productTitle = localized(snapshot.productTitle, locale, 'Product');

  // Debounced optimistic quantity state (P10)
  const [localQty, setLocalQty] = useState(item.qty);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Follow the server value, but not while the user is mid-change (pending debounce or save).
  useEffect(() => {
    if (!isSaving && !debounceTimerRef.current) setLocalQty(item.qty);
  }, [item.qty, isSaving]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  const changeQty = (delta: number) => {
    const next = Math.max(item.minQty, Math.min(item.maxQty, localQty + delta));
    if (next === localQty) return;
    setLocalQty(next);

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void onUpdateQty(item.id, next, item.updatedAt);
    }, 400);
  };

  // Check for open price decrease alert (was $X) - parsed with Zod without casts (P14)
  const priceDropAlert = item.alerts.find(
    (a) => a.changeType === 'price_decreased' && !a.acknowledgedAt,
  );
  const oldPriceMinor = priceChangedAlertPayloadSchema.safeParse(priceDropAlert?.oldValue).data
    ?.oldPriceMinor;

  // Check for open price increase alert (action required) - parsed with Zod without casts (P14)
  const priceRiseAlert = item.alerts.find(
    (a) => a.changeType === 'price_increased' && !a.acknowledgedAt,
  );
  const riseOldPrice = priceChangedAlertPayloadSchema.safeParse(priceRiseAlert?.oldValue).data
    ?.oldPriceMinor;
  const riseNewPrice = priceChangedAlertPayloadSchema.safeParse(priceRiseAlert?.newValue).data
    ?.newPriceMinor;

  // Check for qty reduced alert
  const qtyReducedAlert = item.alerts.find(
    (a) => a.changeType === 'qty_reduced' && !a.acknowledgedAt,
  );

  const canDecrease = localQty > item.minQty && !isBusy;
  const canIncrease = localQty < item.maxQty && !isBusy;

  // Localized condition label (P8)
  const conditionKey = snapshot.condition;
  const conditionLabel = conditionKey
    ? tConditions.has(conditionKey)
      ? tConditions(conditionKey)
      : conditionKey
    : '';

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
                  {t('condition', { condition: conditionLabel })}
                </StatusBadge>
              </div>
            ) : null}
          </div>

          {/* Stepper + Actions (P5: all tap targets >= 44px) */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            {/* Quantity Stepper */}
            <div className="flex items-center rounded-md border border-input bg-background shadow-xs">
              <Button
                variant="ghost"
                size="sm"
                className="h-11 w-11 min-w-[44px] min-h-[44px] p-0 flex items-center justify-center"
                onClick={() => changeQty(-1)}
                disabled={!canDecrease}
                aria-label={t('decreaseQty')}
              >
                <Minus className="h-4 w-4" />
              </Button>
              <span
                className="flex w-10 items-center justify-center text-sm font-semibold tabular-nums"
                aria-label={`${t('quantity')}: ${localQty}`}
                aria-busy={isSaving}
              >
                {isSaving ? <Spinner label={t('updating')} /> : localQty}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-11 w-11 min-w-[44px] min-h-[44px] p-0 flex items-center justify-center"
                onClick={() => changeQty(1)}
                disabled={!canIncrease}
                aria-label={t('increaseQty')}
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>

            {/* Quick Actions (P5: >= 44px hit targets) */}
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                className="h-11 min-h-[44px] px-3 text-xs sm:text-sm text-muted-foreground hover:text-foreground inline-flex items-center"
                onClick={() => onSaveForLater(item.id)}
                disabled={isBusy}
              >
                <Bookmark className="mr-1.5 h-4 w-4" />
                {t('saveForLater')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-11 min-h-[44px] px-3 text-xs sm:text-sm text-muted-foreground hover:text-destructive inline-flex items-center"
                onClick={() => onRemove(item.id)}
                disabled={isBusy}
              >
                <Trash2 className="mr-1.5 h-4 w-4" />
                {t('remove')}
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Action-required Price Increase Alert (P5: >= 44px tap targets) */}
      {priceRiseAlert && riseOldPrice != null && riseNewPrice != null ? (
        <div
          role="alert"
          className="mt-2 flex flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground sm:flex-row sm:items-center sm:justify-between"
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
              className="h-11 min-h-[44px] px-4 text-xs font-semibold"
              onClick={() => onAcknowledgeAlert(priceRiseAlert.id)}
              disabled={isBusy}
            >
              {tAlerts('acceptNewPrice')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-11 min-h-[44px] px-4 text-xs text-destructive hover:bg-destructive/10"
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
          {tAlerts('qtyReduced', { count: localQty })}
        </div>
      ) : null}
    </div>
  );
}

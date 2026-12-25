'use client';

import { useState, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { Minus, Plus, Trash2, Bookmark, AlertTriangle, TrendingDown } from 'lucide-react';
import {
  dealNeedsLowerQty,
  formatMoney,
  priceChangedAlertPayloadSchema,
  type CartLineItem as CartLineItemType,
  type VolumeNudgeView,
} from '@shopnetic/contracts';
import { Button, PriceTag, StatusBadge, cn } from '@shopnetic/ui';
import { localized } from '@/lib/localized';
import { ProductMedia } from '@/components/product-media';
import { DealLineNote } from './deal-banner';
import { VolumeNudge, VolumePriceNote } from './volume-price-note';
import { linePictureClass } from '@/features/redesign/aisle-palette';
import { LineDepartment } from '@/features/redesign/components/line-department';

interface CartLineItemProps {
  item: CartLineItemType;
  locale: string;
  onUpdateQty: (id: string, qty: number, expectedUpdatedAt: string) => Promise<void>;
  /** Called on every click, before the debounce: the parent shows the new totals at once (plan/40 section 6.2). */
  onPreviewQty?: ((id: string, qty: number) => void) | undefined;
  onRemove: (id: string) => void;
  onSaveForLater: (id: string) => Promise<void>;
  onAcknowledgeAlert: (alertId: string) => Promise<void>;
  isBusy?: boolean;
  /** A request for this line is in flight. */
  isSaving?: boolean;
  /** C5: the volume nudge of this product, on its first line (VP9). */
  volumeNudge?: VolumeNudgeView | undefined;
}

export function CartLineItem({
  item,
  locale,
  onUpdateQty,
  onPreviewQty,
  onRemove,
  onSaveForLater,
  onAcknowledgeAlert,
  isBusy = false,
  isSaving = false,
  volumeNudge,
}: CartLineItemProps) {
  const t = useTranslations('cart.line');
  const tCampaign = useTranslations('cart.campaign');
  const dealMessage = (line: CartLineItemType): string => {
    if (line.campaignIssue === 'insufficient_units') {
      return tCampaign('onlyLeft', { count: line.campaignUnitsLeft ?? 0 });
    }
    if (line.campaignIssue === 'buyer_limit') {
      return dealNeedsLowerQty(line)
        ? tCampaign('canBuy', { count: (line.campaignBuyerLimit ?? 0) - line.campaignBuyerBought })
        : tCampaign('limitUsed');
    }
    return tCampaign('soldOut');
  };
  const tAlerts = useTranslations('cart.alerts');
  const tConditions = useTranslations('cart.conditions');

  const { snapshot } = item;
  const productTitle = localized(snapshot.productTitle, locale, 'Product');

  // Debounced optimistic quantity state (P10)
  const [localQty, setLocalQty] = useState(item.qty);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  // Keep fresh item reference and update handler so timer reads latest updatedAt and isOffline state (M1, L1)
  const itemRef = useRef(item);
  const onUpdateQtyRef = useRef(onUpdateQty);
  useEffect(() => {
    itemRef.current = item;
    onUpdateQtyRef.current = onUpdateQty;
  });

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
    onPreviewQty?.(item.id, next);

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void onUpdateQtyRef.current(item.id, next, itemRef.current.updatedAt);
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
  const isLineBusy = isBusy || isSaving;

  // Localized condition label (P8)
  const conditionKey = snapshot.condition;
  const conditionLabel = conditionKey
    ? tConditions.has(conditionKey)
      ? tConditions(conditionKey)
      : conditionKey
    : '';

  const actionBtn =
    'h-11 px-2 text-body-sm font-medium text-muted-foreground hover:bg-transparent hover:underline';

  return (
    <div id={`cart-item-${item.id}`} className="flex flex-col gap-3 py-4">
      <div className="flex gap-3 sm:gap-4">
        {/* Image well: 72px at 390, 96px from sm (plan/40 section 5.5). */}
        <div
          className={cn(
            linePictureClass(item.department),
            'relative size-[4.5rem] shrink-0 overflow-hidden rounded-control bg-surface-sunken sm:size-24',
          )}
        >
          <ProductMedia
            fileKey={snapshot.mediaStorageKey}
            alt={productTitle}
            className="h-full w-full object-contain p-1.5"
          />
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <LineDepartment department={item.department} locale={locale} />
              <h3 className="line-clamp-2 text-body-sm font-medium text-foreground">
                {productTitle}
              </h3>
              {snapshot.variantTitle ? (
                <p className="mt-0.5 text-caption text-muted-foreground">{snapshot.variantTitle}</p>
              ) : null}
              <p className="mt-0.5 text-caption text-muted-foreground">
                {item.campaignEntryId && item.listUnitPriceMinor !== null ? (
                  <>
                    <span className="font-semibold text-foreground">
                      {formatMoney(item.unitPriceMinor, item.currency, locale)}
                    </span>
                    <span className="ml-1.5 line-through">
                      {formatMoney(item.listUnitPriceMinor, item.currency, locale)}
                    </span>
                  </>
                ) : (
                  formatMoney(item.unitPriceMinor, item.currency, locale)
                )}
                {!item.campaignEntryId &&
                priceDropAlert &&
                oldPriceMinor != null &&
                oldPriceMinor > item.unitPriceMinor ? (
                  <span className="ml-1.5 inline-flex items-center gap-1">
                    <TrendingDown className="size-3 text-success" aria-hidden="true" />
                    <span className="line-through">
                      {formatMoney(oldPriceMinor, item.currency, locale)}
                    </span>
                  </span>
                ) : null}
              </p>
              {item.campaignEntryId && item.campaignName ? (
                <div className="mt-0.5 space-y-0.5">
                  <p className="text-caption font-medium text-primary">{item.campaignName}</p>
                  {item.campaignDealClaimedPct !== null &&
                  item.campaignDealClaimedPct !== undefined &&
                  !item.campaignIssue ? (
                    <p className="text-caption text-muted-foreground">
                      {tCampaign('claimed', { pct: item.campaignDealClaimedPct })}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {item.campaignIssue ? (
                <p
                  className={cn(
                    'mt-0.5 text-caption font-semibold',
                    dealNeedsLowerQty(item) ? 'text-destructive' : 'text-muted-foreground',
                  )}
                >
                  {dealMessage(item)}
                </p>
              ) : null}
              {/* C5: the volume price set the unit price (VP9). */}
              <VolumePriceNote
                volumeBps={item.volumeBps}
                listUnitPriceMinor={item.listUnitPriceMinor}
                locale={locale}
                currency={item.currency}
              />
              {snapshot.condition && snapshot.condition !== 'new' ? (
                <div className="mt-1">
                  <StatusBadge tone="neutral">
                    {t('condition', { condition: conditionLabel })}
                  </StatusBadge>
                </div>
              ) : null}
            </div>
            {/* Line total updates with the stepper, before the server answers (plan/40 section 6.2). */}
            <div className="flex shrink-0 flex-col items-end gap-0.5">
              <PriceTag
                amountMinor={Math.max(0, item.unitPriceMinor * localQty - item.dealDiscountMinor)}
                currency={item.currency}
                locale={locale}
                size="md"
              />
              {/* C4: the get line shows its deal saving (BG13). */}
              <DealLineNote
                dealDiscountMinor={item.dealDiscountMinor}
                lineTotalMinor={item.unitPriceMinor * localQty}
                locale={locale}
                currency={item.currency}
              />
            </div>
          </div>

          {/* Stepper + text actions (all targets 44px) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center rounded-control border border-input bg-surface">
              <Button
                variant="ghost"
                size="sm"
                className="flex size-11 min-h-[44px] min-w-[44px] items-center justify-center p-0"
                onClick={() => changeQty(-1)}
                disabled={!canDecrease}
                aria-label={t('decreaseQty')}
              >
                <Minus className="size-4" />
              </Button>
              <span
                className="flex w-10 items-center justify-center text-body-sm font-semibold tabular-nums"
                aria-label={`${t('quantity')}: ${localQty}`}
                aria-busy={isSaving}
              >
                {localQty}
                {isSaving && (
                  <span role="status" className="sr-only">
                    {t('updating')}
                  </span>
                )}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="flex size-11 min-h-[44px] min-w-[44px] items-center justify-center p-0"
                onClick={() => changeQty(1)}
                disabled={!canIncrease}
                aria-label={t('increaseQty')}
              >
                <Plus className="size-4" />
              </Button>
            </div>

            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                className={`${actionBtn} min-h-[44px] hover:text-foreground`}
                onClick={() => onSaveForLater(item.id)}
                disabled={isLineBusy}
              >
                <Bookmark className="mr-1 size-4" aria-hidden="true" />
                {t('saveForLater')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className={`${actionBtn} min-h-[44px] hover:text-destructive`}
                onClick={() => onRemove(item.id)}
                disabled={isLineBusy}
              >
                <Trash2 className="mr-1 size-4" aria-hidden="true" />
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
          className="mt-1 flex flex-col gap-2 rounded-control bg-warning-muted p-3 text-body-sm text-foreground sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden="true" />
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
              className="h-11 min-h-[44px] px-4 font-semibold"
              onClick={() => onAcknowledgeAlert(priceRiseAlert.id)}
              disabled={isBusy}
            >
              {tAlerts('acceptNewPrice')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-11 min-h-[44px] px-4 text-destructive hover:bg-transparent hover:underline"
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
        <div className="text-caption text-warning">
          {tAlerts('qtyReduced', { count: localQty })}
        </div>
      ) : null}

      {/* C5: next volume break of this product (VP9). */}
      {volumeNudge ? <VolumeNudge nudge={volumeNudge} /> : null}
    </div>
  );
}

'use client';

import { useTranslations } from 'next-intl';
import {
  formatMoney,
  type AppliedSpendTierView,
  type SpendTierNudgeView,
} from '@shopnetic/contracts';

export interface SpendTierBannerListProps {
  applied: readonly AppliedSpendTierView[];
  nudges: readonly SpendTierNudgeView[];
  locale: string;
  currency?: string;
  /** Total items subtotal (for platform nudges) to detect excluded sale items. */
  totalSubtotalMinor?: number;
  /** Per-seller items subtotal (for seller nudges) to detect excluded sale items. */
  subtotalBySeller?: ReadonlyMap<string, number>;
  /** Tier IDs that already reached a lower step (used when applied banners are shown elsewhere). */
  reachedTierIds?: readonly string[];
}

export function SpendTierBannerList({
  applied,
  nudges,
  locale,
  currency = 'USD',
  totalSubtotalMinor,
  subtotalBySeller,
  reachedTierIds,
}: SpendTierBannerListProps) {
  const t = useTranslations('cart.spendTiers');

  if (applied.length === 0 && nudges.length === 0) return null;

  const reachedSet = new Set<string>([...applied.map((a) => a.tierId), ...(reachedTierIds ?? [])]);

  return (
    <div className="space-y-2">
      {applied.map((tier) => (
        <div
          key={`applied-${tier.tierId}`}
          className="rounded-control border border-success/40 bg-success-muted px-3 py-2 text-caption font-semibold text-success"
        >
          {t('reached', {
            save: formatMoney(tier.discountMinor, currency, locale),
            name: tier.name,
          })}
        </div>
      ))}
      {nudges.map((nudge) => {
        const pct = Math.min(
          100,
          Math.max(0, Math.round((nudge.currentMinor / nudge.thresholdMinor) * 100)),
        );
        const ownerSubtotal =
          nudge.ownerType === 'seller' && nudge.sellerId
            ? subtotalBySeller?.get(nudge.sellerId)
            : totalSubtotalMinor;
        const hasExcludedSale = ownerSubtotal !== undefined && nudge.currentMinor < ownerSubtotal;
        const baseLabel = t(reachedSet.has(nudge.tierId) ? 'nudgeInTotal' : 'nudge', {
          missing: formatMoney(nudge.missingMinor, currency, locale),
          save: formatMoney(nudge.saveMinor, currency, locale),
        });
        const label = hasExcludedSale ? `${baseLabel} ${t('saleItemsExcluded')}` : baseLabel;
        return (
          <div
            key={`nudge-${nudge.tierId}`}
            className="rounded-control border border-border bg-muted/40 px-3 py-2 space-y-1.5"
          >
            <p className="text-caption font-medium text-foreground">{label}</p>
            <div
              role="progressbar"
              aria-valuenow={nudge.currentMinor}
              aria-valuemin={0}
              aria-valuemax={nudge.thresholdMinor}
              aria-label={label}
              className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

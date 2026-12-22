import { useTranslations } from 'next-intl';
import { Gift, Tag } from 'lucide-react';
import {
  formatMoney,
  type PublicCouponView,
  type PublicDealView,
  type PublicSpendTierView,
} from '@shopnetic/contracts';

export interface PublicCouponBadgesProps {
  coupons: PublicCouponView[];
  spendTiers?: PublicSpendTierView[];
  /** C4 deals (BG13). */
  deals?: PublicDealView[];
  locale: string;
  isSalePrice?: boolean;
  /** A digital product ships nothing: free-shipping codes do not apply (plan/51 DG-T59). */
  isDigital?: boolean;
}

export function PublicCouponBadges({
  coupons,
  spendTiers = [],
  deals = [],
  locale,
  isSalePrice = false,
  isDigital = false,
}: PublicCouponBadgesProps) {
  const t = useTranslations('catalog.pdp');
  const visible = (isSalePrice ? coupons.filter((c) => c.appliesToSaleItems) : coupons).filter(
    (c) => !isDigital || c.kind !== 'free_shipping',
  );
  const visibleTiers = isSalePrice ? spendTiers.filter((st) => st.appliesToSaleItems) : spendTiers;
  // No deal badge on a sale item when the deal leaves sale items out (CP-D6, BG13).
  const visibleDeals = isSalePrice ? deals.filter((d) => d.appliesToSaleItems) : deals;
  if (visible.length === 0 && visibleTiers.length === 0 && visibleDeals.length === 0) return null;

  const dealText = (d: PublicDealView) => {
    const reward =
      d.rewardKind === 'free'
        ? t('promoDealFree', { buy: d.buyQty, get: d.getQty })
        : d.rewardKind === 'percent'
          ? t('promoDealPercent', {
              buy: d.buyQty,
              get: d.getQty,
              percent: (d.percentBps ?? 0) / 100,
            })
          : t('promoDealFixed', {
              buy: d.buyQty,
              get: d.getQty,
              amount: formatMoney(d.amountMinor ?? 0, 'USD', locale),
            });
    return d.getProductTitle ? t('promoDealGet', { reward, name: d.getProductTitle }) : reward;
  };

  return (
    <div className="flex flex-wrap gap-2" data-testid="public-coupon-badges">
      {visibleDeals.map((deal) => (
        <span
          key={`deal-${deal.id}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-success/40 bg-success-muted px-3 py-1 text-caption font-semibold text-success"
        >
          <Gift className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{dealText(deal)}</span>
        </span>
      ))}
      {visibleTiers.map((tier) => {
        if (tier.steps.length === 0) return null;
        const first = tier.steps[0]!;
        const rest = tier.steps.slice(1);
        const parts = [
          t('promoSpendTierStep', {
            threshold: formatMoney(first.thresholdMinor, 'USD', locale),
            save: formatMoney(first.saveMinor, 'USD', locale),
          }),
          ...rest.map((s) =>
            t('promoSpendTierMore', {
              threshold: formatMoney(s.thresholdMinor, 'USD', locale),
              save: formatMoney(s.saveMinor, 'USD', locale),
            }),
          ),
        ];
        return (
          <span
            key={`tier-${tier.id}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-success/40 bg-success-muted px-3 py-1 text-caption font-semibold text-success"
          >
            <Tag className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{parts.join(' · ')}</span>
          </span>
        );
      })}
      {visible.map((c) => {
        const pct = c.percentBps != null ? Number((c.percentBps / 100).toFixed(2)) : 0;
        const base =
          c.kind === 'free_shipping'
            ? t('promoFreeShipping', { code: c.code })
            : c.kind === 'percent' && c.percentBps != null
              ? t('promoPercent', {
                  percent: pct,
                  code: c.code,
                })
              : t('promoFixed', {
                  amount: formatMoney(c.amountMinor ?? 0, 'USD', locale),
                  code: c.code,
                });
        const label =
          c.minSpendMinor > 0
            ? `${base} (${t('promoMinSpend', {
                amount: formatMoney(c.minSpendMinor, 'USD', locale),
              })})`
            : base;

        return (
          <span
            key={c.id}
            className="inline-flex items-center gap-1.5 rounded-full border border-success/40 bg-success-muted px-3 py-1 text-caption font-semibold text-success"
          >
            <Tag className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </span>
        );
      })}
    </div>
  );
}

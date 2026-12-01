'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Gift } from 'lucide-react';
import {
  formatMoney,
  type AppliedDealView,
  type BogoReward,
  type DealNudgeView,
} from '@shopnetic/contracts';

/** "Buy 2, get 1 free" (BG13); shared by cart, checkout, orders and badges. */
export function useDealRewardText(locale: string, currency = 'USD'): (d: BogoReward) => string {
  const t = useTranslations('cart.deals.reward');
  return (d) =>
    d.rewardKind === 'free'
      ? t('free', { buy: d.buyQty, get: d.getQty })
      : d.rewardKind === 'percent'
        ? t('percent', { buy: d.buyQty, get: d.getQty, percent: (d.percentBps ?? 0) / 100 })
        : t('fixed', {
            buy: d.buyQty,
            get: d.getQty,
            amount: formatMoney(d.amountMinor ?? 0, currency, locale),
          });
}

/** "free" / "at 50% off" / "at $5.00 off": the reward on its own, for nudges. */
function useRewardSuffix(locale: string, currency: string): (d: BogoReward) => string {
  const t = useTranslations('cart.deals.suffix');
  return (d) =>
    d.rewardKind === 'free'
      ? t('free')
      : d.rewardKind === 'percent'
        ? t('percent', { percent: (d.percentBps ?? 0) / 100 })
        : t('fixed', { amount: formatMoney(d.amountMinor ?? 0, currency, locale) });
}

export interface DealBannerListProps {
  applied: readonly AppliedDealView[];
  nudges: readonly DealNudgeView[];
  locale: string;
  currency?: string;
}

/**
 * CP-D31 / BG13: applied deals ("Buy 2, get 1 free — you saved $12.99") and nudges with a link
 * to the product to add. Nothing is added to the cart automatically.
 */
export function DealBannerList({ applied, nudges, locale, currency = 'USD' }: DealBannerListProps) {
  const t = useTranslations('cart.deals');
  const rewardText = useDealRewardText(locale, currency);
  const suffix = useRewardSuffix(locale, currency);
  if (applied.length === 0 && nudges.length === 0) return null;

  return (
    <div className="space-y-2">
      {applied.map((deal) => (
        <div
          key={`deal-${deal.dealId}`}
          className="flex items-start gap-2 rounded-control border border-success/40 bg-success-muted px-3 py-2 text-caption font-semibold text-success"
        >
          <Gift className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {t('applied', {
              reward: rewardText(deal),
              saved: formatMoney(deal.discountMinor, currency, locale),
            })}
          </span>
        </div>
      ))}
      {nudges.map((nudge) => {
        const product = nudge.targetProduct;
        const label =
          nudge.missingBuyQty > 0
            ? t(nudge.getProductTitle ? 'nudgeBuyNamed' : 'nudgeBuy', {
                count: nudge.missingBuyQty,
                product: product?.title ?? nudge.name,
                get: nudge.getQty,
                getName: nudge.getProductTitle ?? '',
                reward: suffix(nudge),
              })
            : t('nudgeGet', {
                count: nudge.missingGetQty,
                product: product?.title ?? nudge.name,
                reward: suffix(nudge),
              });
        return (
          <div
            key={`deal-nudge-${nudge.dealId}`}
            className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-border bg-muted/40 px-3 py-2"
          >
            <p className="flex items-start gap-2 text-caption font-medium text-foreground">
              <Gift className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <span>{label}</span>
            </p>
            {product && (
              <Link
                href={`/${locale}/p/${product.slug}${product.variantId ? `?v=${product.variantId}` : ''}`}
                className="inline-flex min-h-11 items-center rounded-control px-2 text-caption font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {t('viewProduct')}
              </Link>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The get line's deal saving: "FREE" when the whole line is free, else "Deal −$X". */
export function DealLineNote({
  dealDiscountMinor,
  lineTotalMinor,
  locale,
  currency = 'USD',
}: {
  dealDiscountMinor: number;
  lineTotalMinor: number;
  locale: string;
  currency?: string;
}) {
  const t = useTranslations('cart.deals');
  if (dealDiscountMinor <= 0) return null;
  const free = dealDiscountMinor >= lineTotalMinor;
  return (
    <span className="inline-flex items-center gap-1.5 text-caption font-semibold text-success">
      <span className="text-muted-foreground line-through">
        {formatMoney(lineTotalMinor, currency, locale)}
      </span>
      {free
        ? t('free')
        : t('lineSaving', { amount: formatMoney(dealDiscountMinor, currency, locale) })}
    </span>
  );
}

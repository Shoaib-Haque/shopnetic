import { useTranslations } from 'next-intl';
import { Tag } from 'lucide-react';
import { formatMoney, type PublicCouponView } from '@shopnetic/contracts';

export interface PublicCouponBadgesProps {
  coupons: PublicCouponView[];
  locale: string;
  isSalePrice?: boolean;
}

export function PublicCouponBadges({
  coupons,
  locale,
  isSalePrice = false,
}: PublicCouponBadgesProps) {
  const t = useTranslations('catalog.pdp');
  const visible = isSalePrice ? coupons.filter((c) => c.appliesToSaleItems) : coupons;
  if (visible.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2" data-testid="public-coupon-badges">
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

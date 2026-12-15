'use client';

import { useTranslations } from 'next-intl';
import { formatMoney, type OrderDetailView } from '@shopnetic/contracts';
import { useDealRewardText } from '@/features/cart/components/deal-banner';

interface Props {
  order: OrderDetailView;
  locale: string;
}

/**
 * Item discount rows of a buyer order summary, shared by the order page and the
 * confirmation page: one row per deal (above the tiers, BG13), one per spend tier,
 * then "Discounts" for codes only (discount total minus campaigns, tiers and deals).
 */
export function OrderDiscountRows({ order, locale }: Props) {
  const t = useTranslations('orders.detail');
  const dealRewardText = useDealRewardText(locale);
  const tierTotal = order.spendTiers.reduce((s, x) => s + x.discountMinor, 0);
  const dealTotal = order.deals.reduce((s, d) => s + d.discountMinor, 0);
  const campaignTotal = order.subOrders
    .flatMap((s) => s.lines)
    .reduce((s, l) => s + l.campaignPlatformDiscountMinor + l.campaignSellerDiscountMinor, 0);
  // Points have their own row (plan/34 LP7).
  const codeDiscountMinor = Math.max(
    0,
    order.discountTotalMinor - campaignTotal - tierTotal - dealTotal - order.pointsDiscountMinor,
  );

  return (
    <>
      {campaignTotal > 0 ? (
        <div className="flex justify-between text-success">
          <span>{t('campaignDiscount')}</span>
          <span className="font-medium">-{formatMoney(campaignTotal, order.currency, locale)}</span>
        </div>
      ) : null}

      {order.deals.map((deal) => (
        <div key={deal.dealId} className="flex justify-between gap-2 text-success">
          <span>{dealRewardText(deal)}</span>
          <span className="font-medium">
            -{formatMoney(deal.discountMinor, order.currency, locale)}
          </span>
        </div>
      ))}

      {order.spendTiers.map((tier) => (
        <div key={tier.tierId} className="flex justify-between text-success">
          <span>{tier.name}</span>
          <span className="font-medium">
            -{formatMoney(tier.discountMinor, order.currency, locale)}
          </span>
        </div>
      ))}

      {codeDiscountMinor > 0 ? (
        <div className="flex justify-between text-success">
          <span>{t('discounts')}</span>
          <span className="font-medium">
            -{formatMoney(codeDiscountMinor, order.currency, locale)}
          </span>
        </div>
      ) : null}

      {order.pointsDiscountMinor > 0 ? (
        <div className="flex justify-between text-success">
          <span>{t('points')}</span>
          <span className="font-medium">
            -{formatMoney(order.pointsDiscountMinor, order.currency, locale)}
          </span>
        </div>
      ) : null}
    </>
  );
}

/** The shipping discount row that sits under the shipping row. */
export function OrderShippingDiscountRow({ order, locale }: Props) {
  const t = useTranslations('orders.detail');
  if (order.shippingDiscountTotalMinor <= 0) return null;
  return (
    <div className="flex justify-between text-success">
      <span>{t('shippingDiscount')}</span>
      <span className="font-medium">
        -{formatMoney(order.shippingDiscountTotalMinor, order.currency, locale)}
      </span>
    </div>
  );
}

'use client';

import { useTranslations } from 'next-intl';
import { formatMoney, type OrderDetailView } from '@shopnetic/contracts';

interface Props {
  order: OrderDetailView;
  locale: string;
}

/**
 * plan/47 RT4: how the buyer paid, shared by the order page and the confirmation page.
 * "Card", "Cash on delivery", "Shopnetic wallet" (it paid everything) or "Card and Shopnetic wallet".
 */
export function PaymentMethodLabel({ order }: { order: OrderDetailView }) {
  const t = useTranslations('orders.payment');
  if (order.walletPaidMinor <= 0) return <>{t(`method.${order.paymentMethodType}`)}</>;
  if (order.walletPaidMinor >= order.grandTotalMinor) return <>{t('method.wallet')}</>;
  return <>{t(order.paymentMethodType === 'cod' ? 'method.codWallet' : 'method.cardWallet')}</>;
}

/** Rows under the total: the wallet part, then what the card or cash covers. Nothing without a wallet part. */
export function OrderWalletRows({ order, locale }: Props) {
  const t = useTranslations('orders.payment');
  if (order.walletPaidMinor <= 0) return null;
  const money = (minor: number) => formatMoney(minor, order.currency, locale);
  const restMinor = Math.max(0, order.grandTotalMinor - order.walletPaidMinor);
  return (
    <>
      <div className="flex justify-between text-success">
        <span>{t('paidWithWallet')}</span>
        <span className="font-medium">-{money(order.walletPaidMinor)}</span>
      </div>
      {restMinor > 0 ? (
        <div className="flex justify-between">
          <span className="text-muted-foreground">
            {t(order.paymentMethodType === 'cod' ? 'restCash' : 'restCard')}
          </span>
          <span className="font-medium text-foreground">{money(restMinor)}</span>
        </div>
      ) : null}
    </>
  );
}

'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { formatMoney, type SubOrderView } from '@shopnetic/contracts';
import { partByCarrier } from './order-boxes';

/** Cash on delivery: what is to pay at the door, or was paid; a replacement parcel is free. */
export function CashNotice({
  parcel,
  currency,
  locale,
}: {
  parcel: SubOrderView;
  currency: string;
  locale: string;
}) {
  const t = useTranslations('orders.detail.notice');
  if (['cancelled', 'returning', 'returned'].includes(parcel.status)) return null;
  // plan/47 RT5 (review fix): a replacement parcel is free on any order.
  if (parcel.replacementOfReturnNumber) {
    return (
      <Box>
        <p>{t(partByCarrier(parcel) ? 'replacementFreeCarrier' : 'replacementFree')}</p>
      </Box>
    );
  }
  // plan/47 RT4: the wallet part is already paid; cash covers the rest.
  const cashMinor = Math.max(0, parcel.totalMinor - parcel.walletPaidMinor);
  if (cashMinor === 0) {
    return (
      <Box>
        <p>
          {t(
            parcel.status === 'delivered'
              ? 'walletPaidAllDone'
              : partByCarrier(parcel)
                ? 'walletPaidAllCarrier'
                : 'walletPaidAll',
          )}
        </p>
      </Box>
    );
  }
  return (
    <Box>
      <p>
        {t(parcel.status === 'delivered' ? 'codPaid' : 'codDue', {
          amount: formatMoney(cashMinor, currency, locale),
        })}
      </p>
    </Box>
  );
}

/** What the buyer should know about a parcel that does not simply go on. */
export function ParcelNotice({
  parcel,
  isCard,
  currency,
  locale,
}: {
  parcel: SubOrderView;
  isCard: boolean;
  currency: string;
  locale: string;
}) {
  const t = useTranslations('orders.detail');
  const money = (minor: number) => formatMoney(minor, currency, locale);

  // CP-D49: points used on a cancelled or returned parcel come back to the buyer.
  const pointsBack =
    parcel.pointsDiscountMinor > 0 ? (
      <p>{t('notice.pointsBack', { points: parcel.pointsDiscountMinor })}</p>
    ) : null;

  // plan/47 RT4: the wallet part goes straight back to the wallet; only the rest was on the card.
  const walletMinor = parcel.walletPaidMinor;
  const cardMinor = Math.max(0, parcel.totalMinor - walletMinor);
  const walletBack =
    walletMinor > 0 ? <p>{t('notice.walletBack', { amount: money(walletMinor) })}</p> : null;

  if (parcel.status === 'cancelled') {
    const by =
      parcel.cancelledBy === 'buyer'
        ? t('notice.cancelledByBuyer')
        : parcel.cancelledBy === 'seller'
          ? t('notice.cancelledBySeller')
          : t('notice.cancelledByOther');
    return (
      <Box>
        <p className="font-semibold">{by}</p>
        {parcel.cancelReason ? <p>{t(`cancelReason.${parcel.cancelReason}`)}</p> : null}
        {isCard && cardMinor > 0 ? (
          <p>{t('notice.notCharged', { amount: money(cardMinor) })}</p>
        ) : cardMinor > 0 || walletBack === null ? (
          // Cash on delivery: nothing to pay for the rest. Wallet only: the wallet line says it all.
          <p>{t('notice.nothingToPay')}</p>
        ) : null}
        {walletBack}
        {pointsBack}
      </Box>
    );
  }
  if (parcel.status === 'returning' || parcel.status === 'returned') {
    return (
      <Box>
        <p className="font-semibold">{t(`notice.${parcel.status}`)}</p>
        {parcel.refund ? <RefundLine refund={parcel.refund} money={money} /> : null}
        {pointsBack}
      </Box>
    );
  }
  if (parcel.paymentFailed) {
    return (
      <Box>
        <p>{t('notice.paymentFailed')}</p>
      </Box>
    );
  }
  if (parcel.late && parcel.shipBy) {
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
      new Date(parcel.shipBy),
    );
    return (
      <Box>
        <p>{t('notice.late', { date })}</p>
      </Box>
    );
  }
  return null;
}

/** A refund names its card and wallet parts (plan/47 RT4); the wallet part is back at once. */
export function RefundLine({
  refund,
  money,
}: {
  refund: NonNullable<SubOrderView['refund']>;
  money: (minor: number) => string;
}) {
  const t = useTranslations('orders.detail.notice');
  const amount = money(refund.amountMinor);
  const cardMinor = refund.amountMinor - refund.walletMinor;
  if (refund.walletMinor === 0) {
    return <p>{t(refund.done ? 'refundDone' : 'refundPending', { amount })}</p>;
  }
  if (cardMinor <= 0) return <p>{t('refundWallet', { amount })}</p>;
  const parts = { amount, card: money(cardMinor), wallet: money(refund.walletMinor) };
  return <p>{t(refund.done ? 'refundSplitDone' : 'refundSplitPending', parts)}</p>;
}

function Box({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-1 rounded-control bg-muted p-4 text-caption text-foreground">
      {children}
    </div>
  );
}

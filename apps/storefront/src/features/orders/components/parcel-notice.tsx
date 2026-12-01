'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { formatMoney, type SubOrderView } from '@shopnetic/contracts';

/** Cash on delivery: what is to pay at the door, or was paid. */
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
  return (
    <Box>
      <p>
        {t(parcel.status === 'delivered' ? 'codPaid' : 'codDue', {
          amount: formatMoney(parcel.totalMinor, currency, locale),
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
        <p>
          {isCard
            ? t('notice.notCharged', { amount: money(parcel.totalMinor) })
            : t('notice.nothingToPay')}
        </p>
        {pointsBack}
      </Box>
    );
  }
  if (parcel.status === 'returning' || parcel.status === 'returned') {
    return (
      <Box>
        <p className="font-semibold">{t(`notice.${parcel.status}`)}</p>
        {parcel.refund ? (
          <p>
            {t(parcel.refund.done ? 'notice.refundDone' : 'notice.refundPending', {
              amount: money(parcel.refund.amountMinor),
            })}
          </p>
        ) : null}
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

function Box({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-1 rounded-control bg-muted p-4 text-caption text-foreground">
      {children}
    </div>
  );
}

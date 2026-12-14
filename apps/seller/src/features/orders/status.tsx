'use client';

import { useTranslations } from 'next-intl';
import type { SellerOrderSummary, SubOrderStatus } from '@shopnetic/contracts';
import { StatusBadge, type StatusTone } from '@shopnetic/ui';
import { Printer } from 'lucide-react';

/** The pack-by time only matters until the order is packed. */
export function isToBePacked(status: SubOrderStatus): boolean {
  return status === 'pending' || status === 'confirmed';
}

const TONE: Record<SubOrderStatus, StatusTone> = {
  pending: 'warning',
  confirmed: 'neutral',
  packed: 'neutral',
  picked_up: 'neutral',
  delivered: 'success',
  returning: 'warning',
  returned: 'danger',
  cancelled: 'danger',
};

export function OrderBadges({
  order,
}: {
  order: Pick<SellerOrderSummary, 'status' | 'late'> &
    Partial<Pick<SellerOrderSummary, 'replacementOfReturnNumber'>>;
}) {
  const t = useTranslations('orders');
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <StatusBadge tone={TONE[order.status]}>{t(`status.${order.status}`)}</StatusBadge>
      {order.replacementOfReturnNumber ? (
        <StatusBadge tone="neutral" data-testid="replacement-badge">
          {t('replacement', { returnNumber: order.replacementOfReturnNumber })}
        </StatusBadge>
      ) : null}
      {order.late ? <StatusBadge tone="danger">{t('late')}</StatusBadge> : null}
    </span>
  );
}

/** The code the seller writes or prints on the box; the label can be printed until pickup. */
export function ParcelCode({
  order,
  locale,
}: {
  order: Pick<SellerOrderSummary, 'id' | 'orderNumber' | 'status' | 'parcelCode'>;
  locale: string;
}) {
  const t = useTranslations('orders');
  if (!order.parcelCode) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        {t('parcelCode')}
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-sm font-semibold text-foreground">
          {order.parcelCode}
        </span>
      </span>
      {order.status === 'packed' ? (
        <PrintLabelLink id={order.id} number={order.orderNumber} locale={locale} />
      ) : null}
    </p>
  );
}

export function PrintLabelLink({
  id,
  number,
  locale,
}: {
  id: string;
  number: string;
  locale: string;
}) {
  const t = useTranslations('orders');
  return (
    <a
      href={`/${locale}/orders/${id}/label`}
      target="_blank"
      rel="noopener"
      aria-label={t('label.linkNamed', { number })}
      className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <Printer className="h-4 w-4" aria-hidden />
      {t('label.link')}
    </a>
  );
}

/** Why the parcel could not be delivered. */
export function ReturnReason({ order }: { order: Pick<SellerOrderSummary, 'returnReason'> }) {
  const t = useTranslations('orders');
  return order.returnReason ? (
    <p className="text-sm text-muted-foreground">
      {t('notDelivered', { reason: t(`returnReason.${order.returnReason}`) })}
    </p>
  ) : null;
}

/** Nobody will come for this parcel; the seller can only cancel it (plan/42 section 5). */
export function PaymentFailed({ order }: { order: Pick<SellerOrderSummary, 'paymentFailed'> }) {
  const t = useTranslations('orders');
  return order.paymentFailed ? (
    <p className="text-sm font-medium text-destructive">{t('paymentFailed')}</p>
  ) : null;
}

'use client';

import { useTranslations } from 'next-intl';
import type { SellerOrderSummary, SubOrderStatus } from '@shopnetic/contracts';
import { StatusBadge, type StatusTone } from '@shopnetic/ui';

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

export function OrderBadges({ order }: { order: Pick<SellerOrderSummary, 'status' | 'late'> }) {
  const t = useTranslations('orders');
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <StatusBadge tone={TONE[order.status]}>{t(`status.${order.status}`)}</StatusBadge>
      {order.late ? <StatusBadge tone="danger">{t('late')}</StatusBadge> : null}
    </span>
  );
}

export function ParcelCode({ code }: { code: string }) {
  const t = useTranslations('orders');
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      {t('parcelCode')}
      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-sm font-semibold text-foreground">
        {code}
      </span>
    </span>
  );
}

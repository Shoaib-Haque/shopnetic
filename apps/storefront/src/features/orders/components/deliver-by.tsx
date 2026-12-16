'use client';

import { useTranslations } from 'next-intl';
import { formatDeliverBy, type SubOrderView } from '@shopnetic/contracts';

const ON_ITS_WAY: readonly SubOrderView['status'][] = [
  'pending',
  'confirmed',
  'packed',
  'picked_up',
];

/** The day promised at placement (plan/50 SH-T11); gone once it is late, delivered or cancelled. */
export function DeliverBy({ parcel, locale }: { parcel: SubOrderView; locale: string }) {
  const t = useTranslations('orders');
  if (!parcel.deliverBy || parcel.late || !ON_ITS_WAY.includes(parcel.status)) return null;
  return (
    <p className="text-caption text-muted-foreground">
      {t('deliverBy', { date: formatDeliverBy(parcel.deliverBy, locale) })}
    </p>
  );
}

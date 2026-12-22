'use client';

import { useTranslations } from 'next-intl';
import {
  formatDeliverBy,
  type CheckoutSessionView,
  type SellerCheckoutGroup,
} from '@shopnetic/contracts';

/** plan/50 SH-T10: placing an order is blocked while one seller part cannot be delivered. */
export const isServed = (session: CheckoutSessionView): boolean =>
  session.groups.every((g) => g.delivers);

/** The delivery day once there is an address, else how long the seller needs; and how many boxes. */
export function DeliveryTime({
  group,
  locale,
  isCod = false,
}: {
  group: SellerCheckoutGroup;
  locale: string;
  isCod?: boolean;
}) {
  const t = useTranslations('checkout.steps.delivery');
  // plan/51 DG-T3: a digital part has no box or delivery day.
  if (group.kind === 'digital') return <>{t('digitalReady')}</>;
  return (
    <>
      {group.deliverBy
        ? t('deliverBy', { date: formatDeliverBy(group.deliverBy, locale) })
        : t('handling', { days: group.handlingDays })}
      {/* A cash order is one box until plan/50 SH3. One delivery fee all the same (plan/50 section 6, B1). */}
      {group.way === 'carrier' ? <span className="block">{t('byCarrier')}</span> : null}
      {group.boxCount > 1 && !isCod ? (
        <span className="block">{t('boxes', { count: group.boxCount })}</span>
      ) : null}
    </>
  );
}

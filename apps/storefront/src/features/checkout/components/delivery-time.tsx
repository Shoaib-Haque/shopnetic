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

/** The delivery day once there is an address, else how long the seller needs. */
export function DeliveryTime({ group, locale }: { group: SellerCheckoutGroup; locale: string }) {
  const t = useTranslations('checkout.steps.delivery');
  return group.deliverBy
    ? t('deliverBy', { date: formatDeliverBy(group.deliverBy, locale) })
    : t('handling', { days: group.handlingDays });
}

'use client';

import { useTranslations } from 'next-intl';
import { useZipEstimate } from '../use-zip-estimate';

/**
 * Replaces "Enter your address at checkout" on a seller group once a visitor's ZIP estimate
 * has already loaded, so the group line agrees with the ZIP banner and free-shipping bar.
 */
export function AisleShippingHint() {
  const t = useTranslations('cart.sellerGroup');
  const { fromAddress, estimate } = useZipEstimate();
  if (!fromAddress && estimate?.delivers) {
    return <>{t('addressForDateWithZip')}</>;
  }
  return <>{t('addressForDate')}</>;
}

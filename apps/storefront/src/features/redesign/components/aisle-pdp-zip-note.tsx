'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Truck } from 'lucide-react';
import { formatMoney } from '@shopnetic/contracts';
import { useZipEstimate } from '../use-zip-estimate';

/**
 * Displays live delivery window and estimated shipping cost for the visitor's ZIP
 * right inside the PDP trust area without requiring sign-in (plan/54 SR-D13, SR-T19).
 */
export function AislePdpZipNote() {
  const t = useTranslations('catalog.redesign.zip');
  const locale = useLocale();
  const { zip, estimate, failed } = useZipEstimate();
  if (!zip) return null;

  const label = estimate
    ? estimate.delivers
      ? t('estimate', {
          zip,
          min: estimate.daysMin,
          max: estimate.daysMax,
          fee: formatMoney(estimate.feeMinor, 'USD', locale),
        })
      : t('notDelivered', { zip })
    : failed
      ? t('failed', { zip })
      : t('checking', { zip });

  return (
    <p className="inline-flex items-center gap-2 rounded-full bg-[var(--mist)] px-3.5 py-1.5 text-xs font-semibold text-[var(--ink)]">
      <Truck className="size-4 shrink-0 text-[var(--link)]" aria-hidden="true" />
      <span>{label}</span>
    </p>
  );
}

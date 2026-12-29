'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Truck } from 'lucide-react';
import { formatMoney } from '@shopnetic/contracts';
import { useZipEstimate } from '../use-zip-estimate';

/**
 * Live ZIP code delivery & shipping estimate banner for the Cart page
 * (plan/54 SR-D13, SR-T19). Works for visitors without signing in.
 */
export function AisleCartZipBanner({ locale }: { locale: string }) {
  const t = useTranslations('cart.zip');
  const strong = (chunks: ReactNode) => <strong>{chunks}</strong>;
  const { zip, fromAddress, estimate, failed } = useZipEstimate();
  // With an address every parcel already shows its own cost and day.
  if (!zip || fromAddress) return null;

  return (
    <div className="mt-4 inline-flex flex-wrap items-center gap-2 rounded-2xl bg-[var(--mist)] px-4 py-2.5 text-sm font-medium text-[var(--ink)]">
      <Truck className="size-4 shrink-0 text-[var(--link)]" aria-hidden="true" />
      <span>
        {estimate
          ? estimate.delivers
            ? estimate.freeOverMinor && estimate.freeOverMinor > 0
              ? t.rich('deliversFreeOver', {
                  zip,
                  min: estimate.daysMin,
                  max: estimate.daysMax,
                  fee: formatMoney(estimate.feeMinor, 'USD', locale),
                  freeOver: formatMoney(estimate.freeOverMinor, 'USD', locale),
                  strong,
                })
              : t.rich('delivers', {
                  zip,
                  min: estimate.daysMin,
                  max: estimate.daysMax,
                  fee: formatMoney(estimate.feeMinor, 'USD', locale),
                  strong,
                })
            : t.rich('notDelivered', { zip, strong })
          : failed
            ? t.rich('failed', { zip, strong })
            : t.rich('checking', { zip, strong })}
      </span>
    </div>
  );
}

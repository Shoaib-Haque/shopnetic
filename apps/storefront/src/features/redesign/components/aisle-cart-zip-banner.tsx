'use client';

import { Truck } from 'lucide-react';
import { useZipEstimate } from '../use-zip-estimate';

/**
 * Live ZIP code delivery & shipping estimate banner for the Cart page
 * (plan/54 SR-D13, SR-T19). Works for visitors without signing in.
 */
export function AisleCartZipBanner() {
  const { zip, estimate, failed } = useZipEstimate();
  if (!zip) return null;

  return (
    <div className="mt-4 inline-flex flex-wrap items-center gap-2 rounded-2xl bg-[var(--mist)] px-4 py-2.5 text-sm font-medium text-[var(--ink)]">
      <Truck className="size-4 shrink-0 text-[var(--link)]" aria-hidden="true" />
      {estimate ? (
        estimate.delivers ? (
          <span>
            Delivering to <strong>ZIP {zip}</strong>: estimated{' '}
            <strong>
              {estimate.daysMin}–{estimate.daysMax} days
            </strong>{' '}
            · from <strong>${(estimate.feeMinor / 100).toFixed(2)}</strong> estimated shipping per
            parcel
          </span>
        ) : (
          <span>
            We do not currently deliver to <strong>ZIP {zip}</strong>.
          </span>
        )
      ) : failed ? (
        <span>
          Shipping to <strong>ZIP {zip}</strong> is calculated at checkout.
        </span>
      ) : (
        <span>
          Checking estimated shipping to <strong>ZIP {zip}</strong>…
        </span>
      )}
    </div>
  );
}

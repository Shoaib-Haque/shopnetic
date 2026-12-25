'use client';

import { Truck } from 'lucide-react';
import { useZipEstimate } from '../use-zip-estimate';

/**
 * Displays live delivery window and estimated shipping cost for the visitor's ZIP
 * right inside the PDP trust area without requiring sign-in (plan/54 SR-D13, SR-T19).
 */
export function AislePdpZipNote() {
  const { zip, estimate, failed } = useZipEstimate();
  if (!zip) return null;

  const label = estimate
    ? estimate.delivers
      ? `ZIP ${zip}: est. ${estimate.daysMin}–${estimate.daysMax} days · $${(estimate.feeMinor / 100).toFixed(2)} est. shipping`
      : `Sorry, we do not currently deliver to ZIP ${zip}`
    : failed
      ? `Delivery estimate to ZIP ${zip} calculated at checkout`
      : `Checking delivery to ZIP ${zip}…`;

  return (
    <p className="inline-flex items-center gap-2 rounded-full bg-[var(--mist)] px-3.5 py-1.5 text-xs font-semibold text-[var(--ink)]">
      <Truck className="size-4 shrink-0 text-[var(--link)]" aria-hidden="true" />
      <span>{label}</span>
    </p>
  );
}

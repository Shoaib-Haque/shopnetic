'use client';

import { useEffect, useState } from 'react';
import { Truck } from 'lucide-react';
import { readStoredZip, ZIP_EVENT } from './aisle-zip-picker';

interface ZipEstimateData {
  postalCode: string;
  delivers: boolean;
  daysMin: number;
  daysMax: number;
  feeMinor: number;
}

/**
 * Displays live delivery window and estimated shipping cost for the visitor's ZIP
 * right inside the PDP trust area without requiring sign-in (plan/54 SR-D13, SR-T19).
 */
export function AislePdpZipNote() {
  const [zip, setZip] = useState('');
  const [estimate, setEstimate] = useState<ZipEstimateData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setZip(readStoredZip());
    const sync = () => setZip(readStoredZip());
    window.addEventListener(ZIP_EVENT, sync);
    return () => window.removeEventListener(ZIP_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!zip) {
      setEstimate(null);
      setFailed(false);
      return;
    }
    const ctrl = new AbortController();
    setFailed(false);
    fetch(`/api/shipping/estimate-by-zip?postalCode=${encodeURIComponent(zip)}`, {
      signal: ctrl.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          setFailed(true);
          return;
        }
        const json = (await res.json()) as { data?: ZipEstimateData };
        if (json.data) setEstimate(json.data);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => ctrl.abort();
  }, [zip]);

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

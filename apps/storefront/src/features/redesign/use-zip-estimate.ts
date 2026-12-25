'use client';

import { useEffect, useState } from 'react';
import { zipEstimateEnvelopeSchema, type ZipEstimate } from '@shopnetic/contracts';
import { readStoredZip, ZIP_EVENT } from './components/aisle-zip-picker';

export interface ZipEstimateState {
  /** Empty when the visitor gave none. */
  zip: string;
  /** `null` while it is being read, or when it failed. */
  estimate: ZipEstimate | null;
  failed: boolean;
}

const NONE = { estimate: null, failed: false };

/** Delivery estimate for the visitor's stored ZIP code (plan/54 SR-T19). */
export function useZipEstimate(): ZipEstimateState {
  const [zip, setZip] = useState('');
  const [result, setResult] = useState<Omit<ZipEstimateState, 'zip'>>(NONE);

  useEffect(() => {
    const sync = () => setZip(readStoredZip());
    sync();
    window.addEventListener(ZIP_EVENT, sync);
    return () => window.removeEventListener(ZIP_EVENT, sync);
  }, []);

  useEffect(() => {
    setResult(NONE);
    if (!zip) return;
    const ctrl = new AbortController();
    void (async () => {
      try {
        const res = await fetch(
          `/api/shipping/estimate-by-zip?postalCode=${encodeURIComponent(zip)}`,
          { signal: ctrl.signal },
        );
        const parsed = zipEstimateEnvelopeSchema.safeParse(await res.json());
        if (ctrl.signal.aborted) return;
        setResult(
          res.ok && parsed.success
            ? { estimate: parsed.data.data, failed: false }
            : { estimate: null, failed: true },
        );
      } catch {
        if (!ctrl.signal.aborted) setResult({ estimate: null, failed: true });
      }
    })();
    return () => ctrl.abort();
  }, [zip]);

  return { zip, ...result };
}

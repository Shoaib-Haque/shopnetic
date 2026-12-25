'use client';

import { useEffect, useState } from 'react';
import { zipEstimateEnvelopeSchema, type ZipEstimate } from '@shopnetic/contracts';
import { useDeliveryZip, type DeliveryZip } from './delivery-zip';

export interface ZipEstimateState extends DeliveryZip {
  /** `null` while it is being read, or when it failed. */
  estimate: ZipEstimate | null;
  failed: boolean;
}

const NONE = { estimate: null, failed: false };

/** The product page asks in two places at once; prices and days change rarely. */
const MAX_AGE_MS = 60_000;
let cached: { zip: string; at: number; estimate: Promise<ZipEstimate | null> } | null = null;

async function fetchEstimate(zip: string): Promise<ZipEstimate | null> {
  try {
    const res = await fetch(`/api/shipping/estimate-by-zip?postalCode=${encodeURIComponent(zip)}`);
    const parsed = zipEstimateEnvelopeSchema.safeParse(await res.json());
    return res.ok && parsed.success ? parsed.data.data : null;
  } catch {
    return null;
  }
}

function loadEstimate(zip: string): Promise<ZipEstimate | null> {
  if (cached && cached.zip === zip && Date.now() - cached.at < MAX_AGE_MS) return cached.estimate;
  const entry = { zip, at: Date.now(), estimate: fetchEstimate(zip) };
  cached = entry;
  // A failure is not kept: the next one to ask tries again.
  void entry.estimate.then((estimate) => {
    if (estimate === null && cached === entry) cached = null;
  });
  return entry.estimate;
}

/** Test seam. */
export function __resetZipEstimateForTests(): void {
  cached = null;
}

/** Delivery estimate for the buyer's address or the visitor's ZIP code (plan/54 SR-T19). */
export function useZipEstimate(): ZipEstimateState {
  const { zip, fromAddress } = useDeliveryZip();
  const [result, setResult] = useState<Omit<ZipEstimateState, keyof DeliveryZip>>(NONE);

  useEffect(() => {
    setResult(NONE);
    if (!zip) return;
    let active = true;
    void loadEstimate(zip).then((estimate) => {
      if (active) setResult({ estimate, failed: estimate === null });
    });
    return () => {
      active = false;
    };
  }, [zip]);

  return { zip, fromAddress, ...result };
}

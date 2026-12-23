'use client';

import { useEffect } from 'react';
import { RECO_VIEW_DWELL_MS, type RecoViewSource } from '@shopnetic/contracts';
import { track } from '../track';

/** Where the buyer came from, read from the referrer of this page (RC-T2). */
export function viewSourceOf(referrer: string, origin: string): RecoViewSource {
  if (!referrer) return 'direct';
  let url: URL;
  try {
    url = new URL(referrer);
  } catch {
    return 'direct';
  }
  if (url.origin !== origin) return 'direct';
  const path = url.pathname;
  if (/^\/[a-z]{2}(-[A-Z]{2})?\/search(\/|$)/.test(path)) return 'search';
  if (/^\/[a-z]{2}(-[A-Z]{2})?\/c\//.test(path)) return 'category';
  if (/^\/[a-z]{2}(-[A-Z]{2})?\/campaigns\//.test(path)) return 'campaign';
  return 'other';
}

/**
 * plan/52 RC-P3: a product page counts as viewed once it has been open and visible for 2 seconds.
 * Time with the tab hidden does not count. Renders nothing.
 */
export function PdpViewTracker({ productId }: { productId: string }) {
  useEffect(() => {
    let shownFor = 0;
    let since = document.visibilityState === 'visible' ? Date.now() : null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let sent = false;

    const send = () => {
      if (sent) return;
      sent = true;
      track({
        type: 'pdp_view',
        productId,
        source: viewSourceOf(document.referrer, window.location.origin),
      });
    };
    const arm = () => {
      if (sent || since === null) return;
      timer = setTimeout(send, Math.max(0, RECO_VIEW_DWELL_MS - shownFor));
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        since = Date.now();
        arm();
      } else {
        if (since !== null) shownFor += Date.now() - since;
        since = null;
        if (timer) clearTimeout(timer);
        timer = null;
      }
    };

    arm();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [productId]);
  return null;
}

import { RECO_EVENT_BATCH_MAX, type RecoEventInput } from '@shopnetic/contracts';

/**
 * plan/52 RC-T12: events wait a moment and leave together, with `sendBeacon` (or a keepalive fetch)
 * so a page change does not lose them. Failures are dropped: tracking never shows an error.
 */
const queue: RecoEventInput[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
const FLUSH_MS = 1000;
const ENDPOINT = '/api/events';

export function track(event: RecoEventInput): void {
  if (typeof window === 'undefined') return;
  queue.push(event);
  if (queue.length >= RECO_EVENT_BATCH_MAX) {
    flush();
    return;
  }
  if (!timer) timer = setTimeout(flush, FLUSH_MS);
}

export function flush(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  while (queue.length > 0) {
    const events = queue.splice(0, RECO_EVENT_BATCH_MAX);
    const body = JSON.stringify({ events });
    try {
      const sent =
        typeof navigator.sendBeacon === 'function' &&
        navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }));
      if (!sent) {
        void fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
          keepalive: true,
        }).catch(() => undefined);
      }
    } catch {
      // Offline or blocked: nothing to tell the buyer.
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flush);
}

/** Only for tests. */
export function pendingEventsForTest(): readonly RecoEventInput[] {
  return queue;
}

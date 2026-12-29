/** Sent on `window` when the router starts to load another page (`instrumentation-client.ts`). */
export const PAGE_LOAD_STARTED_EVENT = 'sn-page-load-started';

/** Another path or query than the one on screen; a jump inside the page loads nothing. */
export function loadsAnotherPage(url: string, current: Location): boolean {
  const next = new URL(url, current.href);
  return next.pathname !== current.pathname || next.search !== current.search;
}

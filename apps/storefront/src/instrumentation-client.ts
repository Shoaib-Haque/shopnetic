import { PAGE_LOAD_STARTED_EVENT, loadsAnotherPage } from '@/features/redesign/page-line-event';

/** Called by Next for every client navigation: links, `router.push`, back and forward. */
export function onRouterTransitionStart(url: string): void {
  if (loadsAnotherPage(url, window.location)) {
    window.dispatchEvent(new Event(PAGE_LOAD_STARTED_EVENT));
  }
}

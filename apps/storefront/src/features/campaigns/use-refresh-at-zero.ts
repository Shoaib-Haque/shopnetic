import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';

interface RefreshAtZeroOptions {
  reachedZero: boolean;
  /** Refresh once, 0–5 s after zero, so not every visitor asks at the same moment. */
  refresh: boolean;
  /** Again every 30 s, at most 5 times, while the server still gives the old status (CM-T36). */
  retry: boolean;
  /** Another value starts over, e.g. when the campaign got a new end time. */
  resetKey: string;
}

/** Loads the page's data again when a campaign countdown ends (plan/49 CM-T32). */
export function useRefreshAtZero({ reachedZero, refresh, retry, resetKey }: RefreshAtZeroOptions) {
  const router = useRouter();
  const refreshedRef = useRef(false);
  const routerRef = useRef(router);
  routerRef.current = router;

  useEffect(() => {
    refreshedRef.current = false;
  }, [resetKey]);

  useEffect(() => {
    if (!reachedZero || !refresh || refreshedRef.current) return;
    refreshedRef.current = true;
    const delayMs = Math.floor(Math.random() * 5000);
    let retryInterval: ReturnType<typeof setInterval> | null = null;
    let retries = 0;

    const timeout = setTimeout(() => {
      routerRef.current.refresh();
      if (!retry) return;
      retryInterval = setInterval(() => {
        retries += 1;
        routerRef.current.refresh();
        if (retries >= 5 && retryInterval !== null) {
          clearInterval(retryInterval);
          retryInterval = null;
        }
      }, 30_000);
    }, delayMs);

    return () => {
      clearTimeout(timeout);
      if (retryInterval !== null) {
        clearInterval(retryInterval);
      }
    };
  }, [reachedZero, refresh, retry, resetKey]);
}

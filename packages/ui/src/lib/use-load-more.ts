'use client';

import { useCallback, useRef, useState } from 'react';

export interface NextPage {
  nextCursor: string | null;
  /** Puts the rows behind the ones already shown. */
  append: () => void;
}

/**
 * "Load more" for a list with a cursor. The first page calls `begin()` before it loads and
 * `setCursor()` when it arrived; a page of an earlier tab or filter is dropped.
 */
export function useLoadMore(
  fetchPage: (cursor: string) => Promise<NextPage>,
  onError: () => void,
): {
  /** Starts a new list. The returned function says whether that list is still the current one. */
  begin: () => () => boolean;
  setCursor: (cursor: string | null) => void;
  hasMore: boolean;
  loading: boolean;
  more: () => Promise<void>;
} {
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const run = useRef(0);

  const begin = useCallback(() => {
    const no = ++run.current;
    setCursor(null);
    setLoading(false);
    return () => no === run.current;
  }, []);

  async function more(): Promise<void> {
    if (!cursor || loading) return;
    const no = run.current;
    setLoading(true);
    try {
      const page = await fetchPage(cursor);
      if (no !== run.current) return;
      page.append();
      setCursor(page.nextCursor);
    } catch {
      if (no === run.current) onError();
    } finally {
      if (no === run.current) setLoading(false);
    }
  }

  return { begin, setCursor, hasMore: cursor !== null, loading, more };
}

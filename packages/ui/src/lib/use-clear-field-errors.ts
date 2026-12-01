'use client';

import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';

/**
 * Drops a field's error as soon as the value behind it changes, so a fixed field
 * stops showing its old message before the next submit. `watched` maps each error
 * key to the value (or a string combining several values) that can fix it.
 */
export function useClearFieldErrorsOnChange(
  watched: Record<string, unknown>,
  setFieldErrors: Dispatch<SetStateAction<Record<string, string>>>,
): void {
  const prev = useRef(watched);
  useEffect(() => {
    const before = prev.current;
    prev.current = watched;
    const changed = Object.keys(watched).filter((k) => !Object.is(watched[k], before[k]));
    if (changed.length === 0) return;
    setFieldErrors((cur) => {
      if (!changed.some((k) => k in cur)) return cur;
      const next = { ...cur };
      for (const k of changed) delete next[k];
      return next;
    });
  });
}

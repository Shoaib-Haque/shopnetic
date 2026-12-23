'use client';

import { useEffect } from 'react';
import { track } from '../track';

/** plan/52 RC-T3: one search event per term on page 1. The API cleans the text (RC-P13). */
export function SearchTracker({ term, resultCount }: { term: string; resultCount: number }) {
  useEffect(() => {
    if (term.trim().length === 0) return;
    track({ type: 'search', term, resultCount });
  }, [term, resultCount]);
  return null;
}

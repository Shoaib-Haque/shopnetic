'use client';

import { useEffect, useRef, useState } from 'react';
import {
  SEARCH_SUGGEST_MAX_LENGTH,
  SEARCH_SUGGEST_MIN_LENGTH,
  searchSuggestResponseSchema,
  type SearchSuggestResponse,
} from '@shopnetic/contracts';
import { z } from 'zod';

export const SUGGEST_DEBOUNCE_MS = 150;

export type SuggestState =
  | { status: 'idle' }
  | { status: 'loading'; previous: SearchSuggestResponse | null }
  | { status: 'ready'; data: SearchSuggestResponse }
  | { status: 'error'; kind: 'server' | 'offline' };

const envelopeSchema = z.object({ data: searchSuggestResponseSchema });

/**
 * Debounced, abortable autocomplete fetch. One request per pause in typing
 * (not per keystroke); a newer query aborts the older one; answers are cached
 * per query+scope for the page's lifetime so backspacing is instant.
 */
export function useSuggest(query: string, scope: string, enabled: boolean): SuggestState {
  const [state, setState] = useState<SuggestState>({ status: 'idle' });
  const cache = useRef(new Map<string, SearchSuggestResponse>());
  const lastData = useRef<SearchSuggestResponse | null>(null);

  const q = query.trim();
  const active = enabled && q.length >= SEARCH_SUGGEST_MIN_LENGTH;

  useEffect(() => {
    if (!active) {
      setState({ status: 'idle' });
      return;
    }
    const key = `${scope}|${q.toLowerCase()}`;
    const hit = cache.current.get(key);
    if (hit) {
      lastData.current = hit;
      setState({ status: 'ready', data: hit });
      return;
    }

    setState({ status: 'loading', previous: lastData.current });
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setState({ status: 'error', kind: 'offline' });
        return;
      }
      const sp = new URLSearchParams({ q: q.slice(0, SEARCH_SUGGEST_MAX_LENGTH) });
      if (scope) sp.set('categoryPath', scope);
      fetch(`/api/search/suggest?${sp.toString()}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      })
        .then(async (res) => {
          if (!res.ok) throw new Error(`suggest ${res.status}`);
          const parsed = envelopeSchema.safeParse(await res.json());
          if (!parsed.success) throw new Error('suggest: malformed body');
          cache.current.set(key, parsed.data.data);
          lastData.current = parsed.data.data;
          setState({ status: 'ready', data: parsed.data.data });
        })
        .catch((err: unknown) => {
          if (err instanceof Error && err.name === 'AbortError') return;
          const offline = typeof navigator !== 'undefined' && !navigator.onLine;
          setState({ status: 'error', kind: offline ? 'offline' : 'server' });
        });
    }, SUGGEST_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [active, q, scope]);

  return state;
}

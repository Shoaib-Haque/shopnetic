import type { SearchSuggestResponse } from '@shopnetic/contracts';

/** One selectable row in the autocomplete panel, in visual (= keyboard) order. */
export type SuggestOption =
  | { kind: 'recent'; id: string; text: string }
  | { kind: 'suggestion'; id: string; text: string; highlight: Array<[number, number]> }
  | { kind: 'category'; id: string; name: string; path: string[] }
  | { kind: 'product'; id: string; product: SearchSuggestResponse['products'][number] }
  | { kind: 'all'; id: string; text: string };

/**
 * Rows for the panel: recent searches when the field is empty; otherwise
 * completions → categories → products → "See all results". Nothing while a
 * first answer for a non-empty query hasn't arrived.
 *
 * Trending on empty focus (plan/40 section 6.3):
 * The merchandising trending data is ISR-fetched for the home page RSC only.
 * Surfacing it in the client-side search panel would require either a new
 * /api/trending endpoint (rejected — adds a request on every page load) or
 * threading the data through multiple server→client prop layers.
 * Deferred: show only recent searches on empty focus until a dedicated
 * trending suggestions endpoint exists (the suggest contract searchSuggestRequestSchema
 * strictly requires min 2 characters, so empty q is not permitted on /api/search/suggest).
 */
export function buildSuggestOptions(
  query: string,
  recent: string[],
  data: SearchSuggestResponse | null,
): SuggestOption[] {
  const q = query.trim();
  if (q.length === 0) return recent.map((text, i) => ({ kind: 'recent', id: `r${i}`, text }));
  if (!data) return [];
  const out: SuggestOption[] = [];
  data.suggestions.forEach((s, i) =>
    out.push({ kind: 'suggestion', id: `s${i}`, text: s.text, highlight: s.highlight }),
  );
  data.categories.forEach((c, i) =>
    out.push({ kind: 'category', id: `c${i}`, name: c.name, path: c.path }),
  );
  data.products.forEach((p, i) => out.push({ kind: 'product', id: `p${i}`, product: p }));
  out.push({ kind: 'all', id: 'all', text: q });
  return out;
}

/**
 * Arrow-key step through `length` rows. `-1` = the input itself (nothing
 * highlighted): Down from the input goes to the first row, Up to the last;
 * stepping past either end returns to the input (WAI-ARIA combobox).
 */
export function stepActiveIndex(current: number, delta: 1 | -1, length: number): number {
  if (length === 0) return -1;
  if (current === -1) return delta === 1 ? 0 : length - 1;
  const next = current + delta;
  return next < 0 || next >= length ? -1 : next;
}

/** Split `text` into plain / matched parts from `[start, end)` ranges (ranges assumed sorted, non-overlapping). */
export function splitHighlight(
  text: string,
  ranges: Array<[number, number]>,
): Array<{ text: string; hit: boolean }> {
  const parts: Array<{ text: string; hit: boolean }> = [];
  let at = 0;
  for (const [start, end] of ranges) {
    const s = Math.max(start, at);
    const e = Math.min(end, text.length);
    if (s >= e) continue;
    if (s > at) parts.push({ text: text.slice(at, s), hit: false });
    parts.push({ text: text.slice(s, e), hit: true });
    at = e;
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false });
  return parts;
}

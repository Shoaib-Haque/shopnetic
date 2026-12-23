/**
 * plan/52 RC-T2: the page before this one inside the site. Next.js moves between pages without a
 * reload, so `document.referrer` keeps pointing at the first page of the tab; the layout notes
 * every path change here instead.
 */
let current: string | null = null;
let previous: string | null = null;

export function notePath(path: string): void {
  if (path === current) return;
  previous = current;
  current = path;
}

/** The previous in-site path (with its query), or null on the first page of the tab. */
export function previousPath(): string | null {
  return previous;
}

/** Only for tests. */
export function resetNavHistoryForTest(): void {
  current = null;
  previous = null;
}

/**
 * Recent header searches — a per-viewer convenience kept in localStorage.
 * Every access is guarded: private windows, blocked storage or corrupt JSON
 * simply mean "no recent searches", never an error.
 */
const KEY = 'sn:recent-searches';
export const RECENT_MAX = 5;

function read(): string[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .slice(0, RECENT_MAX)
      : [];
  } catch {
    return [];
  }
}

function write(list: string[]): void {
  try {
    if (list.length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // storage unavailable — recent searches just won't persist
  }
}

export function getRecentSearches(): string[] {
  return read();
}

/** Most recent first, case-insensitively unique, capped. Returns the new list. */
export function addRecentSearch(q: string): string[] {
  const value = q.trim().slice(0, 64);
  if (!value) return read();
  const next = [value, ...read().filter((v) => v.toLowerCase() !== value.toLowerCase())].slice(
    0,
    RECENT_MAX,
  );
  write(next);
  return next;
}

export function removeRecentSearch(q: string): string[] {
  const next = read().filter((v) => v !== q);
  write(next);
  return next;
}

export function clearRecentSearches(): void {
  write([]);
}

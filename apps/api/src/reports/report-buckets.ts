import type { ReportGranularity } from '@shopnetic/contracts';
import { addUtcDays, enumerateUtcDays, parseUtcDay } from '@shopnetic/payments';

export interface DateRangePair {
  from: string;
  to: string;
}

/** Inclusive previous period of the exact same day count immediately before `from`. */
export function previousRange(from: string, to: string): DateRangePair {
  const days = enumerateUtcDays(from, to).length;
  return {
    from: addUtcDays(from, -days).dayIso,
    to: addUtcDays(from, -1).dayIso,
  };
}

function shiftYearClamped(dayIso: string, deltaYears: number): string {
  const y = Number(dayIso.slice(0, 4)) + deltaYears;
  const m = Number(dayIso.slice(5, 7));
  const d = Number(dayIso.slice(8, 10));
  if (m === 2 && d === 29) {
    const isLeap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    if (!isLeap) return `${String(y).padStart(4, '0')}-02-28`;
  }
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Same calendar dates one year back (Feb 29 clamps to Feb 28 in non-leap years). */
export function lastYearRange(from: string, to: string): DateRangePair {
  return {
    from: shiftYearClamped(from, -1),
    to: shiftYearClamped(to, -1),
  };
}

/** Canonical UTC bucket start date (`YYYY-MM-DD`) for a UTC day and granularity. */
export function bucketKeyForDay(dayIso: string, granularity: ReportGranularity): string {
  if (granularity === 'day') return dayIso;
  if (granularity === 'week') {
    const { start } = parseUtcDay(dayIso);
    // Monday = 0, ..., Sunday = 6
    const offset = (start.getUTCDay() + 6) % 7;
    return addUtcDays(dayIso, -offset).dayIso;
  }
  if (granularity === 'month') {
    return `${dayIso.slice(0, 7)}-01`;
  }
  if (granularity === 'quarter') {
    const month = Number(dayIso.slice(5, 7));
    const qStart = Math.floor((month - 1) / 3) * 3 + 1;
    return `${dayIso.slice(0, 4)}-${String(qStart).padStart(2, '0')}-01`;
  }
  return `${dayIso.slice(0, 4)}-01-01`;
}

/** Ordered unique bucket keys covering `[from, to]` inclusive so empty buckets appear as zeros. */
export function enumerateBuckets(
  from: string,
  to: string,
  granularity: ReportGranularity,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of enumerateUtcDays(from, to)) {
    const key = bucketKeyForDay(b.dayIso, granularity);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

/** Integer basis points change vs previous (`100` = `1.00%`), or `null` when either side is null or base is 0. */
export function deltaBps(current: bigint | null, previous: bigint | null): number | null {
  if (current === null || previous === null || previous === 0n) return null;
  const diff = current - previous;
  const absPrev = previous < 0n ? -previous : previous;
  const scaled = diff * 10_000n;
  // Half-away-from-zero integer division
  const half = absPrev / 2n;
  const rounded = scaled >= 0n ? (scaled + half) / absPrev : (scaled - half) / absPrev;
  return Number(rounded);
}

/** Formats minor units (USD cents) as a decimal string without floating-point math. */
export function formatMinorUsd(minor: bigint): string {
  const sign = minor < 0n ? '-' : '';
  const abs = minor < 0n ? -minor : minor;
  const dollars = abs / 100n;
  const cents = abs % 100n;
  return `${sign}${dollars.toString()}.${cents.toString().padStart(2, '0')}`;
}

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/** RFC 4180 CSV cell escaping with formula-injection guard for text cells. */
export function csvEscape(
  value: string | number | bigint | null | undefined,
  options?: { numeric?: boolean },
): string {
  if (value === null || value === undefined) return '';
  let s = typeof value === 'bigint' ? value.toString() : String(value);
  if (!options?.numeric && typeof value === 'string' && FORMULA_PREFIX_RE.test(s)) {
    s = `'${s}`;
  }
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

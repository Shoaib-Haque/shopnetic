import { REPORT_MAX_RANGE_DAYS, type ReportGranularity } from '@shopnetic/contracts';

export type ReportPreset =
  | 'last7'
  | 'last30'
  | 'last90'
  | 'thisMonth'
  | 'lastMonth'
  | 'thisQuarter'
  | 'thisYear'
  | 'custom';

export type RangeValidationError = 'invalidDate' | 'endBeforeStart' | 'exceedsMax';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export function toUtcIsoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function isValidUtcDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function validateCustomRange(from: string, to: string): RangeValidationError | null {
  if (!isValidUtcDate(from) || !isValidUtcDate(to)) return 'invalidDate';
  const fromMs = Date.parse(`${from}T00:00:00.000Z`);
  const toMs = Date.parse(`${to}T00:00:00.000Z`);
  if (toMs < fromMs) return 'endBeforeStart';
  const inclusiveDays = Math.floor((toMs - fromMs) / DAY_MS) + 1;
  if (inclusiveDays > REPORT_MAX_RANGE_DAYS) return 'exceedsMax';
  return null;
}

export function addDaysUtc(iso: string, delta: number): string {
  const ms = Date.parse(`${iso}T00:00:00.000Z`) + delta * DAY_MS;
  return new Date(ms).toISOString().slice(0, 10);
}

export function presetToRange(
  preset: Exclude<ReportPreset, 'custom'>,
  now: Date = new Date(),
): { from: string; to: string } {
  const today = toUtcIsoDay(now);
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth(); // 0..11

  switch (preset) {
    case 'last7':
      return { from: addDaysUtc(today, -6), to: today };
    case 'last30':
      return { from: addDaysUtc(today, -29), to: today };
    case 'last90':
      return { from: addDaysUtc(today, -89), to: today };
    case 'thisMonth':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'lastMonth': {
      const firstThisMonth = new Date(Date.UTC(y, m, 1));
      const lastPrevMonth = new Date(firstThisMonth.getTime() - DAY_MS);
      const firstPrevMonth = new Date(
        Date.UTC(lastPrevMonth.getUTCFullYear(), lastPrevMonth.getUTCMonth(), 1),
      );
      return { from: toUtcIsoDay(firstPrevMonth), to: toUtcIsoDay(lastPrevMonth) };
    }
    case 'thisQuarter': {
      const qStartMonth = Math.floor(m / 3) * 3;
      return { from: toUtcIsoDay(new Date(Date.UTC(y, qStartMonth, 1))), to: today };
    }
    case 'thisYear':
      return { from: `${y}-01-01`, to: today };
  }
}

export function detectPreset(from: string, to: string, now: Date = new Date()): ReportPreset {
  const presets: Exclude<ReportPreset, 'custom'>[] = [
    'last7',
    'last30',
    'last90',
    'thisMonth',
    'lastMonth',
    'thisQuarter',
    'thisYear',
  ];
  for (const p of presets) {
    const r = presetToRange(p, now);
    if (r.from === from && r.to === to) return p;
  }
  return 'custom';
}

export function formatMinorUsd(minor: string | number | bigint, locale: string): string {
  const value = typeof minor === 'bigint' ? minor : BigInt(String(minor));
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const numeric = Number(abs) / 100;
  const formatted = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numeric);
  return negative ? `-${formatted}` : formatted;
}

export function formatCount(count: string | number, locale: string): string {
  const n = typeof count === 'number' ? count : Number(count);
  return new Intl.NumberFormat(locale).format(Number.isFinite(n) ? n : 0);
}

/** Basis points as a percentage (`1250` → `12.5%`), an em dash when there is no value. */
export function formatBps(bps: number | null, locale: string): string {
  if (bps === null) return '—';
  return new Intl.NumberFormat(locale, {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(bps / 10_000);
}

export function formatDeltaBps(bps: number | null, locale: string): string {
  if (bps === null) return '—';
  const pct = bps / 100;
  const sign = bps > 0 ? '+' : '';
  return `${sign}${new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(pct)}%`;
}

export const GRANULARITIES: readonly ReportGranularity[] = [
  'day',
  'week',
  'month',
  'quarter',
  'year',
];

/** UTC calendar day helpers shared across reporting rollup, ledger check, and CLI (plan/30 RP-D5). */

const DAY_MS = 86_400_000;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface UtcDayBounds {
  /** YYYY-MM-DD */
  dayIso: string;
  /** Date at 00:00:00.000Z (used for Postgres DATE columns). */
  dayDate: Date;
  /** Inclusive start timestamp (00:00:00.000Z). */
  start: Date;
  /** Exclusive end timestamp (next day 00:00:00.000Z). */
  end: Date;
}

export function formatUtcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function parseUtcDay(input: string | Date): UtcDayBounds {
  const dayIso = typeof input === 'string' ? input : formatUtcDay(input);
  if (!ISO_DAY_RE.test(dayIso)) {
    throw new RangeError(`Invalid UTC day "${dayIso}". Expected YYYY-MM-DD.`);
  }
  const start = new Date(`${dayIso}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || formatUtcDay(start) !== dayIso) {
    throw new RangeError(`Invalid calendar date "${dayIso}".`);
  }
  const end = new Date(start.getTime() + DAY_MS);
  return { dayIso, dayDate: start, start, end };
}

export function addUtcDays(input: string | Date, deltaDays: number): UtcDayBounds {
  const { start } = parseUtcDay(input);
  return parseUtcDay(new Date(start.getTime() + deltaDays * DAY_MS));
}

export function enumerateUtcDays(from: string | Date, to: string | Date): UtcDayBounds[] {
  const start = parseUtcDay(from);
  const end = parseUtcDay(to);
  if (end.start.getTime() < start.start.getTime()) {
    throw new RangeError(`End day ${end.dayIso} is before start day ${start.dayIso}.`);
  }
  const out: UtcDayBounds[] = [];
  for (let t = start.start.getTime(); t <= end.start.getTime(); t += DAY_MS) {
    out.push(parseUtcDay(new Date(t)));
  }
  return out;
}

/** Age in whole UTC days relative to `now` (e.g. yesterday = 1, two days ago = 2). */
export function utcDayAgeDays(day: string | Date, now: Date): number {
  const target = parseUtcDay(day).start.getTime();
  const todayStart = parseUtcDay(now).start.getTime();
  return Math.floor((todayStart - target) / DAY_MS);
}

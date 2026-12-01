import { CHECKIN_BONUS_POINTS, CHECKIN_POINTS, CHECKIN_STREAK_DAYS } from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { pointsJournal } from '../ledger/journals.js';
import { postJournal, type LedgerTx } from '../ledger/ledger.js';
import { PointsError, addBatch, lockPointsAccount } from './points.js';

/**
 * Daily check-in (plan/34 C6b CI1, CP-D46, CP-D52). A "day" is the buyer's own date in their time
 * zone. 5 points a day; the 7th day in a row gives 50 more, then the streak starts again; a missed
 * day starts it again at 1.
 */

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The date `now` falls on in `timeZone`, as `YYYY-MM-DD`. Unknown zones fall back to UTC. */
export function localDay(now: Date, timeZone: string): string {
  const format = (tz: string) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  try {
    return format(timeZone);
  } catch {
    return format('UTC');
  }
}

/** `YYYY-MM-DD` plus `days`. */
export function addDays(day: string, days: number): string {
  if (!DAY_RE.test(day)) throw new Error(`Bad day ${day}`);
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The streak day today's check-in reaches, from the last check-in (if any). */
export function nextStreakDay(
  last: { day: string; streakDay: number } | null,
  today: string,
): number {
  if (!last || last.day !== addDays(today, -1)) return 1;
  return last.streakDay >= CHECKIN_STREAK_DAYS ? 1 : last.streakDay + 1;
}

export function checkinPoints(streakDay: number): number {
  return CHECKIN_POINTS + (streakDay === CHECKIN_STREAK_DAYS ? CHECKIN_BONUS_POINTS : 0);
}

const asDay = (d: Date): string => d.toISOString().slice(0, 10);

export interface CheckinState {
  checkedInToday: boolean;
  streakDay: number;
  nextPoints: number;
  today: string;
}

/** What the points page shows: checked in today, the streak so far, what the next one gives. */
export async function checkinState(
  db: Pick<LedgerTx, 'pointsCheckin'>,
  accountId: string,
  today: string,
): Promise<CheckinState> {
  const last = await db.pointsCheckin.findFirst({
    where: { accountId },
    orderBy: { day: 'desc' },
    select: { day: true, streakDay: true },
  });
  const lastDay = last ? { day: asDay(last.day), streakDay: last.streakDay } : null;
  if (lastDay?.day === today) {
    return {
      checkedInToday: true,
      streakDay: lastDay.streakDay,
      nextPoints: checkinPoints(nextStreakDay(lastDay, addDays(today, 1))),
      today,
    };
  }
  const next = nextStreakDay(lastDay, today);
  return {
    checkedInToday: false,
    streakDay: next - 1,
    nextPoints: checkinPoints(next),
    today,
  };
}

export interface CheckinResult {
  points: number;
  streakDay: number;
  entryId: string;
}

/**
 * Checks the buyer in for `today` (their date). Once per day: the unique (account, day) row and
 * the account lock make a second one fail with `PointsError('CHECKIN_DONE')`.
 */
export async function checkIn(
  tx: LedgerTx,
  accountId: string,
  today: string,
  now: Date = new Date(),
): Promise<CheckinResult> {
  if (!DAY_RE.test(today)) throw new Error(`Bad day ${today}`);
  await lockPointsAccount(tx, accountId);
  const todayDate = new Date(`${today}T00:00:00.000Z`);
  const done = await tx.pointsCheckin.findUnique({
    where: { accountId_day: { accountId, day: todayDate } },
    select: { id: true },
  });
  if (done) throw new PointsError('CHECKIN_DONE', 'Already checked in today');
  const last = await tx.pointsCheckin.findFirst({
    where: { accountId, day: { lt: todayDate } },
    orderBy: { day: 'desc' },
    select: { day: true, streakDay: true },
  });
  const streakDay = nextStreakDay(
    last ? { day: asDay(last.day), streakDay: last.streakDay } : null,
    today,
  );
  const points = checkinPoints(streakDay);
  const entryId = await addBatch(tx, { accountId, kind: 'checkin', points, now });
  try {
    await tx.pointsCheckin.create({
      data: { accountId, day: todayDate, streakDay, points, entryId },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new PointsError('CHECKIN_DONE', 'Already checked in today');
    }
    throw err;
  }
  await postJournal(tx, pointsJournal('points_checkin', entryId, BigInt(points)));
  return { points, streakDay, entryId };
}

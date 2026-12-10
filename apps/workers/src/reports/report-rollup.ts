/**
 * Report rollup worker job (plan/30 section 3.3 & 3.4, RP1).
 *
 * Every 15 minutes (`concurrency: 1`):
 *  1. Recomputes today and yesterday (UTC).
 *  2. Backfills missing days from the first paid moment up to 2 days ago,
 *     oldest first, capped at 31 days per run.
 *  3. Runs the ledger check for non-final days >= 2 UTC days old, marking
 *     matching days final or raising/keeping `report_ledger_mismatch` issues.
 */
import type { PrismaClient } from '@shopnetic/db';
import {
  REPORT_FINALIZE_MIN_AGE_DAYS,
  addUtcDays,
  checkAndFinalizeDay,
  enumerateUtcDays,
  firstReportActivityDay,
  formatUtcDay,
  rollupDay,
  utcDayAgeDays,
} from '@shopnetic/payments';

export const REPORT_ROLLUP_QUEUE_NAME = 'report-rollup';
export const REPORT_ROLLUP_SCHEDULER_ID = 'report-rollup-every-15m';
export const REPORT_ROLLUP_INTERVAL_MS = 15 * 60_000;
export const REPORT_BACKFILL_MAX_DAYS_PER_RUN = 31;

export interface ReportRollupRunSummary {
  daysComputed: number;
  daysFinalized: number;
  mismatchedDays: number;
  mismatchedMeasures: number;
}

export async function runReportRollup(
  prisma: PrismaClient,
  now: Date = new Date(),
): Promise<ReportRollupRunSummary> {
  const todayIso = formatUtcDay(now);
  const yesterdayIso = addUtcDays(todayIso, -1).dayIso;

  let daysComputed = 0;

  // 1. Always recompute yesterday and today (UTC).
  await rollupDay(prisma, yesterdayIso, now);
  daysComputed += 1;
  await rollupDay(prisma, todayIso, now);
  daysComputed += 1;

  // 2. Backfill missing days from first paid moment, oldest first, max 31/run.
  const firstDayDate = await firstReportActivityDay(prisma);
  const firstDay = firstDayDate ? formatUtcDay(firstDayDate) : null;
  if (firstDay !== null && firstDay < yesterdayIso) {
    const backfillEnd = addUtcDays(yesterdayIso, -1).dayIso;
    const allCandidates = enumerateUtcDays(firstDay, backfillEnd).map((b) => b.dayIso);
    const existingRows = await prisma.reportRollupDay.findMany({
      where: {
        day: {
          gte: new Date(`${firstDay}T00:00:00.000Z`),
          lte: new Date(`${backfillEnd}T00:00:00.000Z`),
        },
      },
      select: { day: true },
    });
    const existingSet = new Set(existingRows.map((r) => formatUtcDay(r.day)));
    const missing = allCandidates
      .filter((d) => !existingSet.has(d))
      .slice(0, REPORT_BACKFILL_MAX_DAYS_PER_RUN);

    for (const dayIso of missing) {
      await rollupDay(prisma, dayIso, now);
      daysComputed += 1;
    }
  }

  // 3. Ledger check on non-final days >= 2 UTC days old.
  const openDays = await prisma.reportRollupDay.findMany({
    where: { final: false },
    select: { day: true },
    orderBy: { day: 'asc' },
  });

  let daysFinalized = 0;
  let mismatchedDays = 0;
  let mismatchedMeasures = 0;
  for (const row of openDays) {
    const dayIso = formatUtcDay(row.day);
    if (utcDayAgeDays(dayIso, now) < REPORT_FINALIZE_MIN_AGE_DAYS) continue;
    const res = await checkAndFinalizeDay(prisma, dayIso, now);
    if (res.finalized) daysFinalized += 1;
    if (res.mismatches.length > 0) {
      mismatchedDays += 1;
      mismatchedMeasures += res.mismatches.length;
    }
  }

  return { daysComputed, daysFinalized, mismatchedDays, mismatchedMeasures };
}

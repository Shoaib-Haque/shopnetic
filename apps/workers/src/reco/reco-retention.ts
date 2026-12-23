import { Prisma, type PrismaClient } from '@shopnetic/db';

export const RECO_RETENTION_QUEUE_NAME = 'reco-retention';
export const RECO_RETENTION_SCHEDULER_ID = 'reco-retention-daily';

/** RC-P1: raw views, searches and rail events are kept 180 days. */
export const RECO_RAW_KEEP_DAYS = 180;
/** RC-T19: rows deleted per statement, so one run never holds a long lock. */
export const RECO_RETENTION_BATCH = 5000;

export interface RecoRetentionResult {
  views: number;
  searches: number;
  railEvents: number;
  /** Guest visitor rows with nothing left and not seen for 180 days. */
  visitors: number;
}

const TABLES = [
  ['views', 'product_view'],
  ['searches', 'search_event'],
  ['railEvents', 'rail_event'],
] as const;

/**
 * plan/52 RC-T19, daily 03:50 UTC: deletes raw rows older than 180 days in batches of 5,000, then
 * guest visitors (no account) not seen for 180 days. Rollups and pairs are not touched.
 */
export async function runRecoRetention(
  prisma: Pick<PrismaClient, '$executeRaw'>,
  now: Date = new Date(),
  batch: number = RECO_RETENTION_BATCH,
): Promise<RecoRetentionResult> {
  const cutoff = new Date(now.getTime() - RECO_RAW_KEEP_DAYS * 24 * 60 * 60 * 1000);
  const result: RecoRetentionResult = { views: 0, searches: 0, railEvents: 0, visitors: 0 };
  for (const [key, table] of TABLES) {
    for (;;) {
      const n = await prisma.$executeRaw(
        Prisma.sql`DELETE FROM "reco".${Prisma.raw(`"${table}"`)}
                   WHERE "id" IN (
                     SELECT "id" FROM "reco".${Prisma.raw(`"${table}"`)}
                     WHERE "created_at" < ${cutoff}
                     LIMIT ${batch}
                   )`,
      );
      result[key] += n;
      if (n < batch) break;
    }
  }
  for (;;) {
    const n = await prisma.$executeRaw(
      Prisma.sql`DELETE FROM "reco"."visitor"
                 WHERE "id" IN (
                   SELECT "id" FROM "reco"."visitor"
                   WHERE "account_id" IS NULL AND "last_seen_at" < ${cutoff}
                   LIMIT ${batch}
                 )`,
    );
    result.visitors += n;
    if (n < batch) break;
  }
  return result;
}

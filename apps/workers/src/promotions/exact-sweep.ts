import type { JobsOptions } from 'bullmq';
import type { PrismaClient } from '@shopnetic/db';

/** The sweeps run every minute; only what happens before the next run needs its own job. */
const SWEEP_MS = 60_000;

export interface SweepQueue {
  add(name: string, data: object, opts: JobsOptions): Promise<unknown>;
}

/**
 * After a sweep: one more sweep at the exact time of the next start or end in the coming minute, so
 * a sale "starts at 12:00:30" does not wait for 12:01 (RV-56). That run looks for the next one
 * again. The minute sweep stays the safety net when such a job is lost.
 */
export async function sweepAgainAt(
  queue: SweepQueue,
  next: Date | null,
  now = new Date(),
): Promise<boolean> {
  if (!next) return false;
  const delay = next.getTime() - now.getTime();
  if (delay <= 0 || delay > SWEEP_MS) return false;
  // A little later than the time itself: the sweep asks for `<= now`.
  await queue.add(
    'sweep',
    {},
    {
      jobId: `at_${next.getTime()}`,
      delay: delay + 20,
      removeOnComplete: true,
      removeOnFail: { count: 200 },
    },
  );
  return true;
}

/** Next time a campaign closes its applications, starts or ends, within a minute. */
export async function nextCampaignTime(
  prisma: PrismaClient,
  now = new Date(),
): Promise<Date | null> {
  const until = new Date(now.getTime() + SWEEP_MS);
  const [row] = await prisma.$queryRaw<{ at: Date | null }[]>`
    SELECT MIN(t."at") AS "at"
    FROM "promotion"."platform_campaign" c
    CROSS JOIN LATERAL (VALUES
      (CASE WHEN c."status" = 'open' THEN c."applications_close_at" END),
      (CASE WHEN c."status" IN ('open', 'scheduled') THEN c."starts_at" END),
      (CASE WHEN c."status" = 'live' THEN c."ends_at" END)
    ) t("at")
    WHERE c."status" IN ('open', 'scheduled', 'live') AND t."at" > ${now} AND t."at" <= ${until}
  `;
  return row?.at ?? null;
}

/** Next time an offer's sale or a volume price starts or ends, within a minute. */
export async function nextSaleTime(prisma: PrismaClient, now = new Date()): Promise<Date | null> {
  const until = new Date(now.getTime() + SWEEP_MS);
  const [row] = await prisma.$queryRaw<{ at: Date | null }[]>`
    SELECT MIN(t."at") AS "at" FROM (
      SELECT "sale_starts_at" AS "at" FROM "inventory"."offer"
      WHERE "sale_starts_at" > ${now} AND "sale_starts_at" <= ${until}
      UNION ALL
      SELECT "sale_ends_at" FROM "inventory"."offer"
      WHERE "sale_ends_at" > ${now} AND "sale_ends_at" <= ${until}
      UNION ALL
      SELECT "starts_at" FROM "promotion"."volume_price"
      WHERE "starts_at" > ${now} AND "starts_at" <= ${until}
      UNION ALL
      SELECT "ends_at" FROM "promotion"."volume_price"
      WHERE "ends_at" > ${now} AND "ends_at" <= ${until}
    ) t
  `;
  return row?.at ?? null;
}

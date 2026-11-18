import type { PrismaClient } from '@shopnetic/db';
import type { Redis } from 'ioredis';
import type { Queue } from 'bullmq';
import type { SearchIndexJob } from '@shopnetic/events';
import type { WorkersEnv } from '../config/env.js';

export const SALE_WINDOW_REDIS_KEY = 'search:sale-window:last-run';
export const SALE_WINDOW_SCHEDULER_ID = 'sale-window-sweeper';
export const SALE_WINDOW_QUEUE_NAME = 'sale-window-sweep';

export interface SaleWindowLogger {
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
}

export interface SweepSaleWindowsParams {
  prisma: PrismaClient;
  redis: Redis;
  searchIndexQueue: Queue<SearchIndexJob>;
  env: Pick<WorkersEnv, 'SALE_WINDOW_LOOKBACK_HOURS' | 'SALE_WINDOW_OVERLAP_MS'>;
  logger?: SaleWindowLogger;
  now?: Date;
}

export interface SweepSaleWindowsResult {
  variantsDispatched: number;
  from: Date;
  to: Date;
}

/**
 * Sweeps offers whose promotional sale windows (saleStartsAt or saleEndsAt)
 * transitioned between the persisted Redis watermark and now.
 *
 * Watermark behavior:
 * - Redis key `search:sale-window:last-run` stores the epoch timestamp of the last successful run.
 * - Each sweep covers `(lastRun - overlapMs, now]` to prevent gaps across tick boundaries.
 * - If watermark key is missing (first run or Redis flush), looks back `SALE_WINDOW_LOOKBACK_HOURS` (default 24h).
 * - Enqueues variant upsert jobs to `search_index` queue with deduplication jobId `sale_window_${variantId}_${nowEpochMinute}`.
 * - Selection query does not filter on offer status or deleted_at: any transition requires index rebuild.
 */
export async function sweepSaleWindows({
  prisma,
  redis,
  searchIndexQueue,
  env,
  logger,
  now = new Date(),
}: SweepSaleWindowsParams): Promise<SweepSaleWindowsResult> {
  const watermarkStr = await redis.get(SALE_WINDOW_REDIS_KEY);
  const lookbackMs = (env.SALE_WINDOW_LOOKBACK_HOURS ?? 24) * 60 * 60 * 1000;
  const overlapMs = env.SALE_WINDOW_OVERLAP_MS ?? 60_000;

  let from: Date;
  if (!watermarkStr) {
    from = new Date(now.getTime() - lookbackMs);
  } else {
    const parsed = Number(watermarkStr);
    from =
      Number.isFinite(parsed) && parsed > 0
        ? new Date(parsed - overlapMs)
        : new Date(now.getTime() - lookbackMs);
  }
  const to = now;

  const rows = await prisma.$queryRaw<Array<{ variant_id: string }>>`
    SELECT DISTINCT variant_id
    FROM "inventory"."offer"
    WHERE (sale_starts_at > ${from} AND sale_starts_at <= ${to})
       OR (sale_ends_at > ${from} AND sale_ends_at <= ${to})
  `;

  const nowEpochMinute = Math.floor(now.getTime() / 60_000);

  if (rows.length > 0) {
    const jobs = rows.map((row) => ({
      name: 'variant.sale_window_transition',
      data: {
        action: 'upsert' as const,
        variantId: row.variant_id,
      },
      opts: {
        jobId: `sale_window_${row.variant_id}_${nowEpochMinute}`,
        removeOnComplete: true,
      },
    }));
    await searchIndexQueue.addBulk(jobs);
  }

  await redis.set(SALE_WINDOW_REDIS_KEY, now.getTime().toString());

  logger?.info(
    {
      variantsCount: rows.length,
      from: from.toISOString(),
      to: to.toISOString(),
    },
    'sale window sweep completed',
  );

  return { variantsDispatched: rows.length, from, to };
}

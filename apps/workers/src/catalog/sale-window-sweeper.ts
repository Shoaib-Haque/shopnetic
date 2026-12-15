import { catchUpOfferPrice, type PrismaClient } from '@shopnetic/db';
import type { Redis } from 'ioredis';
import type { JobsOptions } from 'bullmq';
import type { SearchIndexJob } from '@shopnetic/events';
import type { WorkersEnv } from '../config/env.js';
import { recalculateBuybox } from '../catalog-import/recalculate-buybox.js';

export const SALE_WINDOW_REDIS_KEY = 'search:sale-window:last-run';
export const SALE_WINDOW_SCHEDULER_ID = 'sale-window-sweeper';
export const SALE_WINDOW_QUEUE_NAME = 'sale-window-sweep';

export interface SaleWindowLogger {
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
}

export type RecalculateBuyboxFn = (prisma: PrismaClient, variantId: string) => Promise<void>;

export interface SweepSaleWindowsParams {
  prisma: PrismaClient;
  redis: Pick<Redis, 'get'> & { set: (key: string, value: string) => Promise<unknown> };
  searchIndexQueue: {
    add: (name: string, data: SearchIndexJob, opts?: JobsOptions) => Promise<unknown>;
  };
  env: Pick<WorkersEnv, 'SALE_WINDOW_LOOKBACK_HOURS' | 'SALE_WINDOW_OVERLAP_MS'>;
  logger?: SaleWindowLogger;
  now?: Date;
  recalculateFn?: RecalculateBuyboxFn;
}

export interface SweepSaleWindowsResult {
  variantsDispatched: number;
  /** C5: products re-indexed because a volume price started or ended. */
  productsDispatched: number;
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
  recalculateFn,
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

  const offerRows = await prisma.$queryRaw<Array<{ id: string; variant_id: string }>>`
    SELECT id, variant_id
    FROM "inventory"."offer"
    WHERE (sale_starts_at > ${from} AND sale_starts_at <= ${to})
       OR (sale_ends_at > ${from} AND sale_ends_at <= ${to})
  `;

  const rows = [...new Map(offerRows.map((r) => [r.variant_id, r])).values()];

  const nowEpochMinute = Math.floor(now.getTime() / 60_000);
  const recalc = recalculateFn ?? recalculateBuybox;

  let hasFailures = false;
  let variantsDispatched = 0;

  // plan/49 CM-T3: the price changed at the window's edge, so it goes into the price history.
  for (const { id } of offerRows) {
    try {
      await prisma.$transaction((tx) => catchUpOfferPrice(tx, id, now));
    } catch (err) {
      hasFailures = true;
      logger?.error({ offerId: id, err }, 'failed to record the price of a transitioning offer');
    }
  }

  for (const row of rows) {
    try {
      // 1. Recalculate buy-box for the transitioned variant
      await recalc(prisma, row.variant_id);

      // 2. Enqueue search index upsert job with 3 attempts and exponential backoff
      await searchIndexQueue.add(
        'variant.sale_window_transition',
        {
          action: 'upsert',
          variantId: row.variant_id,
        },
        {
          jobId: `sale_window_${row.variant_id}_${nowEpochMinute}`,
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: true,
        },
      );
      variantsDispatched++;
    } catch (err) {
      hasFailures = true;
      logger?.error(
        { variantId: row.variant_id, err },
        'failed to recalculate buybox or enqueue search upsert for transitioning variant',
      );
    }
  }

  // C5 (plan/34 VP10): volume prices whose start or end passed re-index their product, so the
  // search and shop badge follow the rule's dates.
  const volumeRows = await prisma.$queryRaw<Array<{ product_id: string }>>`
    SELECT DISTINCT product_id
    FROM "promotion"."volume_price"
    WHERE (starts_at > ${from} AND starts_at <= ${to})
       OR (ends_at > ${from} AND ends_at <= ${to})
  `;
  let productsDispatched = 0;
  for (const row of volumeRows) {
    try {
      await searchIndexQueue.add(
        'product.volume_price_window_transition',
        { action: 'upsert', productId: row.product_id },
        {
          jobId: `volume_window_${row.product_id}_${nowEpochMinute}`,
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: true,
        },
      );
      productsDispatched++;
    } catch (err) {
      hasFailures = true;
      logger?.error(
        { productId: row.product_id, err },
        'failed to enqueue search upsert for a volume price window transition',
      );
    }
  }

  // Only advance watermark if all transitioned variants were successfully processed
  if (!hasFailures) {
    await redis.set(SALE_WINDOW_REDIS_KEY, now.getTime().toString());
    logger?.info(
      {
        variantsCount: rows.length,
        variantsDispatched,
        productsDispatched,
        from: from.toISOString(),
        to: to.toISOString(),
      },
      'sale window sweep completed successfully',
    );
  } else {
    logger?.warn(
      {
        variantsCount: rows.length,
        variantsDispatched,
        from: from.toISOString(),
        to: to.toISOString(),
      },
      'sale window sweep completed with failures; watermark was NOT advanced to allow retry on next cycle',
    );
  }

  return { variantsDispatched, productsDispatched, from, to };
}

/**
 * Idempotent dev script:
 * Recalculates inventory.buybox and enqueues search index upserts for every
 * variant with at least one promotional offer (sale_starts_at or sale_ends_at is set).
 *
 * Catches historical expired/transitioned sales that occurred prior to the sweeper's
 * 24-hour lookback window (e.g. October 2026 expirations).
 */
import { getPrismaClient } from '@shopnetic/db';
import Redis from 'ioredis';
import { Queue } from 'bullmq';
import { QueueName, type SearchIndexJob } from '@shopnetic/events';
import { createLogger } from '@shopnetic/observability';
import { recalculateBuybox } from '../src/catalog-import/recalculate-buybox.js';
import { loadWorkersEnv } from '../src/config/env.js';

const log = createLogger({ service: 'recalculate-promotions-script' });

async function main() {
  const env = loadWorkersEnv();
  const prisma = getPrismaClient();
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const searchIndexQueue = new Queue<SearchIndexJob>(QueueName.SEARCH_INDEX, {
    connection: redis,
  });

  log.info('Finding variants with promotional offers (sale_starts_at or sale_ends_at)...');

  const rows = await prisma.$queryRaw<Array<{ variant_id: string }>>`
    SELECT DISTINCT variant_id
    FROM "inventory"."offer"
    WHERE sale_starts_at IS NOT NULL OR sale_ends_at IS NOT NULL;
  `;

  log.info({ count: rows.length }, 'Found variants with promotional offers');

  let successCount = 0;
  let errorCount = 0;

  for (const row of rows) {
    const variantId = row.variant_id;
    try {
      // 1. Recalculate buybox in PostgreSQL
      await recalculateBuybox(prisma, variantId);

      // 2. Enqueue search index upsert
      await searchIndexQueue.add(
        'variant.sale_window_transition',
        {
          action: 'upsert',
          variantId,
        },
        {
          jobId: `recalc_promo_${variantId}_${Date.now()}`,
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: true,
        },
      );

      successCount++;
    } catch (err) {
      errorCount++;
      log.error({ variantId, err }, 'Failed to recalculate buybox for variant');
    }
  }

  log.info(
    { total: rows.length, successCount, errorCount },
    'Completed recalculating promotional buy-boxes and enqueuing search upserts',
  );

  await searchIndexQueue.close();
  await redis.quit();
  await prisma.$disconnect();

  if (errorCount > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  log.error({ err }, 'Promotional buy-box recalculation script failed');
  process.exit(1);
});

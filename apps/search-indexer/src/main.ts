import { setTimeout as sleep } from 'node:timers/promises';
import { Redis } from 'ioredis';
import { Worker } from 'bullmq';
import { Meilisearch } from 'meilisearch';
import { createLogger } from '@shopnetic/observability';
import { QueueName, type SearchIndexJob } from '@shopnetic/events';
import { clearSearchReceipt, DB_POOL_SIZE, getPrismaClient } from '@shopnetic/db';
import { loadSearchIndexerEnv } from './config/env.js';
import { setupMeilisearchIndex } from './meilisearch/setup.js';
import { createSearchIndexProcessor } from './indexer/search-index-processor.js';
import { createWriteOrder } from './indexer/write-order.js';

const log = createLogger({ service: 'search-indexer' });

async function main(): Promise<void> {
  const env = loadSearchIndexerEnv();
  const prisma = getPrismaClient(DB_POOL_SIZE.searchIndexer);

  // Initialize Meilisearch client
  const meilisearch = new Meilisearch({
    host: env.MEILISEARCH_HOST,
    apiKey: env.MEILISEARCH_API_KEY,
    // Without it a hanging engine holds every job slot for minutes.
    timeout: 30_000,
  });

  // An index filled before its settings are known has no filters, so jobs wait until this worked.
  for (;;) {
    try {
      await setupMeilisearchIndex(meilisearch, env);
      break;
    } catch (err) {
      log.error({ err }, 'search engine not ready; trying again in 10 seconds');
      await sleep(10_000);
    }
  }

  // Redis connection for BullMQ Worker
  const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

  const processor = createSearchIndexProcessor({
    prisma,
    meilisearch,
    env,
    order: createWriteOrder(connection, env.MEILISEARCH_INDEX_PRODUCTS),
  });

  const worker = new Worker<SearchIndexJob>(
    QueueName.SEARCH_INDEX,
    async (job) => {
      await processor(job);
      await clearSearchReceipt(prisma, job.id);
    },
    { connection, concurrency: env.CONCURRENCY },
  );

  worker.on('ready', () => {
    log.info(
      { queue: QueueName.SEARCH_INDEX, concurrency: env.CONCURRENCY },
      'search index worker ready',
    );
  });

  worker.on('completed', (job) => {
    log.debug({ jobId: job.id, action: job.data.action }, 'search index job completed');
  });

  worker.on('failed', (job, err) => {
    log.error({ jobId: job?.id, action: job?.data.action, err }, 'search index job failed');
  });

  const shutdown = async (signal: string) => {
    log.info({ signal }, 'shutting down search indexer worker');
    try {
      await worker.close();
      await connection.quit();
      await prisma.$disconnect();
      log.info('search indexer shutdown complete');
      process.exit(0);
    } catch (err) {
      log.error({ err }, 'error during search indexer shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

void main();

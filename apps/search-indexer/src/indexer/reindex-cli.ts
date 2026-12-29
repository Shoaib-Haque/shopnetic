import { Redis } from 'ioredis';
import { Meilisearch } from 'meilisearch';
import { getPrismaClient } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import { loadSearchIndexerEnv } from '../config/env.js';
import { setupMeilisearchIndex } from '../meilisearch/setup.js';
import { reindexAll } from './reindex.js';
import { createVariantWriter } from './variant-writer.js';
import { createWriteOrder } from './write-order.js';

const log = createLogger({ service: 'search-indexer-reindex-cli' });

async function main(): Promise<void> {
  const env = loadSearchIndexerEnv();
  const prisma = getPrismaClient();
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 3 });
  try {
    const meilisearch = new Meilisearch({
      host: env.MEILISEARCH_HOST,
      apiKey: env.MEILISEARCH_API_KEY,
    });
    await setupMeilisearchIndex(meilisearch, env);
    const ctx = { prisma, meilisearch, env };
    const order = createWriteOrder(redis, env.MEILISEARCH_INDEX_PRODUCTS);
    const result = await reindexAll(ctx, createVariantWriter(ctx, order), (done) =>
      log.info({ ...done }, 'reindex progress'),
    );
    log.info({ ...result }, 'reindex finished');
  } finally {
    redis.disconnect();
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  log.error({ err }, 'reindex failed; run it again, it starts from the beginning');
  process.exitCode = 1;
});

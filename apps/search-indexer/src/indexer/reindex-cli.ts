import { Meilisearch } from 'meilisearch';
import { getPrismaClient } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import { loadSearchIndexerEnv } from '../config/env.js';
import { setupMeilisearchIndex } from '../meilisearch/setup.js';
import { reindexAll } from './reindex.js';
import { createVariantWriter } from './variant-writer.js';

const log = createLogger({ service: 'search-indexer-reindex-cli' });

async function main(): Promise<void> {
  const env = loadSearchIndexerEnv();
  const prisma = getPrismaClient();
  try {
    const meilisearch = new Meilisearch({
      host: env.MEILISEARCH_HOST,
      apiKey: env.MEILISEARCH_API_KEY,
    });
    await setupMeilisearchIndex(meilisearch, env);
    const ctx = { prisma, meilisearch, env };
    const result = await reindexAll(ctx, createVariantWriter(ctx), (done) =>
      log.info({ ...done }, 'reindex progress'),
    );
    log.info({ ...result }, 'reindex finished');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  log.error({ err }, 'reindex failed; run it again, it starts from the beginning');
  process.exitCode = 1;
});

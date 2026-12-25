import { Meilisearch } from 'meilisearch';
import { getPrismaClient } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import { loadSearchIndexerEnv } from '../config/env.js';
import { setupMeilisearchIndex } from '../meilisearch/setup.js';
import { buildSearchDocumentForVariant } from './document-builder.js';

const log = createLogger({ service: 'search-indexer-reindex-cli' });

async function main() {
  const env = loadSearchIndexerEnv();
  const prisma = getPrismaClient();

  const meilisearch = new Meilisearch({
    host: env.MEILISEARCH_HOST,
    apiKey: env.MEILISEARCH_API_KEY,
  });

  await setupMeilisearchIndex(meilisearch, env);

  const variants = await prisma.variant.findMany({
    where: {
      status: 'active',
      deletedAt: null,
      product: {
        status: 'active',
        deletedAt: null,
      },
    },
    select: { id: true },
  });

  log.info({ count: variants.length }, 'Found active variants in PostgreSQL');

  const docs = [];
  for (const v of variants) {
    const doc = await buildSearchDocumentForVariant(prisma, v.id, {
      storagePublicBaseUrl: env.STORAGE_PUBLIC_BASE_URL,
    });
    if (doc) docs.push(doc);
  }

  log.info({ count: docs.length }, 'Built search documents');
  if (docs.length > 0) {
    const res = await meilisearch
      .index(env.MEILISEARCH_INDEX_PRODUCTS)
      .addDocuments(docs, { primaryKey: 'id' });
    log.info({ taskUid: res.taskUid }, 'Meilisearch documents addition queued');
  }

  await prisma.$disconnect();
  log.info('Reindex CLI completed successfully');
}

void main();

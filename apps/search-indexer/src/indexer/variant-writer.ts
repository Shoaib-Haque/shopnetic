import type { SearchDocument } from '@shopnetic/contracts';
import type { PrismaClient } from '@shopnetic/db';
import type { Meilisearch } from 'meilisearch';
import type { SearchIndexerEnv } from '../config/env.js';
import { buildSearchDocumentForVariant } from './document-builder.js';

export interface WriterContext {
  prisma: PrismaClient;
  meilisearch: Meilisearch;
  env: Pick<SearchIndexerEnv, 'MEILISEARCH_INDEX_PRODUCTS' | 'STORAGE_PUBLIC_BASE_URL'>;
}

export interface WriteResult {
  written: number;
  removed: number;
}

export interface VariantWriter {
  /** Makes the index say about these variants what the database says; one no longer sold leaves it. */
  write(variantIds: readonly string[]): Promise<WriteResult>;
  /** Removes every document of a product, also of variants that no longer exist. */
  removeProduct(productId: string): Promise<void>;
}

/** Documents per request to the search engine. */
const BATCH_SIZE = 200;
/** Documents built at the same time; below the connection limit of this process. */
const BUILD_CONCURRENCY = 4;
/** A task that takes longer fails the job, and the job is tried again. */
const TASK_TIMEOUT_MS = 120_000;

interface PendingTask {
  waitTask(options: { timeout: number; interval: number }): Promise<{
    status: string;
    error: { message: string } | null;
  }>;
}

/** The engine only says "accepted" at first; a task can still fail, for example on a full disk. */
async function finished(task: PendingTask): Promise<void> {
  const done = await task.waitTask({ timeout: TASK_TIMEOUT_MS, interval: 50 });
  if (done.status !== 'succeeded') {
    throw new Error(`search engine task ${done.status}: ${done.error?.message ?? 'no reason'}`);
  }
}

export function createVariantWriter({ prisma, meilisearch, env }: WriterContext): VariantWriter {
  const index = meilisearch.index<SearchDocument>(env.MEILISEARCH_INDEX_PRODUCTS);

  async function build(ids: readonly string[]) {
    const docs: SearchDocument[] = [];
    const gone: string[] = [];
    const queue = [...ids];
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        const doc = await buildSearchDocumentForVariant(prisma, id, {
          storagePublicBaseUrl: env.STORAGE_PUBLIC_BASE_URL,
        });
        if (doc) docs.push(doc);
        else gone.push(id);
      }
    };
    await Promise.all(Array.from({ length: Math.min(BUILD_CONCURRENCY, ids.length) }, worker));
    return { docs, gone };
  }

  return {
    async write(variantIds) {
      const result: WriteResult = { written: 0, removed: 0 };
      for (let i = 0; i < variantIds.length; i += BATCH_SIZE) {
        const { docs, gone } = await build(variantIds.slice(i, i + BATCH_SIZE));
        const tasks: PendingTask[] = [];
        if (docs.length > 0) tasks.push(index.addDocuments(docs, { primaryKey: 'id' }));
        if (gone.length > 0) tasks.push(index.deleteDocuments(gone));
        await Promise.all(tasks.map(finished));
        result.written += docs.length;
        result.removed += gone.length;
      }
      return result;
    },

    async removeProduct(productId) {
      await finished(index.deleteDocuments({ filter: `productId = "${productId}"` }));
    },
  };
}

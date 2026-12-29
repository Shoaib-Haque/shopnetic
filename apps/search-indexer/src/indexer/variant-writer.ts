import { setTimeout as sleep } from 'node:timers/promises';
import type { SearchDocument } from '@shopnetic/contracts';
import type { PrismaClient } from '@shopnetic/db';
import type { Meilisearch } from 'meilisearch';
import type { SearchIndexerEnv } from '../config/env.js';
import { buildSearchDocumentForVariant } from './document-builder.js';
import type { WriteOrder } from './write-order.js';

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
/** Writes of one variant that others keep overtaking; after that the job is tried again later. */
const MAX_ROUNDS = 10;

interface PendingTask extends PromiseLike<unknown> {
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

export function createVariantWriter(
  { prisma, meilisearch, env }: WriterContext,
  order: WriteOrder,
): VariantWriter {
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

  async function writeBatch(variantIds: readonly string[]): Promise<WriteResult> {
    let ids = [...new Set(variantIds)];
    const written = new Set<string>();
    const removed = new Set<string>();
    const accepted: PendingTask[] = [];
    for (let round = 1; ids.length > 0; round++) {
      if (round > MAX_ROUNDS)
        throw new Error(`variants change too fast to index: ${ids.join(', ')}`);
      const taken = await order.begin(ids);
      const { docs, gone } = await build(ids);
      const tasks: PendingTask[] = [];
      if (docs.length > 0) tasks.push(index.addDocuments(docs, { primaryKey: 'id' }));
      if (gone.length > 0) tasks.push(index.deleteDocuments(gone));
      // The engine works through its tasks in the order it accepted them, so that is the moment to
      // compare; whether they succeed is awaited at the end.
      await Promise.all(tasks);
      accepted.push(...tasks);
      for (const { id } of docs) {
        written.add(id);
        removed.delete(id);
      }
      for (const id of gone) {
        removed.add(id);
        written.delete(id);
      }
      ids = await order.overtaken(taken);
      // Two writers must not keep overtaking each other in step.
      if (ids.length > 0) await sleep(Math.random() * 100 * round);
    }
    await Promise.all(accepted.map(finished));
    return { written: written.size, removed: removed.size };
  }

  return {
    async write(variantIds) {
      const result: WriteResult = { written: 0, removed: 0 };
      for (let i = 0; i < variantIds.length; i += BATCH_SIZE) {
        const done = await writeBatch(variantIds.slice(i, i + BATCH_SIZE));
        result.written += done.written;
        result.removed += done.removed;
      }
      return result;
    },

    async removeProduct(productId) {
      await finished(index.deleteDocuments({ filter: `productId = "${productId}"` }));
    },
  };
}

import type { Job } from 'bullmq';
import type { PrismaClient } from '@shopnetic/db';
import type { Meilisearch } from 'meilisearch';
import type { SearchIndexJob } from '@shopnetic/events';
import type { SearchDocument } from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';
import { buildSearchDocumentForVariant } from './document-builder.js';
import type { SearchIndexerEnv } from '../config/env.js';

const log = createLogger({ service: 'search-index-processor' });

export interface ProcessorContext {
  prisma: PrismaClient;
  meilisearch: Meilisearch;
  env: SearchIndexerEnv;
}

export function createSearchIndexProcessor(ctx: ProcessorContext) {
  const { prisma, meilisearch, env } = ctx;
  const index = meilisearch.index(env.MEILISEARCH_INDEX_PRODUCTS);

  return async function processSearchIndexJob(job: Job<SearchIndexJob>): Promise<void> {
    const data = job.data;
    log.info(
      { jobId: job.id, action: data.action, variantId: data.variantId, productId: data.productId },
      'processing search index job',
    );

    switch (data.action) {
      case 'upsert': {
        await handleUpsert(data);
        break;
      }
      case 'delete': {
        await handleDelete(data);
        break;
      }
      case 'reindex_all': {
        await handleReindexAll();
        break;
      }
      case 'reindex_seller': {
        await handleReindexSeller(data);
        break;
      }
      case 'reindex_category': {
        await handleReindexCategory(data);
        break;
      }
      default: {
        log.warn({ action: (data as { action: string }).action }, 'unknown search index action');
      }
    }
  };

  async function handleReindexSeller(data: SearchIndexJob): Promise<void> {
    if (!data.sellerId) {
      log.warn('reindex_seller called without sellerId');
      return;
    }

    log.info({ sellerId: data.sellerId }, 'reindexing variants for seller');

    // Find all distinct variantIds of that seller's offers (any status, so a suspended seller's slugs get removed)
    const offers = await prisma.offer.findMany({
      where: { sellerId: data.sellerId },
      select: { variantId: true },
      distinct: ['variantId'],
    });

    const variantIds = offers.map((o) => o.variantId);
    if (variantIds.length === 0) {
      log.info({ sellerId: data.sellerId }, 'seller has no offers; nothing to reindex');
      return;
    }

    log.info(
      { sellerId: data.sellerId, count: variantIds.length },
      'found variants to reindex for seller',
    );

    await rewriteVariants(variantIds);

    log.info(
      { sellerId: data.sellerId, count: variantIds.length },
      'finished reindexing seller variants',
    );
  }

  /** A department's name, colour and address are in each product's document (plan/54 SR-T3). */
  async function handleReindexCategory(data: SearchIndexJob): Promise<void> {
    if (!data.categoryId) {
      log.warn('reindex_category called without categoryId');
      return;
    }
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      SELECT v.id::text AS id
      FROM catalog.category self
      JOIN catalog.category c ON c.path <@ self.path
      JOIN catalog.product p ON p.category_id = c.id AND p.status = 'active' AND p.deleted_at IS NULL
      JOIN catalog.variant v ON v.product_id = p.id AND v.status = 'active' AND v.deleted_at IS NULL
      WHERE self.id = ${data.categoryId}::uuid
      ORDER BY v.id`;
    await rewriteVariants(rows.map((r) => r.id));
    log.info({ categoryId: data.categoryId, count: rows.length }, 'reindexed category variants');
  }

  /** Writes these variants' documents again; one that is no longer sold leaves the index. */
  async function rewriteVariants(variantIds: string[]): Promise<void> {
    const batchSize = 50;
    for (let i = 0; i < variantIds.length; i += batchSize) {
      const batchIds = variantIds.slice(i, i + batchSize);
      const docs: SearchDocument[] = [];

      for (const variantId of batchIds) {
        const doc = await buildSearchDocumentForVariant(prisma, variantId, {
          storagePublicBaseUrl: env.STORAGE_PUBLIC_BASE_URL,
        });
        if (doc) {
          docs.push(doc);
        } else {
          try {
            await index.deleteDocument(variantId);
          } catch {
            // Ignore if document not present
          }
        }
      }

      if (docs.length > 0) {
        await index.addDocuments(docs, { primaryKey: 'id' });
      }
    }
  }

  async function handleUpsert(job: SearchIndexJob): Promise<void> {
    let data = job;
    if (!data.variantId && !data.productId && data.offerId) {
      const offer = await prisma.offer.findUnique({
        where: { id: data.offerId },
        select: { variantId: true },
      });
      if (!offer) {
        log.info({ offerId: data.offerId }, 'offer not found; nothing to index');
        return;
      }
      data = { ...data, variantId: offer.variantId };
    }

    if (data.variantId) {
      const doc = await buildSearchDocumentForVariant(prisma, data.variantId, {
        storagePublicBaseUrl: env.STORAGE_PUBLIC_BASE_URL,
      });
      if (!doc) {
        log.info(
          { variantId: data.variantId },
          'variant not found or inactive; deleting from index',
        );
        try {
          await index.deleteDocument(data.variantId);
        } catch {
          // Ignore if document not present
        }
        return;
      }
      await index.addDocuments([doc], { primaryKey: 'id' });
      log.info({ variantId: data.variantId }, 'variant search document indexed');
      return;
    }

    if (data.productId) {
      const product = await prisma.product.findUnique({
        where: { id: data.productId },
        select: { id: true, status: true, deletedAt: true },
      });

      if (!product || product.deletedAt || product.status !== 'active') {
        log.info(
          { productId: data.productId },
          'product inactive or deleted; pruning variants from index',
        );
        try {
          await index.deleteDocuments({ filter: `productId = "${data.productId}"` });
        } catch (err) {
          log.warn(
            { err, productId: data.productId },
            'failed to delete variants by product filter',
          );
        }
        return;
      }

      const variants = await prisma.variant.findMany({
        where: { productId: data.productId, status: 'active', deletedAt: null },
        select: { id: true },
      });

      const docs: SearchDocument[] = [];
      for (const v of variants) {
        const doc = await buildSearchDocumentForVariant(prisma, v.id, {
          storagePublicBaseUrl: env.STORAGE_PUBLIC_BASE_URL,
        });
        if (doc) docs.push(doc);
      }

      if (docs.length > 0) {
        await index.addDocuments(docs, { primaryKey: 'id' });
        log.info({ productId: data.productId, count: docs.length }, 'product variants indexed');
      }
    }
  }

  async function handleDelete(data: SearchIndexJob): Promise<void> {
    if (data.variantId) {
      try {
        await index.deleteDocument(data.variantId);
        log.info({ variantId: data.variantId }, 'variant deleted from search index');
      } catch {
        // Ignore if document not present
      }
      return;
    }

    if (data.productId) {
      try {
        await index.deleteDocuments({ filter: `productId = "${data.productId}"` });
        log.info({ productId: data.productId }, 'product variants removed from search index');
      } catch (err) {
        log.warn({ err, productId: data.productId }, 'failed to delete documents for product');
      }
    }
  }

  async function handleReindexAll(): Promise<void> {
    log.info('initiating full reindex of active variants');
    const batchSize = 100;
    let cursor: string | undefined;
    let totalIndexed = 0;

    while (true) {
      const variants: { id: string }[] = await prisma.variant.findMany({
        take: batchSize,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        where: {
          status: 'active',
          deletedAt: null,
          product: {
            status: 'active',
            deletedAt: null,
          },
        },
        orderBy: { id: 'asc' },
        select: { id: true },
      });

      if (variants.length === 0) break;

      const docs: SearchDocument[] = [];
      for (const v of variants) {
        const doc = await buildSearchDocumentForVariant(prisma, v.id, {
          storagePublicBaseUrl: env.STORAGE_PUBLIC_BASE_URL,
        });
        if (doc) docs.push(doc);
      }

      if (docs.length > 0) {
        await index.addDocuments(docs, { primaryKey: 'id' });
        totalIndexed += docs.length;
      }

      cursor = variants[variants.length - 1]?.id;
      log.info({ totalIndexed, currentBatch: variants.length }, 'reindex progress');
    }

    log.info({ totalIndexed }, 'full reindex completed');
  }
}

import type { Job } from 'bullmq';
import type { PrismaClient } from '@shopnetic/db';
import type { Meilisearch } from 'meilisearch';
import type { SearchIndexJob } from '@shopnetic/events';
import { createLogger } from '@shopnetic/observability';
import type { SearchIndexerEnv } from '../config/env.js';
import { reindexAll } from './reindex.js';
import { createVariantWriter } from './variant-writer.js';
import type { WriteOrder } from './write-order.js';

const log = createLogger({ service: 'search-index-processor' });

export interface ProcessorContext {
  prisma: PrismaClient;
  meilisearch: Meilisearch;
  env: SearchIndexerEnv;
  order: WriteOrder;
}

export function createSearchIndexProcessor(ctx: ProcessorContext) {
  const { prisma } = ctx;
  const writer = createVariantWriter(ctx, ctx.order);

  return async function processSearchIndexJob(job: Job<SearchIndexJob>): Promise<void> {
    const data = job.data;
    log.info(
      { jobId: job.id, action: data.action, variantId: data.variantId, productId: data.productId },
      'processing search index job',
    );

    switch (data.action) {
      // The database decides for both, so a late `delete` cannot remove a variant that is sold again.
      case 'upsert':
      case 'delete': {
        await handleUpsert(data);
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
      case 'reindex_brand': {
        await handleReindexBrand(data);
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

    await writer.write(variantIds);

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
    await writer.write(rows.map((r) => r.id));
    log.info({ categoryId: data.categoryId, count: rows.length }, 'reindexed category variants');
  }

  /** A brand's name and address are in each product's document (RV-20). */
  async function handleReindexBrand(data: SearchIndexJob): Promise<void> {
    if (!data.brandId) {
      log.warn('reindex_brand called without brandId');
      return;
    }
    const rows = await prisma.variant.findMany({
      where: { product: { brandId: data.brandId } },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    await writer.write(rows.map((r) => r.id));
    log.info({ brandId: data.brandId, count: rows.length }, 'reindexed brand variants');
  }

  async function handleUpsert(data: SearchIndexJob): Promise<void> {
    if (data.variantId) {
      await writer.write([data.variantId]);
      return;
    }
    if (data.productId) {
      await rewriteProduct(data.productId);
      return;
    }
    if (data.offerId) {
      const offer = await prisma.offer.findUnique({
        where: { id: data.offerId },
        select: { variantId: true },
      });
      if (offer) await writer.write([offer.variantId]);
      else log.info({ offerId: data.offerId }, 'offer not found; nothing to index');
    }
  }

  /** Every variant, also inactive ones: the writer removes those that are no longer sold. */
  async function rewriteProduct(productId: string): Promise<void> {
    const variants = await prisma.variant.findMany({
      where: { productId },
      select: { id: true },
    });
    if (variants.length === 0) await writer.removeProduct(productId);
    else await writer.write(variants.map((v) => v.id));
  }

  async function handleReindexAll(): Promise<void> {
    log.info('initiating full reindex of active variants');
    const result = await reindexAll(ctx, writer, (done) =>
      log.info({ ...done }, 'reindex progress'),
    );
    log.info({ ...result }, 'full reindex completed');
  }
}

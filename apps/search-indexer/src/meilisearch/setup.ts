import { Meilisearch } from 'meilisearch';
import { createLogger } from '@shopnetic/observability';
import type { SearchIndexerEnv } from '../config/env.js';

const log = createLogger({ service: 'meilisearch-setup' });

export async function setupMeilisearchIndex(
  client: Meilisearch,
  env: SearchIndexerEnv,
): Promise<void> {
  const indexUid = env.MEILISEARCH_INDEX_PRODUCTS;
  log.info({ indexUid }, 'ensuring meilisearch index exists and settings are applied');

  try {
    await client.getIndex(indexUid);
  } catch (err: unknown) {
    const isNotFound =
      err &&
      typeof err === 'object' &&
      'code' in err &&
      (err as { code: string }).code === 'index_not_found';
    if (isNotFound || (err instanceof Error && err.message.includes('not found'))) {
      log.info({ indexUid }, 'index does not exist; creating with primaryKey "id"');
      await client.createIndex(indexUid, { primaryKey: 'id' });
    } else {
      throw err;
    }
  }

  const index = client.index(indexUid);

  // Configure searchable, filterable, sortable attributes and ranking rules
  await index.updateSettings({
    searchableAttributes: [
      'title',
      'brandName',
      'categoryName',
      'categoryPath',
      'sku',
      'attributes',
      'description',
    ],
    filterableAttributes: [
      // `productId` backs the per-query `distinct` (one listing card per product).
      'productId',
      'categoryId',
      'categoryPath',
      'brandId',
      'brandSlug',
      'attributes',
      'inStock',
      // plan/51 DG-T57: "Digital only" filter.
      'isDigital',
      // plan/54 SR-D20: "On sale" filter, and the same inside one shop.
      'onSale',
      'onSaleSellerSlugs',
      'isActive',
      'priceRangeMinor.min',
      'priceRangeMinor.max',
      'buyBoxPriceMinor',
      'ratingAvg',
      'ratingCount',
      'weightedRating',
      'sellerCount',
      // Shop page: products a shop sells / has in stock.
      'sellerSlugs',
      'inStockSellerSlugs',
    ],
    sortableAttributes: [
      'priceRangeMinor.min',
      // Tie-breaker for "Price: High to Low" (search.service sortBy price_desc).
      'priceRangeMinor.max',
      'buyBoxPriceMinor',
      'createdAt',
      'ratingAvg',
      'ratingCount',
      'weightedRating',
      'sellerCount',
      // plan/43 BM4: kept for a later "seller rating" sort; no UI uses it yet.
      'buyBoxSellerRatingAvg',
    ],
    rankingRules: ['words', 'typo', 'proximity', 'attribute', 'sort', 'exactness'],
    pagination: {
      maxTotalHits: 5000,
    },
    faceting: {
      maxValuesPerFacet: 10000,
    },
  });

  log.info({ indexUid }, 'meilisearch index settings configured successfully');
}

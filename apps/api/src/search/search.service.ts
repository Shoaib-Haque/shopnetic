import { Inject, Injectable } from '@nestjs/common';
import { Meilisearch } from 'meilisearch';
import type {
  SearchQueryRequest,
  SearchQueryResponse,
  SearchDocument,
  SearchCategoryFacet,
  SearchBrandFacet,
  SearchFacetBucket,
} from '@shopnetic/contracts';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { SearchIndexQueueService } from '../queue/search-index-queue.service.js';
import { createLogger } from '@shopnetic/observability';

const log = createLogger({ service: 'search-service' });

@Injectable()
export class SearchService {
  private readonly client: Meilisearch;
  private readonly indexUid: string;

  constructor(
    @Inject(API_ENV) env: ApiEnv,
    private readonly searchIndexQueue: SearchIndexQueueService,
  ) {
    this.client = new Meilisearch({
      host: env.MEILISEARCH_HOST,
      apiKey: env.MEILISEARCH_API_KEY,
    });
    this.indexUid = env.MEILISEARCH_INDEX_PRODUCTS;
  }

  async search(request: SearchQueryRequest): Promise<SearchQueryResponse> {
    const page = request.page ?? 1;
    const limit = request.limit ?? 24;
    const offset = (page - 1) * limit;

    const filterClauses: string[] = ['isActive = true'];

    if (request.inStockOnly) {
      filterClauses.push('inStock = true');
    }

    if (request.categoryId) {
      filterClauses.push(`categoryId = "${request.categoryId}"`);
    }

    if (request.categoryPath) {
      filterClauses.push(`categoryPath = "${request.categoryPath}"`);
    }

    if (request.brandIds && request.brandIds.length > 0) {
      const ids = request.brandIds.map((id) => `"${id}"`).join(', ');
      filterClauses.push(`brandId IN [${ids}]`);
    }

    if (request.minPrice != null) {
      filterClauses.push(`buyBoxPriceMinor >= ${request.minPrice}`);
    }

    if (request.maxPrice != null) {
      filterClauses.push(`buyBoxPriceMinor <= ${request.maxPrice}`);
    }

    if (request.attributes) {
      for (const [key, values] of Object.entries(request.attributes)) {
        if (Array.isArray(values) && values.length > 0) {
          const vals = values.map((v) => `"${v}"`).join(', ');
          filterClauses.push(`attributes.${key} IN [${vals}]`);
        }
      }
    }

    let sort: string[] | undefined;
    switch (request.sortBy) {
      case 'price_asc':
        sort = ['buyBoxPriceMinor:asc', 'priceRangeMinor.min:asc'];
        break;
      case 'price_desc':
        sort = ['buyBoxPriceMinor:desc', 'priceRangeMinor.max:desc'];
        break;
      case 'newest':
        sort = ['createdAt:desc'];
        break;
      case 'best_selling':
        sort = ['sellerCount:desc'];
        break;
      case 'relevance':
      default:
        sort = undefined;
        break;
    }

    try {
      const index = this.client.index<SearchDocument>(this.indexUid);
      const searchParams: {
        filter?: string;
        sort?: string[];
        limit: number;
        offset: number;
        facets: string[];
      } = {
        limit,
        offset,
        facets: ['brandSlug', 'categoryPath', 'inStock'],
      };
      if (filterClauses.length > 0) {
        searchParams.filter = filterClauses.join(' AND ');
      }
      if (sort) {
        searchParams.sort = sort;
      }

      const searchRes = await index.search(request.q || '', searchParams);

      const estimatedTotal = searchRes.estimatedTotalHits;
      const exactTotal =
        'totalHits' in searchRes ? (searchRes as { totalHits: number }).totalHits : undefined;
      const totalHits = estimatedTotal ?? exactTotal ?? searchRes.hits.length;
      const totalPages = Math.ceil(totalHits / limit);

      const categoryFacets: SearchCategoryFacet[] = [];
      const brandFacets: SearchBrandFacet[] = [];
      const attributeFacets: Record<string, SearchFacetBucket[]> = {};

      const distribution = searchRes.facetDistribution;
      if (distribution) {
        if (distribution.categoryPath) {
          for (const [catSlug, count] of Object.entries(distribution.categoryPath)) {
            categoryFacets.push({
              id: catSlug,
              name: catSlug,
              path: catSlug,
              count,
            });
          }
        }
        if (distribution.brandSlug) {
          for (const [bSlug, count] of Object.entries(distribution.brandSlug)) {
            brandFacets.push({
              id: bSlug,
              name: bSlug,
              count,
            });
          }
        }
      }

      const priceStats = {
        min: searchRes.facetStats?.buyBoxPriceMinor?.min ?? 0,
        max: searchRes.facetStats?.buyBoxPriceMinor?.max ?? 0,
      };

      return {
        hits: searchRes.hits,
        totalHits,
        page,
        totalPages,
        limit,
        facets: {
          categories: categoryFacets,
          brands: brandFacets,
          attributes: attributeFacets,
          priceStats,
        },
        zeroResults: totalHits === 0,
        suggestion: null,
      };
    } catch (err) {
      log.error({ err, request }, 'error executing meilisearch query');
      return {
        hits: [],
        totalHits: 0,
        page,
        totalPages: 0,
        limit,
        facets: {
          categories: [],
          brands: [],
          attributes: {},
          priceStats: { min: 0, max: 0 },
        },
        zeroResults: true,
        suggestion: null,
      };
    }
  }

  async getStatus(): Promise<{
    numberOfDocuments: number;
    isIndexing: boolean;
    healthy: boolean;
  }> {
    try {
      const isHealthy = await this.client.isHealthy();
      const index = this.client.index(this.indexUid);
      const stats = await index.getStats();
      return {
        numberOfDocuments: stats.numberOfDocuments,
        isIndexing: stats.isIndexing,
        healthy: isHealthy,
      };
    } catch (err) {
      log.error({ err }, 'failed to query meilisearch status');
      return {
        numberOfDocuments: 0,
        isIndexing: false,
        healthy: false,
      };
    }
  }

  async triggerReindex(): Promise<void> {
    log.info('reindex requested via admin api; enqueuing reindex_all job');
    await this.searchIndexQueue.enqueueReindexAll();
  }
}

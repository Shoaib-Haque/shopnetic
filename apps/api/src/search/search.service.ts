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
import { PrismaService } from '../prisma/prisma.service.js';
import { AppError } from '../common/app-error.js';
import { createLogger } from '@shopnetic/observability';

const log = createLogger({ service: 'search-service' });

@Injectable()
export class SearchService {
  private readonly client: Meilisearch;
  private readonly indexUid: string;

  constructor(
    @Inject(API_ENV) env: ApiEnv,
    private readonly searchIndexQueue: SearchIndexQueueService,
    private readonly prisma: PrismaService,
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

    const filter = buildSearchFilter(request);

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

    const query = {
      filter,
      ...(sort ? { sort } : {}),
      // Exhaustive pagination (page/hitsPerPage), not offset/limit: with
      // `distinct`, Meilisearch only counts totals and facets per *product*
      // in this mode — offset/limit falls back to per-variant estimates.
      page,
      hitsPerPage: limit,
      // Documents are per-variant; a listing shows each product once — the
      // best-ranked variant under the current sort/filter represents it.
      distinct: 'productId',
      // `buyBoxPriceMinor` is requested for its facetStats (price range), not its distribution.
      facets: ['brandSlug', 'categoryPath', 'inStock', 'buyBoxPriceMinor'],
    };
    const brandFiltered = Boolean(request.brandIds?.length || request.brandSlugs?.length);

    let searchRes;
    let brandDistribution: Record<string, number> | undefined;
    try {
      if (!brandFiltered) {
        searchRes = await this.client
          .index<SearchDocument>(this.indexUid)
          .search(request.q || '', query);
        brandDistribution = searchRes.facetDistribution?.['brandSlug'];
      } else {
        // Disjunctive brand facet: brand counts ignore the brand filter itself,
        // so picking "Bose" still lists the other brands to add (OR within brands).
        const { results } = await this.client.multiSearch({
          queries: [
            { indexUid: this.indexUid, q: request.q || '', ...query },
            {
              indexUid: this.indexUid,
              q: request.q || '',
              filter: buildSearchFilter(request, { omitBrands: true }),
              page: 1,
              hitsPerPage: 0,
              distinct: 'productId',
              facets: ['brandSlug'],
            },
          ],
        });
        const [main, brandsOnly] = results;
        if (!main) throw new Error('multi-search returned no results');
        searchRes = main as typeof main & { hits: SearchDocument[] };
        brandDistribution = brandsOnly?.facetDistribution?.['brandSlug'];
      }
    } catch (err) {
      log.error({ err, request }, 'error executing meilisearch query');
      // A failed search is not "zero results" — surface it so clients can show
      // an error state (plan/CODING-RULES.md section E5).
      throw new AppError('SEARCH_UNAVAILABLE', 503, {
        detail: 'search engine unavailable',
        cause: err,
      });
    }

    const totalHits =
      ('totalHits' in searchRes ? searchRes.totalHits : undefined) ??
      ('estimatedTotalHits' in searchRes ? searchRes.estimatedTotalHits : undefined) ??
      searchRes.hits.length;
    const totalPages = Math.ceil(totalHits / limit);

    const categoryFacets: SearchCategoryFacet[] = [];
    const brandFacets: SearchBrandFacet[] = [];
    const attributeFacets: Record<string, SearchFacetBucket[]> = {};

    const distribution = searchRes.facetDistribution;
    if (distribution?.categoryPath) {
      for (const [catSlug, count] of Object.entries(distribution.categoryPath)) {
        categoryFacets.push({ id: catSlug, name: catSlug, path: catSlug, count });
      }
    }
    // Selected brands always come back (count 0 if another filter excludes
    // them), so the shopper can still see and un-tick them.
    const entries = Object.entries(brandDistribution ?? {});
    for (const slug of request.brandSlugs ?? []) {
      if (!entries.some(([s]) => s === slug)) entries.push([slug, 0]);
    }
    if (entries.length > 0) {
      const names = await this.brandNamesBySlug(entries.map(([slug]) => slug));
      for (const [slug, count] of entries) {
        brandFacets.push({ id: slug, slug, name: names.get(slug) ?? slug, count });
      }
      brandFacets.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    }

    const priceStats = {
      min: searchRes.facetStats?.['buyBoxPriceMinor']?.min ?? 0,
      max: searchRes.facetStats?.['buyBoxPriceMinor']?.max ?? 0,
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
  }

  /** Display names for brand facet slugs (the index only facets on slug). Best-effort. */
  private async brandNamesBySlug(slugs: string[]): Promise<Map<string, string>> {
    if (slugs.length === 0) return new Map();
    try {
      const rows = await this.prisma.brand.findMany({
        where: { slug: { in: slugs } },
        select: { slug: true, name: true },
      });
      return new Map(rows.map((r) => [r.slug, r.name]));
    } catch (err) {
      log.warn({ err }, 'brand facet name lookup failed; falling back to slugs');
      return new Map();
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

/**
 * Quote a value for a Meilisearch filter expression. User input (category
 * slug, brand slug, attribute value) must never be able to close the string
 * and append its own filter clause.
 */
export function quoteFilterValue(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Attribute keys are interpolated unquoted — allow only plain identifiers. */
const ATTRIBUTE_KEY = /^[A-Za-z0-9_-]{1,64}$/;

export function buildSearchFilter(
  request: SearchQueryRequest,
  opts: { omitBrands?: boolean } = {},
): string {
  const clauses: string[] = ['isActive = true'];
  if (request.sellerSlug) {
    // Shop page: this shop's products, and "in stock" means *its* stock.
    const shop = quoteFilterValue(request.sellerSlug);
    clauses.push(request.inStockOnly ? `inStockSellerSlugs = ${shop}` : `sellerSlugs = ${shop}`);
  } else if (request.inStockOnly) {
    clauses.push('inStock = true');
  }
  if (request.categoryId) clauses.push(`categoryId = ${quoteFilterValue(request.categoryId)}`);
  if (request.categoryPath) {
    clauses.push(`categoryPath = ${quoteFilterValue(request.categoryPath)}`);
  }
  if (!opts.omitBrands && request.brandIds && request.brandIds.length > 0) {
    clauses.push(`brandId IN [${request.brandIds.map(quoteFilterValue).join(', ')}]`);
  }
  if (!opts.omitBrands && request.brandSlugs && request.brandSlugs.length > 0) {
    clauses.push(`brandSlug IN [${request.brandSlugs.map(quoteFilterValue).join(', ')}]`);
  }
  if (request.minPrice != null) clauses.push(`buyBoxPriceMinor >= ${request.minPrice}`);
  if (request.maxPrice != null) clauses.push(`buyBoxPriceMinor <= ${request.maxPrice}`);
  if (request.attributes) {
    for (const [key, values] of Object.entries(request.attributes)) {
      if (!ATTRIBUTE_KEY.test(key) || !Array.isArray(values) || values.length === 0) continue;
      clauses.push(`attributes.${key} IN [${values.map(quoteFilterValue).join(', ')}]`);
    }
  }
  return clauses.join(' AND ');
}

import { Inject, Injectable } from '@nestjs/common';
import { Meilisearch, MeilisearchApiError } from 'meilisearch';
import type {
  SearchQueryRequest,
  SearchQueryResponse,
  SearchDocument,
  SearchCategoryFacet,
  SearchBrandFacet,
  SearchFacetBucket,
  SearchSuggestRequest,
  SearchSuggestResponse,
  SearchSuggestBrand,
  SearchSuggestCategory,
  SearchSuggestion,
} from '@shopnetic/contracts';
import { SEARCH_SUGGEST_LIMITS } from '@shopnetic/contracts';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { SearchIndexQueueService } from '../queue/search-index-queue.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { createLogger } from '@shopnetic/observability';
import { SEARCH_TIMEOUT_MS, SearchEngineGuard } from './search-engine-guard.js';
import { TtlCache } from './ttl-cache.js';

const log = createLogger({ service: 'search-service' });

/** The same listing is asked for again and again; stock and price may be this much behind. */
const RESULT_TTL_MS = 15_000;
const NAMES_TTL_MS = 60_000;

/**
 * Without the contract's `priceStats`: no page shows the price range, and asking the search engine for it
 * made a query on 100,000 products four times dearer (RV-16). Readers get the contract's default.
 */
export type SearchResult = Omit<SearchQueryResponse, 'facets'> & {
  facets: Omit<SearchQueryResponse['facets'], 'priceStats'>;
};

@Injectable()
export class SearchService {
  private readonly client: Meilisearch;
  private readonly indexUid: string;
  private readonly engine = new SearchEngineGuard();
  private readonly results = new TtlCache<SearchResult>(RESULT_TTL_MS, 500);
  private readonly brandCounts = new TtlCache<Record<string, number>>(NAMES_TTL_MS, 1);
  private readonly brandNames = new TtlCache<Map<string, string>>(NAMES_TTL_MS, 1);

  constructor(
    @Inject(API_ENV) env: ApiEnv,
    private readonly searchIndexQueue: SearchIndexQueueService,
    private readonly prisma: PrismaService,
  ) {
    this.client = new Meilisearch({
      host: env.MEILISEARCH_HOST,
      apiKey: env.MEILISEARCH_API_KEY,
      timeout: SEARCH_TIMEOUT_MS,
    });
    this.indexUid = env.MEILISEARCH_INDEX_PRODUCTS;
  }

  /**
   * Internal-only lookup by product ID list for merchandising slots (plan/49 CM4).
   * Not exposed as a public search query parameter.
   */
  async findInStockByProductIds(productIds: readonly string[]): Promise<SearchDocument[]> {
    const unique = [...new Set(productIds)];
    if (unique.length === 0) return [];
    const filter = `isActive = true AND inStock = true AND productId IN [${unique.map(quoteFilterValue).join(', ')}]`;
    const res = await this.engine.ask('products by id', () =>
      this.client.index<SearchDocument>(this.indexUid).search('', {
        filter,
        page: 1,
        hitsPerPage: unique.length,
        distinct: 'productId',
      }),
    );
    return res.hits;
  }

  /** Same answer for every visitor, so it is kept for a few seconds. */
  search(request: SearchQueryRequest): Promise<SearchResult> {
    const key = JSON.stringify(Object.entries(request).sort(([a], [b]) => a.localeCompare(b)));
    return this.results.get(key, async () => {
      try {
        return await this.runSearch(request);
      } catch (err) {
        // An index made before the "On sale" filter does not know the field: no products, not an error page.
        if (!request.onSaleOnly || !isUnknownFilter(err)) throw err;
        log.error({ indexUid: this.indexUid }, 'search index has no "On sale" field: reindex it');
        return nothingFound(request);
      }
    });
  }

  private async runSearch(request: SearchQueryRequest): Promise<SearchResult> {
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
      case 'rating_desc':
        // Bayesian weighted rating so a single 5-star review never beats many good reviews (REPORT N2)
        sort = ['weightedRating:desc', 'ratingCount:desc'];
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
      // Only facets that a page shows. Never the price: it has as many values as there are prices.
      facets: ['brandSlug', 'categoryPath'],
    };
    const brandFiltered = Boolean(request.brandIds?.length || request.brandSlugs?.length);

    const { searchRes, brandDistribution } = await this.engine.ask('search', async () => {
      if (!brandFiltered) {
        const res = await this.client
          .index<SearchDocument>(this.indexUid)
          .search(request.q || '', query);
        return { searchRes: res, brandDistribution: res.facetDistribution?.['brandSlug'] };
      }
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
      return {
        searchRes: main as typeof main & { hits: SearchDocument[] },
        brandDistribution: brandsOnly?.facetDistribution?.['brandSlug'],
      };
    });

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
      const names = await this.brandNamesBySlug();
      for (const [slug, count] of entries) {
        brandFacets.push({ id: slug, slug, name: names.get(slug) ?? slug, count });
      }
      brandFacets.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    }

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
      },
      zeroResults: totalHits === 0,
      suggestion: null,
    };
  }

  /**
   * Facet distribution of product counts per brand slug across live indexed products.
   * Single Meilisearch query without retrieving document bodies (hitsPerPage: 0).
   * Filtered by `isActive = true` (B10). Throws 503 if engine is unavailable (B5).
   */
  getBrandProductCounts(): Promise<Record<string, number>> {
    return this.brandCounts.get('all', () => this.loadBrandProductCounts());
  }

  private async loadBrandProductCounts(): Promise<Record<string, number>> {
    const res = await this.engine.ask('brand product counts', () =>
      this.client.index<SearchDocument>(this.indexUid).search('', {
        filter: 'isActive = true',
        page: 1,
        hitsPerPage: 0,
        distinct: 'productId',
        facets: ['brandSlug'],
      }),
    );
    return res.facetDistribution?.['brandSlug'] ?? {};
  }

  /**
   * Product count for a single brand slug across live indexed products.
   * Uses filter: 'brandSlug = "<brandSlug>" AND isActive = true' with hitsPerPage: 0 (B11).
   * Throws 503 if engine is unavailable (B5).
   */
  async getBrandProductCount(brandSlug: string): Promise<number> {
    const res = await this.engine.ask('product count of a brand', () =>
      this.client.index<SearchDocument>(this.indexUid).search('', {
        filter: `brandSlug = ${quoteFilterValue(brandSlug)} AND isActive = true`,
        page: 1,
        hitsPerPage: 0,
        distinct: 'productId',
      }),
    );
    return res.totalHits ?? 0;
  }

  /**
   * Header autocomplete (plan/11 "Autocomplete"). One Meilisearch query on the
   * existing index: the top product hits feed the product rows, the category
   * rows (their leaf categories, counted by the `categoryPath` facet) and the
   * query completions (matching titles / brands / category names). No DB reads.
   */
  async suggest(request: SearchSuggestRequest): Promise<SearchSuggestResponse> {
    const filter = buildSearchFilter(
      request.categoryPath ? { categoryPath: request.categoryPath } : {},
    );
    const brandsAsked = this.suggestBrands(request.q);
    const res = await this.engine.ask('suggest', () =>
      this.client.index<SearchDocument>(this.indexUid).search(request.q, {
        filter,
        limit: SUGGEST_HIT_POOL,
        distinct: 'productId',
        facets: ['categoryPath'],
        attributesToRetrieve: [
          'productId',
          'slug',
          'title',
          'titleI18n',
          'brandName',
          'categoryName',
          'categoryPath',
          'categoryColorToken',
          'primaryImageUrl',
          'buyBoxPriceMinor',
          'buyBoxCurrency',
          'priceRangeMinor',
        ],
      }),
    );
    return buildSuggestResponse(
      request.q,
      request.locale,
      res.hits,
      res.facetDistribution?.['categoryPath'] ?? {},
      await brandsAsked,
    );
  }

  /** Brands of the query, from the kept names and counts. Without them the rest still answers. */
  private async suggestBrands(q: string): Promise<SearchSuggestBrand[]> {
    try {
      const [counts, names] = await Promise.all([
        this.getBrandProductCounts(),
        this.brandNamesBySlug(),
      ]);
      return matchBrands(q, counts, names);
    } catch (err) {
      log.warn({ err }, 'suggest: no brands');
      return [];
    }
  }

  /** Display names for brand facet slugs (the index only facets on slug). Best-effort. */
  private async brandNamesBySlug(): Promise<Map<string, string>> {
    try {
      return await this.brandNames.get('all', async () => {
        const rows = await this.prisma.brand.findMany({ select: { slug: true, name: true } });
        return new Map(rows.map((r) => [r.slug, r.name]));
      });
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

  /**
   * Fetches the top-ranked product image for each given sub-category slug via one
   * multiSearch round-trip (plan/40 section 5.2).
   * Returns a Map<slug, imageUrl|null>; missing slugs map to null.
   * Never throws — search downtime is non-fatal for department tiles.
   */
  async getDepartmentTileImages(subSlugs: readonly string[]): Promise<Map<string, string | null>> {
    const result = new Map<string, string | null>();
    if (subSlugs.length === 0) return result;

    const queries = subSlugs.map((slug) => ({
      indexUid: this.indexUid,
      q: '',
      filter: `categoryPath = ${quoteFilterValue(slug)}`,
      // A few hits so a product without a photo doesn't force a monogram.
      hitsPerPage: 6,
      attributesToRetrieve: ['primaryImageUrl', 'primaryImageIsCutout'],
    }));

    try {
      const { results } = await this.engine.ask('department pictures', () =>
        this.client.multiSearch({ queries }),
      );
      results.forEach((res, idx) => {
        const slug = subSlugs[idx];
        if (slug === undefined) return;
        const withPicture = res.hits.flatMap((h) => {
          const url = h['primaryImageUrl'];
          return typeof url === 'string' && url.length > 0
            ? [{ url, isPhoto: h['primaryImageIsCutout'] === false }]
            : [];
        });
        // A product on white looks better on the department colour than a whole photo.
        const best = withPicture.find((p) => !p.isPhoto) ?? withPicture[0];
        result.set(slug, best?.url ?? null);
      });
    } catch (err) {
      log.warn({ err }, 'getDepartmentTileImages: search unavailable, tiles will use Monograms');
    }
    return result;
  }
}

/** The engine refused a filter because its index was not set up for that field. */
function isUnknownFilter(err: unknown): boolean {
  const cause = err instanceof Error ? err.cause : undefined;
  return cause instanceof MeilisearchApiError && cause.cause?.code === 'invalid_search_filter';
}

function nothingFound(request: SearchQueryRequest): SearchResult {
  return {
    hits: [],
    totalHits: 0,
    page: request.page ?? 1,
    totalPages: 0,
    limit: request.limit ?? 24,
    facets: { categories: [], brands: [], attributes: {} },
    zeroResults: true,
    suggestion: null,
  };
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
  request: Partial<SearchQueryRequest>,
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
  if (request.digitalOnly) clauses.push('isDigital = true');
  if (request.onSaleOnly) {
    clauses.push(
      request.sellerSlug
        ? `onSaleSellerSlugs = ${quoteFilterValue(request.sellerSlug)}`
        : 'onSale = true',
    );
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
  if (request.minRating != null) clauses.push(`ratingAvg >= ${request.minRating}`);
  if (request.attributes) {
    for (const [key, values] of Object.entries(request.attributes)) {
      if (!ATTRIBUTE_KEY.test(key) || !Array.isArray(values) || values.length === 0) continue;
      clauses.push(`attributes.${key} IN [${values.map(quoteFilterValue).join(', ')}]`);
    }
  }
  return clauses.join(' AND ');
}

/** How many product hits one suggest query pulls to derive categories and completions from. */
const SUGGEST_HIT_POOL = 12;

type SuggestHit = Pick<
  SearchDocument,
  | 'productId'
  | 'slug'
  | 'title'
  | 'titleI18n'
  | 'brandName'
  | 'categoryName'
  | 'categoryPath'
  | 'primaryImageUrl'
  | 'buyBoxPriceMinor'
  | 'buyBoxCurrency'
  | 'priceRangeMinor'
> &
  Partial<Pick<SearchDocument, 'categoryColorToken'>>;

/** Lower-cased alphanumeric words of the query (same idea as the admin token search). */
export function suggestTokens(q: string): string[] {
  return q
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 0);
}

/**
 * `[start, end)` ranges of `text` matching any query token at a word start
 * (so "tee" highlights "Tee" in "Classic Cotton Tee", not inside "Steel").
 * Overlapping ranges are merged.
 */
export function highlightRanges(text: string, tokens: string[]): Array<[number, number]> {
  const lower = text.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const tok of tokens) {
    let from = 0;
    while (from <= lower.length) {
      const i = lower.indexOf(tok, from);
      if (i < 0) break;
      const prev = i === 0 ? '' : lower.charAt(i - 1);
      if (i === 0 || !/[\p{L}\p{N}]/u.test(prev)) ranges.push([i, i + tok.length]);
      from = i + 1;
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

function localizedTitle(hit: SuggestHit, locale: string): string {
  const fromLocale = hit.titleI18n?.[locale];
  return typeof fromLocale === 'string' && fromLocale.length > 0 ? fromLocale : hit.title;
}

/** Every word of the query starts a word in `text`. */
function matchesEveryToken(text: string, tokens: string[]): boolean {
  const lower = text.toLowerCase();
  const ranges = highlightRanges(text, tokens);
  return tokens.every((tok) => ranges.some(([s, e]) => lower.slice(s, e).includes(tok)));
}

/** Brands with products whose name has the words of the query, most products first. */
export function matchBrands(
  query: string,
  counts: Record<string, number>,
  names: ReadonlyMap<string, string>,
): SearchSuggestBrand[] {
  const tokens = suggestTokens(query);
  if (tokens.length === 0) return [];
  return Object.entries(counts)
    .map(([slug, count]) => ({ slug, name: names.get(slug) ?? slug, count }))
    .filter((b) => b.count > 0 && matchesEveryToken(b.name, tokens))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, SEARCH_SUGGEST_LIMITS.brands);
}

/** Pure: shapes the suggest response from the hit pool (unit-tested). */
export function buildSuggestResponse(
  query: string,
  locale: string,
  hits: SuggestHit[],
  categoryCounts: Record<string, number>,
  brands: SearchSuggestBrand[] = [],
): SearchSuggestResponse {
  const tokens = suggestTokens(query);

  // Completions: brand, title, category names that every query token starts a word in.
  const suggestions: SearchSuggestion[] = [];
  const seen = new Set<string>();
  const consider = (text: string | null | undefined) => {
    if (!text || suggestions.length >= SEARCH_SUGGEST_LIMITS.suggestions) return;
    const key = text.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    if (!matchesEveryToken(text, tokens)) return;
    seen.add(key);
    suggestions.push({ text, highlight: highlightRanges(text, tokens) });
  };
  for (const hit of hits) consider(hit.brandName);
  for (const hit of hits) consider(localizedTitle(hit, locale));
  for (const hit of hits) consider(hit.categoryName);

  // Categories: the leaf category of each hit, ranked by its facet count.
  const categories: SearchSuggestCategory[] = [];
  const leafSeen = new Set<string>();
  for (const hit of hits) {
    const path = hit.categoryPath ?? [];
    const leaf = path[path.length - 1];
    if (!leaf || leafSeen.has(leaf)) continue;
    leafSeen.add(leaf);
    categories.push({
      slug: leaf,
      path,
      name: hit.categoryName || leaf,
      count: categoryCounts[leaf] ?? 0,
      colorToken: hit.categoryColorToken ?? null,
    });
  }
  categories.sort((a, b) => b.count - a.count);

  // One row per product slug (a slug is unique per live product; this also hides
  // stale index entries until orphan cleanup lands — plan/11 A7).
  const bySlug = new Map<string, SuggestHit>();
  for (const hit of hits) if (!bySlug.has(hit.slug)) bySlug.set(hit.slug, hit);
  const products = [...bySlug.values()].slice(0, SEARCH_SUGGEST_LIMITS.products).map((hit) => ({
    productId: hit.productId,
    slug: hit.slug,
    title: localizedTitle(hit, locale),
    imageUrl: hit.primaryImageUrl ?? null,
    priceMinor: hit.buyBoxPriceMinor ?? hit.priceRangeMinor?.min ?? null,
    currency: hit.buyBoxCurrency || 'USD',
    categoryPath: hit.categoryPath ?? [],
    colorToken: hit.categoryColorToken ?? null,
  }));

  return {
    query,
    suggestions,
    categories: categories.slice(0, SEARCH_SUGGEST_LIMITS.categories),
    brands,
    products,
  };
}

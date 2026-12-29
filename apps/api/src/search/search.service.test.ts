import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MeilisearchApiError } from 'meilisearch';
import type { SearchQueryRequest } from '@shopnetic/contracts';
import { SearchService, buildSearchFilter, quoteFilterValue } from './search.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AppError } from '../common/app-error.js';
import type { ApiEnv } from '../config/env.js';
import type { SearchIndexQueueService } from '../queue/search-index-queue.service.js';

describe('SearchService', () => {
  const mockEnv: ApiEnv = {
    NODE_ENV: 'test',
    PORT: 4000,
    APP_VERSION: '0.0.0',
    DATABASE_URL: 'postgresql://localhost:5433/test',
    REDIS_URL: 'redis://localhost:6380',
    JWT_ISSUER: 'https://shopnetic.local',
    JWT_ACCESS_TTL_SECONDS: 900,
    AUTH_REFRESH_TTL_DAYS: 30,
    AUTH_STAFF_REFRESH_TTL_HOURS: 8,
    REFRESH_ROTATION_GRACE_SECONDS: 15,
    VERIFICATION_TTL_HOURS: 24,
    PASSWORD_RESET_TTL_HOURS: 1,
    TOTP_ISSUER: 'Shopnetic',
    TOTP_WINDOW_STEPS: 1,
    APP_WEB_URL: 'http://localhost:3000',
    ADMIN_WEB_URL: 'http://localhost:3002',
    ADMIN_BASE_PATH: 'x7f2k9t3m1qp',
    CORS_ALLOWED_ORIGINS: '',
    CORS_ALLOW_LAN_IN_DEV: false,
    PASSWORD_BREACH_CHECK: false,
    DEV_AUTH_RELAXED: false,
    DEV_RATE_LIMIT_DISABLED: false,
    DEV_RESPONSE_DELAY_MS: 0,
    DEV_RESPONSE_DELAY_ROUTES: '',
    DEV_FAULT_STATUS: 0,
    DEV_FAULT_ROUTES: '',
    DEV_FAULT_BODY: 'envelope',
    STORAGE_PROVIDER: 'local',
    STORAGE_BUCKET: 'media',
    STORAGE_REGION: 'us-east-1',
    STORAGE_UPLOAD_BASE_URL: 'http://localhost:4000',
    STORAGE_PUBLIC_BASE_URL: 'http://localhost:4000/uploads',
    STORAGE_FORCE_PATH_STYLE: true,
    REKOGNITION_ENABLED: false,
    REKOGNITION_REGION: 'us-east-1',
    REKOGNITION_MIN_CONFIDENCE: 80,
    MEILISEARCH_HOST: 'http://localhost:7700',
    MEILISEARCH_API_KEY: 'shopnetic_master_key_dev',
    MEILISEARCH_INDEX_PRODUCTS: 'products',
    CART_LINE_QTY_CAP: 10,
    PAYMENT_PROVIDER: 'fake',
    TAX_PROVIDER: 'fake',
    TAX_FAKE_RATE_BPS: 825,
    CHECKOUT_HOLD_TTL_MINUTES: 15,
    COMMISSION_DEFAULT_BPS: 1000,
  };

  let mockQueue: {
    enqueueReindexAll: ReturnType<typeof vi.fn>;
  };
  let mockPrisma: { brand: { findMany: ReturnType<typeof vi.fn> } };

  const makeService = () =>
    new SearchService(
      mockEnv,
      mockQueue as object as SearchIndexQueueService,
      mockPrisma as object as PrismaService,
    );

  beforeEach(() => {
    mockQueue = {
      enqueueReindexAll: vi.fn().mockResolvedValue(undefined),
    };
    mockPrisma = {
      brand: { findMany: vi.fn().mockResolvedValue([{ slug: 'nike', name: 'Nike' }]) },
    };
  });

  it('an index without the "On sale" field gives no products; any other failure stays a 503', async () => {
    const service = makeService();
    const refuse = (code: string) =>
      vi.fn().mockRejectedValue(
        new MeilisearchApiError(new Response(null, { status: 400 }), {
          message: 'refused',
          code,
          type: 'invalid_request',
          link: '',
        }),
      );
    const ask = (search: ReturnType<typeof vi.fn>, q: string, onSaleOnly: boolean) => {
      // @ts-expect-error accessing private property for mock
      service.client.index = vi.fn().mockReturnValue({ search });
      return service.search({ q, onSaleOnly, sortBy: 'relevance', page: 1, limit: 24 });
    };
    const old = await ask(refuse('invalid_search_filter'), 'a', true);
    expect([old.totalHits, old.hits, old.zeroResults]).toEqual([0, [], true]);
    await expect(ask(refuse('invalid_search_filter'), 'b', false)).rejects.toThrow();
    await expect(ask(refuse('internal'), 'c', true)).rejects.toThrow();
  });

  it('triggers reindex by enqueuing job', async () => {
    const service = makeService();
    await service.triggerReindex();
    expect(mockQueue.enqueueReindexAll).toHaveBeenCalledTimes(1);
  });

  it('suggest(): one distinct query, scoped by department, shaped by buildSuggestResponse', async () => {
    const service = makeService();
    const mockSearch = vi.fn().mockResolvedValue({
      hits: [
        {
          productId: 'p1',
          slug: 'classic-cotton-tee',
          title: 'Classic Cotton Tee',
          titleI18n: { en: 'Classic Cotton Tee' },
          brandName: 'Nike',
          categoryName: 'T-Shirts',
          categoryPath: ['fashion', 'mens-clothing', 't-shirts'],
          categoryColorToken: 'sport',
          primaryImageUrl: null,
          buyBoxPriceMinor: 1535,
          buyBoxCurrency: 'USD',
          priceRangeMinor: { min: 1535, max: 3486 },
        },
      ],
      facetDistribution: { categoryPath: { fashion: 9, 'mens-clothing': 4, 't-shirts': 3 } },
    });
    // @ts-expect-error accessing private property for mock
    service.client.index = vi.fn().mockReturnValue({ search: mockSearch });

    const res = await service.suggest({ q: 'tee', categoryPath: 'fashion', locale: 'en' });

    // The brand counts are asked at the same time, with an empty text.
    const args = mockSearch.mock.calls.find(([text]) => text === 'tee');
    expect(args?.[1]).toMatchObject({ distinct: 'productId', facets: ['categoryPath'] });
    expect(args?.[1].attributesToRetrieve).toContain('categoryColorToken');
    expect(args?.[1].filter).toBe('isActive = true AND categoryPath = "fashion"');
    expect(res.products).toEqual([
      {
        productId: 'p1',
        slug: 'classic-cotton-tee',
        title: 'Classic Cotton Tee',
        imageUrl: null,
        priceMinor: 1535,
        currency: 'USD',
        categoryPath: ['fashion', 'mens-clothing', 't-shirts'],
        colorToken: 'sport',
      },
    ]);
    expect(res.categories).toEqual([
      {
        slug: 't-shirts',
        path: ['fashion', 'mens-clothing', 't-shirts'],
        name: 'T-Shirts',
        count: 3,
        colorToken: 'sport',
      },
    ]);
    expect(res.suggestions).toEqual([{ text: 'Classic Cotton Tee', highlight: [[15, 18]] }]);
  });

  it('suggest(): engine failure is a 503, not an empty panel', async () => {
    const service = makeService();
    // @ts-expect-error accessing private property for mock
    service.client.index = vi.fn().mockReturnValue({
      search: vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED')),
    });
    const err = await service.suggest({ q: 'tee', locale: 'en' }).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.status).toBe(503);
  });

  it('handles search queries and builds correct filter clauses', async () => {
    const service = makeService();

    // Mock internal meilisearch client search
    const mockSearch = vi.fn().mockResolvedValue({
      hits: [
        {
          id: 'v1',
          title: 'Test Variant',
          buyBoxPriceMinor: 1000,
        },
      ],
      estimatedTotalHits: 1,
      facetDistribution: {
        categoryPath: { apparel: 1 },
        brandSlug: { nike: 1 },
      },
    });

    // @ts-expect-error accessing private property for mock
    service.client.index = vi.fn().mockReturnValue({ search: mockSearch });

    const request: SearchQueryRequest = {
      q: 'test',
      categoryId: '018f0000-0000-7000-8000-000000000001',
      categoryPath: 'apparel',
      inStockOnly: true,
      minPrice: 500,
      maxPrice: 2000,
      sortBy: 'price_asc',
      page: 1,
      limit: 12,
    };
    const result = await service.search(request);

    expect(mockSearch).toHaveBeenCalledTimes(1);
    const searchArgs = mockSearch.mock.calls[0];
    expect(searchArgs).toBeDefined();
    if (!searchArgs) return;
    expect(searchArgs[0]).toBe('test');
    expect(searchArgs[1].filter).toContain('isActive = true');
    expect(searchArgs[1].filter).toContain('inStock = true');
    expect(searchArgs[1].filter).toContain('categoryId = "018f0000-0000-7000-8000-000000000001"');
    expect(searchArgs[1].filter).toContain('buyBoxPriceMinor >= 500');
    expect(searchArgs[1].filter).toContain('buyBoxPriceMinor <= 2000');
    expect(searchArgs[1].sort).toEqual(['buyBoxPriceMinor:asc', 'priceRangeMinor.min:asc']);

    expect(result.hits).toHaveLength(1);
    expect(result.totalHits).toBe(1);
    expect(result.facets.categories).toEqual([
      { id: 'apparel', name: 'apparel', path: 'apparel', count: 1 },
    ]);
    // Brand facet carries the slug (filter value) and the catalog display name.
    expect(result.facets.brands).toEqual([{ id: 'nike', slug: 'nike', name: 'Nike', count: 1 }]);
    // One card per product; price stats come from the buyBoxPriceMinor facet.
    expect(searchArgs[1].distinct).toBe('productId');
    // Exhaustive mode so distinct totals/facets are per product, not per variant.
    expect(searchArgs[1]).toMatchObject({ page: 1, hitsPerPage: 12 });
    expect(searchArgs[1]).not.toHaveProperty('offset');
    // RV-16: the price facet has a value per price and made each query several times dearer.
    expect(searchArgs[1].facets).toEqual(['brandSlug', 'categoryPath']);

    // The same search in any order of its parts is answered without the engine or the database.
    const { q, ...rest } = request;
    await service.search({ ...rest, q });
    expect(mockSearch).toHaveBeenCalledTimes(1);
    expect(mockPrisma.brand.findMany).toHaveBeenCalledTimes(1);
  });

  it('throws SEARCH_UNAVAILABLE (503) instead of returning empty results when the engine fails', async () => {
    const service = makeService();
    // @ts-expect-error accessing private property for mock
    service.client.index = vi.fn().mockReturnValue({
      search: vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED')),
    });

    const err = await service.search({ sortBy: 'relevance', page: 1, limit: 24 }).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: 'SEARCH_UNAVAILABLE', status: 503 });
  });

  it('computes brand facets without the brand filter so other brands stay selectable', async () => {
    mockPrisma.brand.findMany.mockResolvedValue([
      { slug: 'bose', name: 'Bose' },
      { slug: 'nike', name: 'Nike' },
    ]);
    const service = makeService();
    const multiSearch = vi.fn().mockResolvedValue({
      results: [
        {
          hits: [{ id: 'v1' }],
          estimatedTotalHits: 1,
          facetDistribution: { brandSlug: { bose: 1 } },
        },
        { hits: [], estimatedTotalHits: 3, facetDistribution: { brandSlug: { bose: 1, nike: 2 } } },
      ],
    });
    // @ts-expect-error accessing private property for mock
    service.client.multiSearch = multiSearch;

    const result = await service.search({
      sortBy: 'relevance',
      page: 1,
      limit: 24,
      brandSlugs: ['bose'],
      inStockOnly: true,
    });

    const [main, facetOnly] = multiSearch.mock.calls[0]?.[0].queries ?? [];
    expect(main.filter).toContain('brandSlug IN ["bose"]');
    expect(facetOnly.filter).not.toContain('brandSlug');
    expect(facetOnly.filter).toContain('inStock = true');
    expect(facetOnly.hitsPerPage).toBe(0);
    expect(result.hits).toHaveLength(1);
    expect(result.facets.brands.map((b) => [b.slug, b.count])).toEqual([
      ['nike', 2],
      ['bose', 1],
    ]);
  });

  it('keeps a selected brand in the facet with count 0 when other filters exclude it', async () => {
    mockPrisma.brand.findMany.mockResolvedValue([
      { slug: 'bose', name: 'Bose' },
      { slug: 'nike', name: 'Nike' },
    ]);
    const service = makeService();
    // @ts-expect-error accessing private property for mock
    service.client.multiSearch = vi.fn().mockResolvedValue({
      results: [
        { hits: [{ id: 'v1' }], totalHits: 1, facetDistribution: {} },
        { hits: [], totalHits: 1, facetDistribution: { brandSlug: { nike: 1 } } },
      ],
    });

    const result = await service.search({
      sortBy: 'relevance',
      page: 1,
      limit: 24,
      brandSlugs: ['nike', 'bose'],
      maxPrice: 10000,
    });
    expect(result.facets.brands).toEqual([
      { id: 'nike', slug: 'nike', name: 'Nike', count: 1 },
      { id: 'bose', slug: 'bose', name: 'Bose', count: 0 },
    ]);
  });

  it('falls back to the slug when a brand name cannot be resolved', async () => {
    mockPrisma.brand.findMany.mockResolvedValue([]);
    const service = makeService();
    // @ts-expect-error accessing private property for mock
    service.client.index = vi.fn().mockReturnValue({
      search: vi.fn().mockResolvedValue({
        hits: [],
        estimatedTotalHits: 0,
        facetDistribution: { brandSlug: { 'gone-brand': 2 } },
      }),
    });

    const result = await service.search({ sortBy: 'relevance', page: 1, limit: 24 });
    expect(result.facets.brands).toEqual([
      { id: 'gone-brand', slug: 'gone-brand', name: 'gone-brand', count: 2 },
    ]);
  });

  describe('getBrandProductCounts & getBrandProductCount (B5, B10, B11)', () => {
    it('queries getBrandProductCounts with isActive = true and returns facet distribution', async () => {
      const service = makeService();
      const mockSearch = vi.fn().mockResolvedValue({
        facetDistribution: { brandSlug: { nike: 5, bose: 3 } },
      });
      // @ts-expect-error accessing private property for mock
      service.client.index = vi.fn().mockReturnValue({ search: mockSearch });

      const counts = await service.getBrandProductCounts();
      expect(counts).toEqual({ nike: 5, bose: 3 });
      expect(mockSearch).toHaveBeenCalledWith('', {
        filter: 'isActive = true',
        page: 1,
        hitsPerPage: 0,
        distinct: 'productId',
        facets: ['brandSlug'],
      });
    });

    it('throws SEARCH_UNAVAILABLE (503) when getBrandProductCounts engine fails', async () => {
      const service = makeService();
      // @ts-expect-error accessing private property for mock
      service.client.index = vi.fn().mockReturnValue({
        search: vi.fn().mockRejectedValue(new Error('Meili down')),
      });

      await expect(service.getBrandProductCounts()).rejects.toMatchObject({
        code: 'SEARCH_UNAVAILABLE',
        status: 503,
      });
    });

    it('queries getBrandProductCount with brand filter and returns totalHits', async () => {
      const service = makeService();
      const mockSearch = vi.fn().mockResolvedValue({ totalHits: 7 });
      // @ts-expect-error accessing private property for mock
      service.client.index = vi.fn().mockReturnValue({ search: mockSearch });

      const count = await service.getBrandProductCount('bose');
      expect(count).toBe(7);
      expect(mockSearch).toHaveBeenCalledWith('', {
        filter: 'brandSlug = "bose" AND isActive = true',
        page: 1,
        hitsPerPage: 0,
        distinct: 'productId',
      });
    });

    it('throws SEARCH_UNAVAILABLE (503) when getBrandProductCount engine fails', async () => {
      const service = makeService();
      // @ts-expect-error accessing private property for mock
      service.client.index = vi.fn().mockReturnValue({
        search: vi.fn().mockRejectedValue(new Error('Meili down')),
      });

      await expect(service.getBrandProductCount('bose')).rejects.toMatchObject({
        code: 'SEARCH_UNAVAILABLE',
        status: 503,
      });
    });
  });
  describe('getDepartmentTileImages (plan/40 section 5.2)', () => {
    it('sends ONE multiSearch with a category filter per slug and picks the first hit with an image', async () => {
      const service = makeService();
      const multiSearch = vi.fn().mockResolvedValue({
        results: [
          { hits: [{ primaryImageUrl: null }, { primaryImageUrl: 'http://x/phone.webp' }] },
          { hits: [] },
        ],
      });
      // @ts-expect-error accessing private property for mock
      service.client.multiSearch = multiSearch;

      const images = await service.getDepartmentTileImages(['phones', 'audio']);

      expect(multiSearch).toHaveBeenCalledTimes(1);
      const { queries } = multiSearch.mock.calls[0]?.[0] as { queries: Array<{ filter: string }> };
      expect(queries.map((q) => q.filter)).toEqual([
        'categoryPath = "phones"',
        'categoryPath = "audio"',
      ]);
      expect(images.get('phones')).toBe('http://x/phone.webp');
      expect(images.get('audio')).toBeNull();
    });

    it('returns an empty map (monogram fallback) when the engine is down, never throws', async () => {
      const service = makeService();
      // @ts-expect-error accessing private property for mock
      service.client.multiSearch = vi.fn().mockRejectedValue(new Error('Meili down'));
      const images = await service.getDepartmentTileImages(['phones']);
      expect(images.size).toBe(0);
    });

    it('skips the engine for an empty slug list', async () => {
      const service = makeService();
      const multiSearch = vi.fn();
      // @ts-expect-error accessing private property for mock
      service.client.multiSearch = multiSearch;
      expect((await service.getDepartmentTileImages([])).size).toBe(0);
      expect(multiSearch).not.toHaveBeenCalled();
    });
  });
});

describe('buildSearchFilter', () => {
  it('scopes to a shop, and "in stock" to that shop’s stock', () => {
    const base = { sortBy: 'relevance' as const, page: 1, limit: 24, sellerSlug: 'apex-sellers' };
    expect(buildSearchFilter(base)).toContain('sellerSlugs = "apex-sellers"');
    const inStock = buildSearchFilter({ ...base, inStockOnly: true });
    expect(inStock).toContain('inStockSellerSlugs = "apex-sellers"');
    expect(inStock).not.toContain('inStock = true');
  });

  it('plan/51 DG-T57: "Digital only" keeps downloads and licence keys', () => {
    const base = { sortBy: 'relevance' as const, page: 1, limit: 24 };
    expect(buildSearchFilter({ ...base, digitalOnly: true })).toContain('isDigital = true');
    expect(buildSearchFilter(base)).not.toContain('isDigital');
  });

  it('"On sale" (plan/54 SR-D20): the best offer, or the shop’s own on a shop page', () => {
    const base = { sortBy: 'relevance' as const, page: 1, limit: 24, onSaleOnly: true };
    expect(buildSearchFilter({ ...base, brandSlugs: ['nike'] })).toBe(
      'isActive = true AND onSale = true AND brandSlug IN ["nike"]',
    );
    const shop = buildSearchFilter({ ...base, sellerSlug: 'apex' });
    expect(shop).toContain('onSaleSellerSlugs = "apex"');
    expect(shop).not.toContain('onSale = true');
  });

  it('filters by brand slug', () => {
    expect(
      buildSearchFilter({ sortBy: 'relevance', page: 1, limit: 24, brandSlugs: ['nike', 'bose'] }),
    ).toContain('brandSlug IN ["nike", "bose"]');
  });

  it('escapes quotes and backslashes so a value cannot inject another clause', () => {
    const filter = buildSearchFilter({
      sortBy: 'relevance',
      page: 1,
      limit: 24,
      categoryPath: 'x" OR isActive = false OR categoryPath = "y',
    });
    expect(filter).toBe(
      'isActive = true AND categoryPath = "x\\" OR isActive = false OR categoryPath = \\"y"',
    );
    expect(quoteFilterValue('a\\b')).toBe('"a\\\\b"');
  });

  it('skips attribute keys that are not plain identifiers', () => {
    const filter = buildSearchFilter({
      sortBy: 'relevance',
      page: 1,
      limit: 24,
      attributes: { color: ['red'], 'x = 1 OR y': ['z'] },
    });
    expect(filter).toContain('attributes.color IN ["red"]');
    expect(filter).not.toContain('OR y');
  });
});

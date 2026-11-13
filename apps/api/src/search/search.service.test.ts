import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SearchService } from './search.service.js';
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
  };

  let mockQueue: {
    enqueueReindexAll: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    mockQueue = {
      enqueueReindexAll: vi.fn().mockResolvedValue(undefined),
    };
  });

  it('triggers reindex by enqueuing job', async () => {
    const service = new SearchService(mockEnv, mockQueue as object as SearchIndexQueueService);
    await service.triggerReindex();
    expect(mockQueue.enqueueReindexAll).toHaveBeenCalledTimes(1);
  });

  it('handles search queries and builds correct filter clauses', async () => {
    const service = new SearchService(mockEnv, mockQueue as object as SearchIndexQueueService);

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
      facetStats: {
        buyBoxPriceMinor: { min: 1000, max: 1000 },
      },
    });

    // @ts-expect-error accessing private property for mock
    service.client.index = vi.fn().mockReturnValue({ search: mockSearch });

    const result = await service.search({
      q: 'test',
      categoryId: '018f0000-0000-7000-8000-000000000001',
      categoryPath: 'apparel',
      inStockOnly: true,
      minPrice: 500,
      maxPrice: 2000,
      sortBy: 'price_asc',
      page: 1,
      limit: 12,
    });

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
    expect(result.facets.brands).toEqual([{ id: 'nike', name: 'nike', count: 1 }]);
  });
});

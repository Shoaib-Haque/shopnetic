import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Job } from 'bullmq';
import type { PrismaClient } from '@shopnetic/db';
import type { Meilisearch, Index } from 'meilisearch';
import type { SearchIndexJob } from '@shopnetic/events';
import { createSearchIndexProcessor } from './search-index-processor.js';
import type { SearchIndexerEnv } from '../config/env.js';

describe('search-index-processor', () => {
  const env: SearchIndexerEnv = {
    NODE_ENV: 'test',
    REDIS_URL: 'redis://localhost:6380',
    DATABASE_URL: 'postgresql://localhost:5433/test',
    MEILISEARCH_HOST: 'http://localhost:7700',
    MEILISEARCH_API_KEY: 'test-key',
    MEILISEARCH_INDEX_PRODUCTS: 'products',
    CONCURRENCY: 1,
  };

  let mockIndex: {
    addDocuments: ReturnType<typeof vi.fn>;
    deleteDocument: ReturnType<typeof vi.fn>;
    deleteDocuments: ReturnType<typeof vi.fn>;
  };

  let mockMeilisearch: Partial<Meilisearch>;
  let mockPrisma: Partial<PrismaClient>;

  beforeEach(() => {
    mockIndex = {
      addDocuments: vi.fn().mockResolvedValue({ taskUid: 1 }),
      deleteDocument: vi.fn().mockResolvedValue({ taskUid: 2 }),
      deleteDocuments: vi.fn().mockResolvedValue({ taskUid: 3 }),
    };

    mockMeilisearch = {
      index: vi.fn().mockReturnValue(mockIndex as object as Index),
    };

    mockPrisma = {
      variant: {
        findUnique: vi.fn(),
        findMany: vi.fn(),
      } as object as PrismaClient['variant'],
      product: {
        findUnique: vi.fn(),
      } as object as PrismaClient['product'],
      offer: {
        findMany: vi.fn().mockResolvedValue([]),
      } as object as PrismaClient['offer'],
      seller: {
        findMany: vi.fn().mockResolvedValue([]),
      } as object as PrismaClient['seller'],
      buybox: {
        findUnique: vi.fn().mockResolvedValue(null),
      } as object as PrismaClient['buybox'],
      mediaAsset: {
        findMany: vi.fn().mockResolvedValue([]),
      } as object as PrismaClient['mediaAsset'],
      $queryRawUnsafe: vi.fn().mockResolvedValue([{ slug: 'electronics' }]),
    };
  });

  it('deletes document when variant is inactive or not found', async () => {
    (mockPrisma.variant!.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(null);

    const processor = createSearchIndexProcessor({
      prisma: mockPrisma as PrismaClient,
      meilisearch: mockMeilisearch as Meilisearch,
      env,
    });

    const job = {
      id: 'job-1',
      data: { action: 'upsert', variantId: '018f0000-0000-7000-8000-000000000001' },
    } as Job<SearchIndexJob>;

    await processor(job);

    expect(mockIndex.deleteDocument).toHaveBeenCalledWith('018f0000-0000-7000-8000-000000000001');
    expect(mockIndex.addDocuments).not.toHaveBeenCalled();
  });

  it('indexes document when variant and product are active', async () => {
    (mockPrisma.variant!.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: '018f0000-0000-7000-8000-000000000001',
      skuCode: 'SKU-001',
      status: 'active',
      deletedAt: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-02T00:00:00Z'),
      optionValues: [],
      product: {
        id: '018f0000-0000-7000-8000-000000000002',
        slug: 'cool-tshirt',
        status: 'active',
        deletedAt: null,
        titleI18n: { en: 'Cool T-Shirt' },
        descriptionI18n: { en: 'A great shirt' },
        categoryId: '018f0000-0000-7000-8000-000000000003',
        category: {
          slug: 'apparel',
          nameI18n: { en: 'Apparel' },
        },
        brand: {
          id: '018f0000-0000-7000-8000-000000000004',
          name: 'Nike',
          slug: 'nike',
        },
      },
    });

    const processor = createSearchIndexProcessor({
      prisma: mockPrisma as PrismaClient,
      meilisearch: mockMeilisearch as Meilisearch,
      env,
    });

    const job = {
      id: 'job-2',
      data: { action: 'upsert', variantId: '018f0000-0000-7000-8000-000000000001' },
    } as Job<SearchIndexJob>;

    await processor(job);

    expect(mockIndex.addDocuments).toHaveBeenCalledTimes(1);
    const addedDocs = mockIndex.addDocuments.mock.calls[0]?.[0] as Array<{
      id: string;
      title: string;
    }>;
    expect(addedDocs[0]?.id).toBe('018f0000-0000-7000-8000-000000000001');
    expect(addedDocs[0]?.title).toBe('Cool T-Shirt');
  });

  it('handles delete action for variantId', async () => {
    const processor = createSearchIndexProcessor({
      prisma: mockPrisma as PrismaClient,
      meilisearch: mockMeilisearch as Meilisearch,
      env,
    });

    const job = {
      id: 'job-3',
      data: { action: 'delete', variantId: '018f0000-0000-7000-8000-000000000001' },
    } as Job<SearchIndexJob>;

    await processor(job);

    expect(mockIndex.deleteDocument).toHaveBeenCalledWith('018f0000-0000-7000-8000-000000000001');
  });
});

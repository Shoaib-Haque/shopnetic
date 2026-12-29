import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Job } from 'bullmq';
import type { PrismaClient } from '@shopnetic/db';
import type { Meilisearch, Index } from 'meilisearch';
import type { SearchIndexJob } from '@shopnetic/events';
import { createSearchIndexProcessor } from './search-index-processor.js';
import type { SearchIndexerEnv } from '../config/env.js';
import type { WriteOrder } from './write-order.js';

/** What the client returns: accepted at once, finished later. */
const task = (status = 'succeeded') => ({
  waitTask: vi.fn().mockResolvedValue({ status, error: null }),
});

/** Nobody else writes in these tests. */
const order: WriteOrder = {
  begin: async (ids) => new Map(ids.map((id) => [id, '1'])),
  overtaken: async () => [],
};

describe('search-index-processor', () => {
  const env: SearchIndexerEnv = {
    NODE_ENV: 'test',
    REDIS_URL: 'redis://localhost:6380',
    DATABASE_URL: 'postgresql://localhost:5433/test',
    MEILISEARCH_HOST: 'http://localhost:7700',
    MEILISEARCH_API_KEY: 'test-key',
    MEILISEARCH_INDEX_PRODUCTS: 'products',
    STORAGE_PUBLIC_BASE_URL: 'https://cdn.example.test/media',
    CONCURRENCY: 1,
  };

  let mockIndex: {
    addDocuments: ReturnType<typeof vi.fn>;
    deleteDocuments: ReturnType<typeof vi.fn>;
  };

  let mockMeilisearch: Partial<Meilisearch>;
  let mockPrisma: Partial<PrismaClient>;

  beforeEach(() => {
    mockIndex = {
      addDocuments: vi.fn(() => task()),
      deleteDocuments: vi.fn(() => task()),
    };

    mockMeilisearch = {
      index: vi.fn().mockReturnValue(mockIndex as object as Index),
    };

    mockPrisma = {
      variant: {
        findUnique: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
      } as object as PrismaClient['variant'],
      product: {
        findUnique: vi.fn(),
      } as object as PrismaClient['product'],
      offer: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue(null),
      } as object as PrismaClient['offer'],
      seller: {
        findMany: vi.fn().mockResolvedValue([]),
      } as object as PrismaClient['seller'],
      volumePrice: {
        findMany: vi.fn().mockResolvedValue([]),
      } as object as PrismaClient['volumePrice'],
      campaignEntry: {
        findMany: vi.fn().mockResolvedValue([]),
      } as object as PrismaClient['campaignEntry'],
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
      order,
    });

    const job = {
      id: 'job-1',
      data: { action: 'upsert', variantId: '018f0000-0000-7000-8000-000000000001' },
    } as Job<SearchIndexJob>;

    await processor(job);

    expect(mockIndex.deleteDocuments).toHaveBeenCalledWith([
      '018f0000-0000-7000-8000-000000000001',
    ]);
    expect(mockIndex.addDocuments).not.toHaveBeenCalled();
  });

  it('resolves a stock event offerId to its variant and rebuilds that variant document', async () => {
    (mockPrisma.offer!.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({
      variantId: '018f0000-0000-7000-8000-000000000009',
    });
    (mockPrisma.variant!.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(null);

    const processor = createSearchIndexProcessor({
      prisma: mockPrisma as PrismaClient,
      meilisearch: mockMeilisearch as Meilisearch,
      env,
      order,
    });

    await processor({
      id: 'job-offer',
      data: { action: 'upsert', offerId: '018f0000-0000-7000-8000-0000000000aa' },
    } as Job<SearchIndexJob>);

    expect(mockPrisma.offer!.findUnique).toHaveBeenCalledWith({
      where: { id: '018f0000-0000-7000-8000-0000000000aa' },
      select: { variantId: true },
    });
    expect(mockIndex.deleteDocuments).toHaveBeenCalledWith([
      '018f0000-0000-7000-8000-000000000009',
    ]);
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
      order,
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

  it('fails the job when the search engine could not finish the task', async () => {
    (mockPrisma.variant!.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    mockIndex.deleteDocuments.mockReturnValue(task('failed'));
    const processor = createSearchIndexProcessor({
      prisma: mockPrisma as PrismaClient,
      meilisearch: mockMeilisearch as Meilisearch,
      env,
      order,
    });
    const run = processor({
      id: 'f',
      data: { action: 'upsert', variantId: 'v' },
    } as Job<SearchIndexJob>);
    await expect(run).rejects.toThrow('task failed');
  });

  it('handles delete action for variantId', async () => {
    const processor = createSearchIndexProcessor({
      prisma: mockPrisma as PrismaClient,
      meilisearch: mockMeilisearch as Meilisearch,
      env,
      order,
    });

    const job = {
      id: 'job-3',
      data: { action: 'delete', variantId: '018f0000-0000-7000-8000-000000000001' },
    } as Job<SearchIndexJob>;

    await processor(job);

    expect(mockIndex.deleteDocuments).toHaveBeenCalledWith([
      '018f0000-0000-7000-8000-000000000001',
    ]);
  });

  it('rewrites every product below a changed category, and drops one no longer sold', async () => {
    const queryRaw = vi.fn().mockResolvedValue([{ id: 'v-gone-1' }, { id: 'v-gone-2' }]);
    mockPrisma = { ...mockPrisma, $queryRaw: queryRaw };
    (mockPrisma.variant!.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const processor = createSearchIndexProcessor({
      prisma: mockPrisma as PrismaClient,
      meilisearch: mockMeilisearch as Meilisearch,
      env,
      order,
    });
    const run = (data: SearchIndexJob) => processor({ id: 'c', data } as Job<SearchIndexJob>);

    await run({ action: 'reindex_category', categoryId: 'cat-1' });
    expect(mockIndex.deleteDocuments).toHaveBeenCalledWith(['v-gone-1', 'v-gone-2']);

    await run({ action: 'reindex_category' });
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('rewrites the products of a renamed brand (RV-20)', async () => {
    (mockPrisma.variant!.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: 'v-1' }]);
    (mockPrisma.variant!.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const processor = createSearchIndexProcessor({
      prisma: mockPrisma as PrismaClient,
      meilisearch: mockMeilisearch as Meilisearch,
      env,
      order,
    });
    await processor({
      id: 'b',
      data: { action: 'reindex_brand', brandId: 'b-1' },
    } as Job<SearchIndexJob>);
    expect(mockPrisma.variant!.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { product: { brandId: 'b-1' } } }),
    );
    expect(mockIndex.deleteDocuments).toHaveBeenCalledWith(['v-1']);
  });

  it('handles reindex_seller action by querying seller offers and rebuilding variant docs', async () => {
    const mockOfferFindMany = mockPrisma.offer!.findMany as ReturnType<typeof vi.fn>;
    mockOfferFindMany.mockImplementation(
      (args: { where?: { sellerId?: string; variantId?: string } }) => {
        if (args.where?.sellerId) {
          return Promise.resolve([
            { variantId: '018f0000-0000-7000-8000-000000000001' },
            { variantId: '018f0000-0000-7000-8000-000000000002' },
          ]);
        }
        return Promise.resolve([
          {
            id: 'offer-1',
            sellerId: 'seller-uuid-123',
            variantId: args.where?.variantId,
            priceMinor: 2500n,
            currency: 'USD',
            salePriceMinor: null,
            status: 'active',
            stocks: [{ onHand: 10, reserved: 2, backorder: false }],
          },
        ]);
      },
    );

    const mockSellerFindMany = mockPrisma.seller!.findMany as ReturnType<typeof vi.fn>;
    mockSellerFindMany.mockResolvedValue([
      {
        id: 'seller-uuid-123',
        status: 'approved',
        shop: { slug: 'cool-shop', displayName: 'Cool Shop', deletedAt: null },
      },
    ]);

    const mockVariantFindUnique = mockPrisma.variant!.findUnique as ReturnType<typeof vi.fn>;
    mockVariantFindUnique.mockImplementation((args: { where: { id?: string } }) => {
      if (args.where.id === '018f0000-0000-7000-8000-000000000001') {
        return Promise.resolve({
          id: '018f0000-0000-7000-8000-000000000001',
          productId: '018f0000-0000-7000-8000-000000000010',
          skuCode: 'TSHIRT-BLK-M',
          status: 'active',
          deletedAt: null,
          createdAt: new Date('2026-11-17T10:00:00.000Z'),
          updatedAt: new Date('2026-11-17T10:00:00.000Z'),
          product: {
            id: '018f0000-0000-7000-8000-000000000010',
            slug: 'cool-tshirt',
            titleI18n: { en: 'Cool T-Shirt' },
            descriptionI18n: null,
            status: 'active',
            deletedAt: null,
            category: { id: 'cat-1', slug: 'apparel' },
            brand: null,
          },
          optionValues: [],
        });
      }
      return Promise.resolve(null);
    });

    const processor = createSearchIndexProcessor({
      prisma: mockPrisma as PrismaClient,
      meilisearch: mockMeilisearch as Meilisearch,
      env,
      order,
    });

    const job = {
      id: 'job-4',
      data: { action: 'reindex_seller', sellerId: 'seller-uuid-123' },
    } as Job<SearchIndexJob>;

    await processor(job);

    expect(mockPrisma.offer!.findMany).toHaveBeenCalledWith({
      where: { sellerId: 'seller-uuid-123' },
      select: { variantId: true },
      distinct: ['variantId'],
    });

    // Variant 1 was built and added
    expect(mockIndex.addDocuments).toHaveBeenCalledTimes(1);
    const addedDocs = mockIndex.addDocuments.mock.calls[0]?.[0] as Array<{ id: string }>;
    expect(addedDocs[0]?.id).toBe('018f0000-0000-7000-8000-000000000001');

    // Variant 2 returned null (inactive/deleted) so its document is deleted
    expect(mockIndex.deleteDocuments).toHaveBeenCalledWith([
      '018f0000-0000-7000-8000-000000000002',
    ]);
  });
});

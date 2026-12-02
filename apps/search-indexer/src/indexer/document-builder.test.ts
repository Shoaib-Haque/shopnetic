import { describe, it, expect, vi } from 'vitest';
import type { PrismaClient } from '@shopnetic/db';
import {
  bestOfferPerSeller,
  buildSearchDocumentForVariant,
  descriptionText,
} from './document-builder.js';

describe('document-builder', () => {
  it('returns null if variant is not found', async () => {
    const mockPrisma = {
      variant: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
    } as object as PrismaClient;

    const doc = await buildSearchDocumentForVariant(
      mockPrisma,
      '018f0000-0000-7000-8000-000000000001',
    );
    expect(doc).toBeNull();
  });

  it('builds full SearchDocument with buybox and attributes', async () => {
    const mockPrisma = {
      variant: {
        findUnique: vi.fn().mockResolvedValue({
          id: '018f0000-0000-7000-8000-000000000001',
          skuCode: 'VAR-123',
          status: 'active',
          deletedAt: null,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-02T00:00:00Z'),
          product: {
            id: '018f0000-0000-7000-8000-000000000002',
            slug: 'phone-case',
            status: 'active',
            deletedAt: null,
            titleI18n: { en: 'Phone Case' },
            descriptionI18n: { en: '<p>Rugged phone case</p>' },
            categoryId: '018f0000-0000-7000-8000-000000000003',
            category: {
              slug: 'cases',
              nameI18n: { en: 'Cases' },
            },
            brand: {
              id: '018f0000-0000-7000-8000-000000000004',
              name: 'Spigen',
              slug: 'spigen',
            },
          },
          optionValues: [
            {
              optionValue: {
                code: 'black',
                optionType: { code: 'color' },
              },
            },
          ],
        }),
      },
      offer: {
        findMany: vi.fn().mockResolvedValue([
          {
            sellerId: 'seller-a',
            priceMinor: 1500,
            salePriceMinor: 1200,
            currency: 'USD',
            stocks: [{ onHand: 10, reserved: 2, backorder: false }],
          },
          {
            sellerId: 'seller-b',
            priceMinor: 1400,
            salePriceMinor: null,
            currency: 'USD',
            stocks: [{ onHand: 0, reserved: 0, backorder: false }],
          },
          {
            // Not approved → no public shop → not in the seller fields.
            sellerId: 'seller-suspended',
            priceMinor: 900,
            salePriceMinor: null,
            currency: 'USD',
            stocks: [{ onHand: 5, reserved: 0, backorder: false }],
          },
        ]),
      },
      seller: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'seller-a',
            ratingAvg: 4.25,
            ratingCount: 12,
            shop: { slug: 'apex', deletedAt: null },
          },
          { id: 'seller-b', ratingAvg: 5, ratingCount: 1, shop: { slug: 'beta', deletedAt: null } },
        ]),
      },
      // C5: seller-a has a live volume price (largest 10 %); seller-b none.
      volumePrice: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { sellerId: 'seller-a', steps: [{ percentBps: 500 }, { percentBps: 1000 }] },
          ]),
      },
      buybox: {
        findUnique: vi.fn().mockResolvedValue({
          variantId: '018f0000-0000-7000-8000-000000000001',
          minPriceMinor: 1200,
          maxPriceMinor: 1500,
          sellerCount: 2,
          winningOfferId: '018f0000-0000-7000-8000-000000000005',
          winningPriceMinor: 1200,
          winningCurrency: 'USD',
          winningSellerName: 'TechStore',
          winningSellerId: 'seller-a',
        }),
      },
      mediaAsset: {
        // Colour-tagged image first by position; the untagged one is the cover.
        findMany: vi.fn().mockResolvedValue([
          { fileKey: 'products/case-black.png', tags: [{ optionValueId: 'v-black' }] },
          { fileKey: 'products/case.png', tags: [] },
        ]),
      },
      $queryRawUnsafe: vi.fn().mockResolvedValue([{ slug: 'electronics' }, { slug: 'cases' }]),
    } as object as PrismaClient;

    const doc = await buildSearchDocumentForVariant(
      mockPrisma,
      '018f0000-0000-7000-8000-000000000001',
    );

    expect(doc).not.toBeNull();
    expect(doc?.id).toBe('018f0000-0000-7000-8000-000000000001');
    expect(doc?.sku).toBe('VAR-123');
    expect(doc?.title).toBe('Phone Case');
    expect(doc?.description).toBe('Rugged phone case');
    expect(doc?.brandName).toBe('Spigen');
    expect(doc?.categoryPath).toEqual(['electronics', 'cases']);
    expect(doc?.attributes).toEqual({ color: 'black' });
    expect(doc?.inStock).toBe(true);
    expect(doc?.buyBoxPriceMinor).toBe(1200);
    expect(doc?.buyBoxWinningSellerName).toBe('TechStore');
    // plan/43 BM-D6: the buy box seller (seller-a) has enough ratings.
    expect(doc?.buyBoxSellerRatingAvg).toBe(4.25);
    expect(doc?.primaryImageUrl).toBe('http://localhost:4000/uploads/products/case.png');
    expect(doc?.sellerSlugs).toEqual(['apex', 'beta']);
    expect(doc?.inStockSellerSlugs).toEqual(['apex']);
    expect(doc?.sellerOffers).toEqual([
      {
        sellerSlug: 'apex',
        priceMinor: 1200,
        listPriceMinor: 1500,
        currency: 'USD',
        inStock: true,
        volumeMaxBps: 1000,
      },
      {
        sellerSlug: 'beta',
        priceMinor: 1400,
        listPriceMinor: null,
        currency: 'USD',
        inStock: false,
        volumeMaxBps: null,
      },
    ]);
    // The search card badge follows the buy-box seller (plan/34 VP10).
    expect(doc?.buyBoxVolumeMaxBps).toBe(1000);
  });

  it('ignores expired sales and treats them as regular prices', async () => {
    const mockPrisma = {
      variant: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'var-1',
          skuCode: 'SKU-1',
          status: 'active',
          deletedAt: null,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-02T00:00:00Z'),
          product: {
            id: 'prod-1',
            slug: 'phone-case',
            status: 'active',
            deletedAt: null,
            titleI18n: { en: 'Phone Case' },
            descriptionI18n: { en: 'Rugged phone case' },
            categoryId: 'cat-cases',
            category: { slug: 'cases', nameI18n: { en: 'Cases' } },
            brand: null,
          },
          optionValues: [],
        }),
      },
      offer: {
        findMany: vi.fn().mockResolvedValue([
          {
            sellerId: 'seller-expired',
            priceMinor: 2000,
            salePriceMinor: 1400,
            saleStartsAt: new Date('2026-10-01T00:00:00Z'),
            saleEndsAt: new Date('2026-10-15T00:00:00Z'), // Ended in October
            currency: 'USD',
            stocks: [{ onHand: 5, reserved: 0, backorder: false }],
          },
        ]),
      },
      seller: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 'seller-expired', shop: { slug: 'expired-shop', deletedAt: null } },
          ]),
      },
      volumePrice: { findMany: vi.fn().mockResolvedValue([]) },
      buybox: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      mediaAsset: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      $queryRawUnsafe: vi.fn().mockResolvedValue([{ slug: 'cases' }]),
    } as object as PrismaClient;

    const doc = await buildSearchDocumentForVariant(mockPrisma, 'var-1');
    expect(doc?.sellerOffers).toEqual([
      {
        sellerSlug: 'expired-shop',
        priceMinor: 2000,
        listPriceMinor: null,
        currency: 'USD',
        inStock: true,
        volumeMaxBps: null,
      },
    ]);
    expect(doc?.priceRangeMinor).toEqual({ min: 2000, max: 2000 });
  });

  it('reverts buyBoxPriceMinor, buyBoxWinnerOfferId, and priceRangeMinor when buybox row reflects an expired sale', async () => {
    const mockPrisma = {
      variant: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'var-expired',
          status: 'active',
          deletedAt: null,
          productId: 'prod-1',
          skuCode: 'SKU-EXPIRED',
          createdAt: new Date('2026-01-01'),
          updatedAt: new Date('2026-01-02'),
          product: {
            id: 'prod-1',
            status: 'active',
            deletedAt: null,
            slug: 'product-expired-sale',
            titleI18n: { en: 'Product Expired Sale' },
            descriptionI18n: { en: 'Description' },
            currency: 'USD',
            categoryId: 'cat-1',
            category: { slug: 'cases', nameI18n: { en: 'Cases' } },
            brand: { id: 'b-1', name: 'Brand', slug: 'brand' },
          },
          optionValues: [],
        }),
      },
      offer: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'offer-1',
            sellerId: 'seller-1',
            priceMinor: 2000,
            salePriceMinor: 1400,
            saleStartsAt: new Date('2026-09-01'),
            saleEndsAt: new Date('2026-10-31'), // EXPIRED
            currency: 'USD',
            stocks: [{ onHand: 10, reserved: 0, backorder: false }],
          },
        ]),
      },
      seller: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: 'seller-1', shop: { slug: 'apex', deletedAt: null } }]),
      },
      volumePrice: { findMany: vi.fn().mockResolvedValue([]) },
      buybox: {
        findUnique: vi.fn().mockResolvedValue({
          variantId: 'var-expired',
          minPriceMinor: 2000, // Recalculated from expired 1400 to 2000
          maxPriceMinor: 2000,
          sellerCount: 1,
          winningOfferId: 'offer-1',
          winningPriceMinor: 2000, // Reverted from 1400 to 2000
          winningCurrency: 'USD',
          winningSellerName: 'Apex',
        }),
      },
      mediaAsset: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      $queryRawUnsafe: vi.fn().mockResolvedValue([{ slug: 'cases' }]),
    } as object as PrismaClient;

    const doc = await buildSearchDocumentForVariant(mockPrisma, 'var-expired');
    expect(doc?.buyBoxPriceMinor).toBe(2000);
    expect(doc?.priceRangeMinor).toEqual({ min: 2000, max: 2000 });
    expect(doc?.buyBoxWinnerOfferId).toBe('offer-1');
  });
});

describe('bestOfferPerSeller', () => {
  const o = (sellerSlug: string, priceMinor: number, inStock: boolean) => ({
    sellerSlug,
    priceMinor,
    listPriceMinor: null,
    currency: 'USD',
    inStock,
    volumeMaxBps: null,
  });
  it('keeps one offer per seller: in stock beats cheaper out-of-stock, then cheapest', () => {
    expect(bestOfferPerSeller([o('a', 500, false), o('a', 900, true), o('a', 800, true)])).toEqual([
      o('a', 800, true),
    ]);
  });
});

describe('descriptionText', () => {
  it('reads TipTap docs and legacy HTML strings, and never throws on junk', () => {
    expect(
      descriptionText({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Soft cotton' }] }],
      }),
    ).toBe('Soft cotton');
    expect(descriptionText('<p>Rugged</p>')).toBe('Rugged');
    expect(descriptionText({ type: 'nope' })).toBe('');
    expect(descriptionText(undefined)).toBe('');
  });
});

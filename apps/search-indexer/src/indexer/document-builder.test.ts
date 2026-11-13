import { describe, it, expect, vi } from 'vitest';
import type { PrismaClient } from '@shopnetic/db';
import { buildSearchDocumentForVariant } from './document-builder.js';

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
            priceMinor: 1500,
            salePriceMinor: 1200,
            stocks: [{ onHand: 10, reserved: 2, backorder: false }],
          },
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
        }),
      },
      mediaAsset: {
        findFirst: vi.fn().mockResolvedValue({
          fileKey: 'products/case.png',
        }),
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
    expect(doc?.primaryImageUrl).toBe('http://localhost:4000/uploads/products/case.png');
  });
});

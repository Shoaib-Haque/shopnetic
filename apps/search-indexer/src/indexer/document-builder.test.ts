import { describe, it, expect, vi } from 'vitest';
import type { PrismaClient } from '@shopnetic/db';
import {
  bestOfferPerSeller,
  buildSearchDocumentForVariant,
  computeWeightedRating,
  descriptionText,
} from './document-builder.js';

const OPTIONS = { storagePublicBaseUrl: 'https://cdn.example.test/media/' };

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
      OPTIONS,
    );
    expect(doc).toBeNull();
  });

  it('plan/51 DG-T57: a licence key product is digital, in stock while it has free keys', async () => {
    const variantId = '018f0000-0000-7000-8000-000000000011';
    const mockPrisma = {
      variant: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue({
          id: variantId,
          skuCode: 'KEY-1',
          status: 'active',
          deletedAt: null,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-02T00:00:00Z'),
          product: {
            id: '018f0000-0000-7000-8000-000000000012',
            slug: 'game-key',
            status: 'active',
            deletedAt: null,
            kind: 'digital_key',
            titleI18n: { en: 'Game key' },
            descriptionI18n: { en: '' },
            categoryId: '018f0000-0000-7000-8000-000000000003',
            category: { slug: 'games', nameI18n: { en: 'Games' } },
            brand: null,
          },
          optionValues: [],
        }),
      },
      offer: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'offer-key',
            sellerId: 'seller-a',
            priceMinor: 1999,
            salePriceMinor: null,
            currency: 'USD',
            stocks: [],
          },
        ]),
      },
      licenseKey: {
        groupBy: vi.fn().mockResolvedValue([{ offerId: 'offer-key', _count: { _all: 2 } }]),
      },
      seller: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'seller-a',
            ratingAvg: 0,
            ratingCount: 0,
            shop: { slug: 'apex', deletedAt: null },
          },
        ]),
      },
      volumePrice: { findMany: vi.fn().mockResolvedValue([]) },
      campaignEntry: { findMany: vi.fn().mockResolvedValue([]) },
      buybox: { findUnique: vi.fn().mockResolvedValue(null) },
      mediaAsset: { findMany: vi.fn().mockResolvedValue([]) },
      $queryRawUnsafe: vi.fn().mockResolvedValue([{ slug: 'games' }]),
    } as object as PrismaClient;

    const doc = await buildSearchDocumentForVariant(mockPrisma, variantId, OPTIONS);
    expect(doc?.productKind).toBe('digital_key');
    expect(doc?.isDigital).toBe(true);
    expect(doc?.inStock).toBe(true);
  });

  it('builds full SearchDocument with buybox and attributes', async () => {
    const mockPrisma = {
      variant: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'v-1', optionValues: [{ optionValue: { swatchHex: '#000000' } }] },
          { id: 'v-2', optionValues: [{ optionValue: { swatchHex: '#ffffff' } }] },
        ]),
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
      campaignEntry: { findMany: vi.fn().mockResolvedValue([]) },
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
      OPTIONS,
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
    expect(doc?.isDigital).toBe(false);
    expect(doc?.buyBoxPriceMinor).toBe(1200);
    expect(doc?.buyBoxWinningSellerName).toBe('TechStore');
    // plan/43 BM-D6: the buy box seller (seller-a) has enough ratings.
    expect(doc?.buyBoxSellerRatingAvg).toBe(4.25);
    expect(doc?.primaryImageUrl).toBe('https://cdn.example.test/media/products/case.png');
    expect(doc?.sellerSlugs).toEqual(['apex', 'beta']);
    expect(doc?.inStockSellerSlugs).toEqual(['apex']);
    expect(doc?.sellerOffers).toEqual([
      {
        sellerSlug: 'apex',
        priceMinor: 1200,
        listPriceMinor: 1500,
        campaignName: null,
        campaignSlug: null,
        campaignType: null,
        campaignEndsAt: null,
        campaignSoldOut: false,
        currency: 'USD',
        inStock: true,
        volumeMaxBps: 1000,
      },
      {
        sellerSlug: 'beta',
        priceMinor: 1400,
        listPriceMinor: null,
        campaignName: null,
        campaignSlug: null,
        campaignType: null,
        campaignEndsAt: null,
        campaignSoldOut: false,
        currency: 'USD',
        inStock: false,
        volumeMaxBps: null,
      },
    ]);
    // The search card badge follows the buy-box seller (plan/34 VP10).
    expect(doc?.buyBoxVolumeMaxBps).toBe(1000);
  });

  describe('campaign price (plan/49 CM2b)', () => {
    const offerId = '018f0000-0000-7000-8000-000000000005';
    const build = async (
      entry: object | null,
      winningPriceMinor: bigint,
      salePriceMinor?: bigint,
      onHand = 10,
    ) => {
      const offer = {
        id: offerId,
        sellerId: 'seller-a',
        priceMinor: 2000n,
        salePriceMinor: salePriceMinor ?? null,
        saleStartsAt: null,
        saleEndsAt: null,
        currency: 'USD',
        stocks: [{ onHand, reserved: 1, backorder: false }],
      };
      const row = {
        id: 'entry-1',
        campaignId: 'campaign-1',
        offerId,
        status: 'approved',
        campaignPriceMinor: 1500n,
        fundingBaseMinor: 2000n,
        dealQty: 5,
        soldQty: 1,
        perBuyerLimit: null,
        sellerContinue: false,
        liveFrom: new Date(Date.now() - 1000),
        liveTo: null,
        endsAt: new Date(Date.now() + 60_000),
        campaign: {
          slug: 'sale',
          name: { en: '12.12 Sale' },
          platformShareBps: 0,
          budgetMinor: null,
          spentMinor: 0n,
          allowSellerContinue: false,
        },
        offer,
        ...entry,
      };
      const prisma = {
        variant: {
          findMany: vi.fn().mockResolvedValue([]),
          findUnique: vi.fn().mockResolvedValue({
            id: 'var-1',
            status: 'active',
            deletedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            product: {
              id: 'prod-1',
              kind: 'physical',
              slug: 'tee',
              status: 'active',
              deletedAt: null,
              titleI18n: { en: 'Tee' },
              category: { slug: 'tees', nameI18n: { en: 'Tees' } },
            },
            optionValues: [],
          }),
        },
        offer: { findMany: vi.fn().mockResolvedValue([offer]) },
        seller: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'seller-a',
              ratingAvg: 0,
              ratingCount: 0,
              shop: { slug: 'apex', deletedAt: null },
            },
          ]),
        },
        volumePrice: { findMany: vi.fn().mockResolvedValue([]) },
        // Asked twice: entries to list, then only the approved ones that are on.
        campaignEntry: { findMany: vi.fn().mockResolvedValue(entry ? [row] : []) },
        buybox: {
          findUnique: vi.fn().mockResolvedValue({
            winningOfferId: offerId,
            winningSellerId: 'seller-a',
            winningPriceMinor,
            minPriceMinor: winningPriceMinor,
            maxPriceMinor: winningPriceMinor,
            sellerCount: 1,
          }),
        },
        mediaAsset: { findMany: vi.fn().mockResolvedValue([]) },
        $queryRawUnsafe: vi.fn().mockResolvedValue([]),
      } as object as PrismaClient;
      const doc = await buildSearchDocumentForVariant(prisma, 'var-1', OPTIONS);
      const shop = doc?.sellerOffers[0];
      return {
        box: [doc?.buyBoxPriceMinor, doc?.buyBoxListPriceMinor, doc?.buyBoxCampaignName],
        shop: [shop?.priceMinor, shop?.listPriceMinor, shop?.campaignName],
        soldOut: [doc?.buyBoxCampaignSoldOut, shop?.campaignSoldOut],
        sale: [
          doc?.onSale,
          doc?.buyBoxRegularPriceMinor,
          doc?.onSaleSellerSlugs,
          doc?.buyBoxLowStock,
        ],
      };
    };

    it('on: campaign price, struck own price and the name', async () => {
      expect(await build({}, 1500n)).toEqual({
        box: [1500, 2000, '12.12 Sale'],
        shop: [1500, 2000, '12.12 Sale'],
        soldOut: [false, false],
        sale: [true, 2000, ['apex'], null],
      });
    });

    it('sold out: own price and why; no campaign or a lower own sale: own price only', async () => {
      expect(await build({ status: 'sold_out', liveTo: new Date() }, 2000n)).toEqual({
        box: [2000, null, '12.12 Sale'],
        shop: [2000, null, '12.12 Sale'],
        soldOut: [true, true],
        sale: [false, null, [], null],
      });
      const own = {
        box: [2000, null, null],
        shop: [2000, null, null],
        soldOut: [false, false],
        sale: [false, null, [], null],
      };
      expect(await build(null, 2000n)).toEqual(own);
      expect(await build({}, 1400n, 1400n)).toEqual({
        ...own,
        box: [1400, null, null],
        shop: [1400, 2000, null],
        sale: [true, 2000, ['apex'], null],
      });
    });

    it('counts the units that are left only from 1 to the limit (plan/54 M4)', async () => {
      const left = async (onHand: number) => (await build(null, 2000n, undefined, onHand)).sale[3];
      expect([await left(1), await left(2), await left(6), await left(7)]).toEqual([
        null,
        1,
        5,
        null,
      ]);
    });

    it('an old buy box price is never called a campaign price', async () => {
      expect((await build({}, 2000n)).box).toEqual([2000, null, null]);
    });
  });

  it('ignores expired sales and treats them as regular prices', async () => {
    const mockPrisma = {
      variant: {
        findMany: vi.fn().mockResolvedValue([]),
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
      campaignEntry: { findMany: vi.fn().mockResolvedValue([]) },
      buybox: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      mediaAsset: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      $queryRawUnsafe: vi.fn().mockResolvedValue([{ slug: 'cases' }]),
    } as object as PrismaClient;

    const doc = await buildSearchDocumentForVariant(mockPrisma, 'var-1', OPTIONS);
    expect(doc?.sellerOffers).toEqual([
      {
        sellerSlug: 'expired-shop',
        priceMinor: 2000,
        listPriceMinor: null,
        campaignName: null,
        campaignSlug: null,
        campaignType: null,
        campaignEndsAt: null,
        campaignSoldOut: false,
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
        findMany: vi.fn().mockResolvedValue([]),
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
      campaignEntry: { findMany: vi.fn().mockResolvedValue([]) },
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

    const doc = await buildSearchDocumentForVariant(mockPrisma, 'var-expired', OPTIONS);
    expect(doc?.buyBoxPriceMinor).toBe(2000);
    expect(doc?.priceRangeMinor).toEqual({ min: 2000, max: 2000 });
    expect(doc?.buyBoxWinnerOfferId).toBe('offer-1');
  });

  it('includes campaign slug, type and end time on buyBox and sellerOffers when campaign entry is live', async () => {
    const endsAt = new Date('2099-12-14T00:00:00.000Z');
    const mockPrisma = {
      variant: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'v-1', optionValues: [{ optionValue: { swatchHex: '#000000' } }] },
          { id: 'v-2', optionValues: [{ optionValue: { swatchHex: '#ffffff' } }] },
        ]),
        findUnique: vi.fn().mockResolvedValue({
          id: '018f0000-0000-7000-8000-000000000001',
          skuCode: 'VAR-123',
          status: 'active',
          deletedAt: null,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-02T00:00:00Z'),
          product: {
            id: '018f0000-0000-7000-8000-000000000002',
            slug: 'test-tee',
            titleI18n: { en: 'Test Tee' },
            descriptionI18n: null,
            categoryId: '018f0000-0000-7000-8000-000000000003',
            basePriceMinor: 2000n,
            currency: 'USD',
            status: 'active',
            deletedAt: null,
            ratingAvg: null,
            ratingCount: 0,
            category: {
              id: '018f0000-0000-7000-8000-000000000003',
              slug: 'apparel',
              nameI18n: { en: 'Apparel' },
            },
            brand: null,
          },
          optionValues: [],
        }),
      },
      offer: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'offer-1',
            sellerId: 'seller-1',
            priceMinor: 2000n,
            salePriceMinor: null,
            saleStartsAt: null,
            saleEndsAt: null,
            currency: 'USD',
            stocks: [{ onHand: 10, reserved: 0, backorder: false }],
          },
        ]),
      },
      campaignEntry: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'entry-1',
            campaignId: 'camp-1',
            offerId: 'offer-1',
            status: 'approved',
            campaignPriceMinor: 1500n,
            fundingBaseMinor: 2000n,
            dealQty: 50,
            soldQty: 10,
            perBuyerLimit: null,
            sellerContinue: false,
            liveFrom: new Date('2020-01-01T00:00:00.000Z'),
            liveTo: null,
            endsAt,
            campaign: {
              slug: 'flash-12',
              name: { en: 'Flash 12' },
              type: 'flash',
              platformShareBps: 0,
              budgetMinor: null,
              spentMinor: 0n,
              allowSellerContinue: true,
            },
            offer: {
              priceMinor: 2000n,
              salePriceMinor: null,
              saleStartsAt: null,
              saleEndsAt: null,
            },
          },
        ]),
      },
      campaignClaim: { groupBy: vi.fn().mockResolvedValue([]) },
      campaignUse: { groupBy: vi.fn().mockResolvedValue([]) },
      seller: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'seller-1',
            ratingAvg: 0,
            ratingCount: 0,
            shop: { slug: 'apex', deletedAt: null },
          },
        ]),
      },
      volumePrice: { findMany: vi.fn().mockResolvedValue([]) },
      buybox: {
        findUnique: vi.fn().mockResolvedValue({
          winningOfferId: 'offer-1',
          winningPriceMinor: 1500n,
          winningCurrency: 'USD',
          winningSellerId: 'seller-1',
          winningSellerName: 'Apex',
          minPriceMinor: 1500n,
          maxPriceMinor: 1500n,
          sellerCount: 1,
        }),
      },
      mediaAsset: { findMany: vi.fn().mockResolvedValue([]) },
      $queryRawUnsafe: vi.fn().mockResolvedValue([{ slug: 'apparel' }]),
    } as object as PrismaClient;

    const doc = await buildSearchDocumentForVariant(
      mockPrisma,
      '018f0000-0000-7000-8000-000000000001',
      OPTIONS,
    );
    expect(doc?.buyBoxCampaignName).toBe('Flash 12');
    expect(doc?.buyBoxCampaignSlug).toBe('flash-12');
    expect(doc?.buyBoxCampaignType).toBe('flash');
    expect(doc?.buyBoxCampaignEndsAt).toBe(endsAt.toISOString());
    expect(doc?.sellerOffers[0]?.campaignSlug).toBe('flash-12');
    expect(doc?.sellerOffers[0]?.campaignType).toBe('flash');
    expect(doc?.sellerOffers[0]?.campaignEndsAt).toBe(endsAt.toISOString());
  });
});

describe('bestOfferPerSeller', () => {
  const o = (sellerSlug: string, priceMinor: number, inStock: boolean) => ({
    sellerSlug,
    priceMinor,
    listPriceMinor: null,
    campaignName: null,
    campaignSlug: null,
    campaignType: null,
    campaignEndsAt: null,
    campaignSoldOut: false,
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

describe('computeWeightedRating (REPORT N2)', () => {
  it('ranks many strong reviews above a single 5-star review', () => {
    const oneFiveStar = computeWeightedRating(5.0, 1);
    const twentyGood = computeWeightedRating(4.8, 20);
    expect(oneFiveStar).toBeLessThan(twentyGood);
    expect(computeWeightedRating(0, 0)).toBe(0);
  });
});

describe('redesign document fields (REPORT N1)', () => {
  it('populates secondaryImageUrl, swatchHexes, variantCount, and categoryColorToken', async () => {
    const mockPrisma = {
      variant: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'v1',
          skuCode: 'TEE-BLK',
          status: 'active',
          deletedAt: null,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-02T00:00:00Z'),
          product: {
            id: 'p1',
            slug: 'tee',
            status: 'active',
            deletedAt: null,
            kind: 'physical',
            titleI18n: { en: 'Tee' },
            descriptionI18n: { en: '' },
            ratingAvg: 4.8,
            ratingCount: 20,
            categoryId: 'c1',
            category: { slug: 'fashion', nameI18n: { en: 'Fashion' }, colorToken: 'style' },
            brand: null,
          },
          optionValues: [],
        }),
        findMany: vi.fn().mockResolvedValue([
          { id: 'v1', optionValues: [{ optionValue: { swatchHex: '#111111' } }] },
          { id: 'v2', optionValues: [{ optionValue: { swatchHex: '#ff0000' } }] },
          { id: 'v3', optionValues: [{ optionValue: { swatchHex: '#111111' } }] },
        ]),
      },
      offer: { findMany: vi.fn().mockResolvedValue([]) },
      seller: { findMany: vi.fn().mockResolvedValue([]) },
      volumePrice: { findMany: vi.fn().mockResolvedValue([]) },
      campaignEntry: { findMany: vi.fn().mockResolvedValue([]) },
      buybox: { findUnique: vi.fn().mockResolvedValue(null) },
      mediaAsset: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'm1',
            fileKey: 'products/tee-1.webp',
            isCutout: false,
            tags: [],
            variants: {
              '320': {
                webp: { key: 'products/tee-1-w320.webp', url: '', width: 320, format: 'webp' },
              },
            },
          },
          { id: 'm2', fileKey: 'products/tee-2.webp', tags: [] },
        ]),
      },
      $queryRawUnsafe: vi
        .fn()
        .mockResolvedValue([
          { slug: 'fashion', color_token: 'style', name_i18n: { en: 'Fashion' } },
        ]),
    } as object as PrismaClient;

    const doc = await buildSearchDocumentForVariant(mockPrisma, 'v1', {
      storagePublicBaseUrl: 'https://cdn.shopnetic.test/uploads',
    });
    expect(doc?.primaryImageIsCutout).toBe(false);
    expect(doc?.department).toEqual({
      slug: 'fashion',
      name: { en: 'Fashion' },
      colorToken: 'style',
    });
    expect(doc?.primaryImageUrl).toBe('https://cdn.shopnetic.test/uploads/products/tee-1.webp');
    expect(doc?.secondaryImageUrl).toBe('https://cdn.shopnetic.test/uploads/products/tee-2.webp');
    expect(doc?.primaryImageSrcSet).toBe(
      'https://cdn.shopnetic.test/uploads/products/tee-1-w320.webp 320w',
    );
    expect(doc?.secondaryImageSrcSet).toBeNull();
    expect(doc?.swatchHexes).toEqual(['#111111', '#ff0000']);
    expect(doc?.variantCount).toBe(3);
    expect(doc?.categoryColorToken).toBe('style');
    expect(doc?.weightedRating).toBeCloseTo(4.533, 2);
  });
});

import { describe, expect, it, vi } from 'vitest';
import {
  recalculateBuybox,
  type BuyboxRecalculateDb,
  type BuyboxRecalculateTx,
} from './recalculate-buybox.js';

const noCampaigns = {
  campaignEntry: { findMany: vi.fn().mockResolvedValue([]) },
  campaignClaim: {},
  campaignUse: {},
} as never as Pick<BuyboxRecalculateTx, 'campaignEntry' | 'campaignClaim' | 'campaignUse'>;

describe('recalculateBuybox worker utility', () => {
  it('selects the lowest priced in-stock offer as winner and updates buybox', async () => {
    const mockUpsert = vi.fn().mockResolvedValue({});
    const mockExecuteRaw = vi.fn().mockResolvedValue(1);

    const variantId = 'var-1';
    const mockTx: BuyboxRecalculateTx = {
      $executeRaw: mockExecuteRaw,
      variant: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue({
          id: variantId,
          product: { currency: 'USD', kind: 'physical' },
        }),
      },
      licenseKey: { groupBy: vi.fn().mockResolvedValue([]) },
      offer: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'offer-expensive',
            sellerId: 'seller-1',
            variantId,
            priceMinor: 2500n,
            salePriceMinor: null,
            currency: 'USD',
            handlingDays: 2,
            createdAt: new Date('2026-01-01'),
            stocks: [{ onHand: 10, reserved: 0, backorder: false }],
          },
          {
            id: 'offer-cheapest',
            sellerId: 'seller-2',
            variantId,
            priceMinor: 1999n,
            salePriceMinor: null,
            currency: 'USD',
            handlingDays: 3,
            createdAt: new Date('2026-01-02'),
            stocks: [{ onHand: 5, reserved: 0, backorder: false }],
          },
        ]),
      },
      seller: {
        findMany: vi.fn().mockResolvedValue([{ id: 'seller-1' }, { id: 'seller-2' }]),
        findUnique: vi.fn().mockResolvedValue({
          id: 'seller-2',
          legalName: 'Apex Sellers LLC',
          shop: { displayName: 'Apex Sellers' },
        }),
      },
      ...noCampaigns,
      buybox: {
        upsert: mockUpsert,
      },
    };

    const mockPrisma: BuyboxRecalculateDb = {
      $transaction: vi
        .fn()
        .mockImplementation(
          async <T>(callback: (tx: BuyboxRecalculateTx) => Promise<T>): Promise<T> => {
            return callback(mockTx);
          },
        ),
    };

    await recalculateBuybox(mockPrisma, variantId);

    expect(mockExecuteRaw).toHaveBeenCalled();
    expect(mockUpsert).toHaveBeenCalledWith({
      where: { variantId },
      update: expect.objectContaining({
        winningOfferId: 'offer-cheapest',
        winningSellerId: 'seller-2',
        winningSellerName: 'Apex Sellers',
        winningPriceMinor: 1999n,
        winningCurrency: 'USD',
        sellerCount: 2,
        minPriceMinor: 1999n,
        maxPriceMinor: 2500n,
      }),
      create: expect.objectContaining({
        variantId,
        winningOfferId: 'offer-cheapest',
        winningSellerId: 'seller-2',
        winningSellerName: 'Apex Sellers',
        winningPriceMinor: 1999n,
        winningCurrency: 'USD',
      }),
    });
  });

  it('sets winningOfferId to null when no active offers have stock', async () => {
    const mockUpsert = vi.fn().mockResolvedValue({});
    const mockExecuteRaw = vi.fn().mockResolvedValue(1);

    const variantId = 'var-2';
    const mockTx: BuyboxRecalculateTx = {
      $executeRaw: mockExecuteRaw,
      variant: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue({
          id: variantId,
          product: { currency: 'USD', kind: 'physical' },
        }),
      },
      licenseKey: { groupBy: vi.fn().mockResolvedValue([]) },
      offer: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'offer-out-of-stock',
            sellerId: 'seller-1',
            variantId,
            priceMinor: 1500n,
            salePriceMinor: null,
            currency: 'USD',
            handlingDays: 1,
            createdAt: new Date('2026-01-01'),
            stocks: [{ onHand: 0, reserved: 0, backorder: false }],
          },
        ]),
      },
      seller: {
        findMany: vi.fn().mockResolvedValue([{ id: 'seller-1' }]),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      ...noCampaigns,
      buybox: {
        upsert: mockUpsert,
      },
    };

    const mockPrisma: BuyboxRecalculateDb = {
      $transaction: vi
        .fn()
        .mockImplementation(
          async <T>(callback: (tx: BuyboxRecalculateTx) => Promise<T>): Promise<T> => {
            return callback(mockTx);
          },
        ),
    };

    await recalculateBuybox(mockPrisma, variantId);

    expect(mockUpsert).toHaveBeenCalledWith({
      where: { variantId },
      update: expect.objectContaining({
        winningOfferId: null,
        winningSellerId: null,
        winningSellerName: null,
        winningPriceMinor: null,
        winningCurrency: null,
      }),
      create: expect.objectContaining({
        variantId,
        winningOfferId: null,
        winningSellerId: null,
      }),
    });
  });

  it('drops buybox winning price and min price to sale price when sale starts', async () => {
    const mockUpsert = vi.fn().mockResolvedValue({});
    const mockExecuteRaw = vi.fn().mockResolvedValue(1);

    const variantId = 'var-sale-start';
    const mockTx: BuyboxRecalculateTx = {
      $executeRaw: mockExecuteRaw,
      variant: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue({
          id: variantId,
          product: { currency: 'USD', kind: 'physical' },
        }),
      },
      licenseKey: { groupBy: vi.fn().mockResolvedValue([]) },
      offer: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'offer-promo',
            sellerId: 'seller-1',
            variantId,
            priceMinor: 2000n,
            salePriceMinor: 1400n,
            saleStartsAt: new Date(Date.now() - 3600_000), // started 1h ago
            saleEndsAt: new Date(Date.now() + 3600_000), // ends in 1h
            currency: 'USD',
            handlingDays: 1,
            createdAt: new Date('2026-01-01'),
            stocks: [{ onHand: 10, reserved: 0, backorder: false }],
          },
        ]),
      },
      seller: {
        findMany: vi.fn().mockResolvedValue([{ id: 'seller-1' }]),
        findUnique: vi.fn().mockResolvedValue({
          id: 'seller-1',
          legalName: 'Apex Sellers LLC',
          shop: { displayName: 'Apex Sellers' },
        }),
      },
      ...noCampaigns,
      buybox: {
        upsert: mockUpsert,
      },
    };

    const mockPrisma: BuyboxRecalculateDb = {
      $transaction: vi
        .fn()
        .mockImplementation(
          async <T>(callback: (tx: BuyboxRecalculateTx) => Promise<T>): Promise<T> => {
            return callback(mockTx);
          },
        ),
    };

    await recalculateBuybox(mockPrisma, variantId);

    expect(mockUpsert).toHaveBeenCalledWith({
      where: { variantId },
      update: expect.objectContaining({
        winningOfferId: 'offer-promo',
        winningPriceMinor: 1400n,
        minPriceMinor: 1400n,
        maxPriceMinor: 1400n,
      }),
      create: expect.objectContaining({
        variantId,
        winningOfferId: 'offer-promo',
        winningPriceMinor: 1400n,
      }),
    });
  });

  it('reverts buybox winning price and min price to regular price when sale expires', async () => {
    const mockUpsert = vi.fn().mockResolvedValue({});
    const mockExecuteRaw = vi.fn().mockResolvedValue(1);

    const variantId = 'var-sale-expired';
    const mockTx: BuyboxRecalculateTx = {
      $executeRaw: mockExecuteRaw,
      variant: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue({
          id: variantId,
          product: { currency: 'USD', kind: 'physical' },
        }),
      },
      licenseKey: { groupBy: vi.fn().mockResolvedValue([]) },
      offer: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'offer-expired-promo',
            sellerId: 'seller-1',
            variantId,
            priceMinor: 2000n,
            salePriceMinor: 1400n,
            saleStartsAt: new Date('2026-09-01'),
            saleEndsAt: new Date('2026-10-31'), // EXPIRED!
            currency: 'USD',
            handlingDays: 2,
            createdAt: new Date('2026-01-01'),
            stocks: [{ onHand: 10, reserved: 0, backorder: false }],
          },
          {
            id: 'offer-regular-competitor',
            sellerId: 'seller-2',
            variantId,
            priceMinor: 1800n,
            salePriceMinor: null,
            currency: 'USD',
            handlingDays: 2,
            createdAt: new Date('2026-01-02'),
            stocks: [{ onHand: 5, reserved: 0, backorder: false }],
          },
        ]),
      },
      seller: {
        findMany: vi.fn().mockResolvedValue([{ id: 'seller-1' }, { id: 'seller-2' }]),
        findUnique: vi.fn().mockResolvedValue({
          id: 'seller-2',
          legalName: 'Beta LLC',
          shop: { displayName: 'Beta Shop' },
        }),
      },
      ...noCampaigns,
      buybox: {
        upsert: mockUpsert,
      },
    };

    const mockPrisma: BuyboxRecalculateDb = {
      $transaction: vi
        .fn()
        .mockImplementation(
          async <T>(callback: (tx: BuyboxRecalculateTx) => Promise<T>): Promise<T> => {
            return callback(mockTx);
          },
        ),
    };

    await recalculateBuybox(mockPrisma, variantId);

    // Because seller 1's sale expired, seller 1's effective price is 2000n.
    // Seller 2 wins at 1800n! Min price is 1800n, max price is 2000n.
    expect(mockUpsert).toHaveBeenCalledWith({
      where: { variantId },
      update: expect.objectContaining({
        winningOfferId: 'offer-regular-competitor',
        winningSellerId: 'seller-2',
        winningPriceMinor: 1800n,
        minPriceMinor: 1800n,
        maxPriceMinor: 2000n,
      }),
      create: expect.objectContaining({
        variantId,
        winningOfferId: 'offer-regular-competitor',
        winningPriceMinor: 1800n,
      }),
    });
  });
});

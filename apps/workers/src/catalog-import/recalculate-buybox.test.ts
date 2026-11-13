import { describe, expect, it, vi } from 'vitest';
import {
  recalculateBuybox,
  type BuyboxRecalculateDb,
  type BuyboxRecalculateTx,
} from './recalculate-buybox.js';

describe('recalculateBuybox worker utility', () => {
  it('selects the lowest priced in-stock offer as winner and updates buybox', async () => {
    const mockUpsert = vi.fn().mockResolvedValue({});
    const mockExecuteRaw = vi.fn().mockResolvedValue(1);

    const variantId = 'var-1';
    const mockTx: BuyboxRecalculateTx = {
      $executeRaw: mockExecuteRaw,
      variant: {
        findUnique: vi.fn().mockResolvedValue({
          id: variantId,
          product: { currency: 'USD' },
        }),
      },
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
        findUnique: vi.fn().mockResolvedValue({
          id: variantId,
          product: { currency: 'USD' },
        }),
      },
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
});

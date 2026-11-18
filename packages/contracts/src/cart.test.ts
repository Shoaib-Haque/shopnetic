import { describe, expect, it } from 'vitest';
import {
  addToCartSchema,
  cartItemSnapshotSchema,
  cartResponseSchema,
  PLATFORM_LINE_QTY_CAP,
  updateCartItemQtySchema,
} from './cart.js';

describe('Cart Contracts', () => {
  it('enforces platform line qty cap of 10 on add and update', () => {
    expect(PLATFORM_LINE_QTY_CAP).toBe(10);

    const validAdd = addToCartSchema.safeParse({
      offerId: '01a1d335-1806-7260-8f29-815f54b89ea1',
      qty: 10,
    });
    expect(validAdd.success).toBe(true);

    const overAdd = addToCartSchema.safeParse({
      offerId: '01a1d335-1806-7260-8f29-815f54b89ea1',
      qty: 11,
    });
    expect(overAdd.success).toBe(false);

    const zeroAdd = addToCartSchema.safeParse({
      offerId: '01a1d335-1806-7260-8f29-815f54b89ea1',
      qty: 0,
    });
    expect(zeroAdd.success).toBe(false);

    const validUpdate = updateCartItemQtySchema.safeParse({
      qty: 5,
      expectedUpdatedAt: new Date().toISOString(),
    });
    expect(validUpdate.success).toBe(true);

    const overUpdate = updateCartItemQtySchema.safeParse({
      qty: 15,
      expectedUpdatedAt: new Date().toISOString(),
    });
    expect(overUpdate.success).toBe(false);
  });

  it('validates snapshot condition using offerConditionSchema (6 values)', () => {
    const validSnapshot = cartItemSnapshotSchema.safeParse({
      productTitle: { en: 'Organic Cotton T-Shirt' },
      variantTitle: 'Medium / Blue',
      sku: 'SKU-TEE-M-BLU',
      sellerName: 'Acme Apparel',
      condition: 'refurbished_like_new',
    });
    expect(validSnapshot.success).toBe(true);

    const invalidCondition = cartItemSnapshotSchema.safeParse({
      productTitle: { en: 'Organic Cotton T-Shirt' },
      variantTitle: 'Medium / Blue',
      sku: 'SKU-TEE-M-BLU',
      sellerName: 'Acme Apparel',
      condition: 'damaged',
    });
    expect(invalidCondition.success).toBe(false);
  });

  it('validates full cart response shape with currency USD', () => {
    const validResponse = cartResponseSchema.safeParse({
      id: '01a1d335-1806-7260-8f29-815f54b89ea1',
      currency: 'USD',
      itemCount: 2,
      sellerCount: 1,
      subtotalMinor: 2500,
      updatedAt: new Date().toISOString(),
      groups: [
        {
          sellerId: '01a1d335-1806-7260-8f29-815f54b89ea2',
          sellerName: 'Acme Apparel',
          subtotalMinor: 2500,
          itemCount: 2,
          items: [
            {
              id: '01a1d335-1806-7260-8f29-815f54b89ea3',
              offerId: '01a1d335-1806-7260-8f29-815f54b89ea4',
              variantId: '01a1d335-1806-7260-8f29-815f54b89ea5',
              sellerId: '01a1d335-1806-7260-8f29-815f54b89ea2',
              qty: 2,
              unitPriceMinor: 1250,
              addedPriceMinor: 1250,
              currency: 'USD',
              lineTotalMinor: 2500,
              snapshot: {
                productTitle: { en: 'T-Shirt' },
                variantTitle: 'Medium',
                sku: 'SKU-1',
                sellerName: 'Acme Apparel',
                condition: 'new',
              },
              isAvailable: true,
              availableStock: 10,
              minQty: 1,
              maxQty: 10,
              alerts: [],
              updatedAt: new Date().toISOString(),
            },
          ],
        },
      ],
      unavailableItems: [],
      unacknowledgedAlerts: [],
      canCheckout: true,
    });
    expect(validResponse.success).toBe(true);

    const nonUsd = cartResponseSchema.safeParse({
      ...validResponse.data,
      currency: 'EUR',
    });
    expect(nonUsd.success).toBe(false);
  });
});

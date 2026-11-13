import { describe, expect, it } from 'vitest';
import {
  searchDocumentSchema,
  searchQueryRequestSchema,
  searchQueryResponseSchema,
} from './search.js';

describe('search contracts', () => {
  it('validates a complete search document', () => {
    const doc = {
      id: 'var_11111111-1111-1111-1111-111111111111',
      variantId: '11111111-1111-1111-1111-111111111111',
      productId: '22222222-2222-2222-2222-222222222222',
      sku: 'TEE-BLK-M',
      slug: 'classic-cotton-t-shirt',
      titleI18n: { en: 'Classic Cotton T-Shirt' },
      title: 'Classic Cotton T-Shirt',
      description: 'Comfortable premium cotton t-shirt',
      brandId: '33333333-3333-3333-3333-333333333333',
      brandName: 'Acme Apparel',
      brandSlug: 'acme-apparel',
      categoryId: '44444444-4444-4444-4444-444444444444',
      categoryPath: ['apparel', 'apparel/men', 'apparel/men/shirts'],
      categoryName: 'Shirts',
      attributes: { color: 'Black', size: 'M' },
      priceRangeMinor: { min: 1999, max: 2499 },
      primaryImageUrl: 'https://cdn.shopnetic.test/tshirt.png',
      sellerCount: 3,
      buyBoxWinnerOfferId: '55555555-5555-5555-5555-555555555555',
      buyBoxPriceMinor: 1999,
      buyBoxCurrency: 'USD',
      buyBoxWinningSellerName: 'Apex Sellers',
      ratingAvg: 0,
      ratingCount: 0,
      inStock: true,
      isActive: true,
      createdAt: 1700000000000,
      updatedAt: 1700001000000,
    };

    const parsed = searchDocumentSchema.parse(doc);
    expect(parsed.variantId).toBe('11111111-1111-1111-1111-111111111111');
    expect(parsed.attributes).toEqual({ color: 'Black', size: 'M' });
    expect(parsed.inStock).toBe(true);
  });

  it('validates search query requests with coercion and defaults', () => {
    const parsed = searchQueryRequestSchema.parse({
      q: 'cotton shirt',
      minPrice: '1000',
      maxPrice: '5000',
      inStockOnly: 'true',
      page: '2',
      limit: '12',
    });

    expect(parsed.q).toBe('cotton shirt');
    expect(parsed.minPrice).toBe(1000);
    expect(parsed.maxPrice).toBe(5000);
    expect(parsed.inStockOnly).toBe(true);
    expect(parsed.page).toBe(2);
    expect(parsed.limit).toBe(12);
    expect(parsed.sortBy).toBe('relevance');
  });

  it('validates search query response shape', () => {
    const res = {
      hits: [],
      totalHits: 0,
      page: 1,
      totalPages: 0,
      limit: 24,
      facets: {
        categories: [],
        brands: [],
        attributes: {},
        priceStats: { min: 0, max: 0 },
      },
      zeroResults: true,
      suggestion: 'cotton t-shirt',
    };

    const parsed = searchQueryResponseSchema.parse(res);
    expect(parsed.zeroResults).toBe(true);
    expect(parsed.suggestion).toBe('cotton t-shirt');
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { StorefrontProductDetail, StorefrontVariant } from '@shopnetic/contracts';

vi.mock('server-only', () => ({}));
vi.mock('@/config/server-env', () => ({
  serverEnv: { NEXT_PUBLIC_SITE_URL: 'http://localhost:3000' },
}));

import { productLd } from './product-ld';

describe('productLd', () => {
  const baseProduct: StorefrontProductDetail = {
    kind: 'physical',
    id: 'prod-1',
    slug: 'cool-shirt',
    titleI18n: { en: 'Cool Shirt' },
    descriptionI18n: { en: { type: 'doc', content: [] } },
    brandId: 'brand-1',
    brandName: 'Acme',
    brandSlug: 'acme',
    categoryId: 'cat-1',
    categoryName: { en: 'Shirts' },
    categorySlug: 'shirts',
    categoryPath: ['fashion', 'shirts'],
    basePriceMinor: 2000,
    currency: 'USD',
    ratingAvg: 4.5,
    ratingCount: 10,
    sizeCharts: [],
    fit: null,
    options: [],
    selectedVariantId: 'var-1',
    variants: [],
    media: [],
  };

  it('emits priceValidUntil when saleEndsAt is present on active sale offer', () => {
    const variant: StorefrontVariant = {
      id: 'var-1',
      sku: 'COOL-S',
      comboSignature: 'var-1',
      status: 'active',
      optionValues: [],
      buyBoxOfferId: 'off-1',
      buyBoxPriceMinor: 1500,
      inStock: true,
      offers: [
        {
          id: 'off-1',
          variantId: 'var-1',
          sellerId: 'sel-1',
          sellerName: 'Acme Store',
          sellerSlug: 'acme-store',
          isSellerVerified: true,
          sellerRatingAvg: 0,
          sellerRatingCount: 0,
          priceMinor: 2000,
          salePriceMinor: 1500,
          campaign: null,
          saleEndsAt: '2026-11-25T18:00:00.000Z',
          currency: 'USD',
          condition: 'new',
          conditionNotes: null,
          handlingDays: 1,
          inStock: true,
          availableQuantity: 10,
        },
      ],
    };

    const ld = productLd({
      product: { ...baseProduct, variants: [variant] },
      variant,
      locale: 'en',
      title: 'Cool Shirt',
      description: 'A great cool shirt.',
    });

    expect(ld.offers).toHaveLength(1);
    const offer = ld.offers?.[0];
    expect(offer).toBeDefined();
    if (!offer) throw new Error('Expected offer');
    expect(offer.price).toBe('15.00');
    expect(offer.priceValidUntil).toBe('2026-11-25');
    expect(offer.seller).toEqual({ '@type': 'Organization', name: 'Acme Store' });
  });

  it('omits priceValidUntil when saleEndsAt is null (regular price or expired sale)', () => {
    const variant: StorefrontVariant = {
      id: 'var-1',
      sku: 'COOL-S',
      comboSignature: 'var-1',
      status: 'active',
      optionValues: [],
      buyBoxOfferId: 'off-1',
      buyBoxPriceMinor: 2000,
      inStock: true,
      offers: [
        {
          id: 'off-1',
          variantId: 'var-1',
          sellerId: 'sel-1',
          sellerName: 'Acme Store',
          sellerSlug: 'acme-store',
          isSellerVerified: false,
          sellerRatingAvg: 0,
          sellerRatingCount: 0,
          priceMinor: 2000,
          salePriceMinor: null,
          campaign: null,
          saleEndsAt: null,
          currency: 'USD',
          condition: 'new',
          conditionNotes: null,
          handlingDays: 1,
          inStock: true,
          availableQuantity: 10,
        },
      ],
    };

    const ld = productLd({
      product: { ...baseProduct, variants: [variant] },
      variant,
      locale: 'en',
      title: 'Cool Shirt',
      description: 'A great cool shirt.',
    });

    expect(ld.offers).toHaveLength(1);
    const offer = ld.offers?.[0];
    expect(offer).toBeDefined();
    if (!offer) throw new Error('Expected offer');
    expect(offer.price).toBe('20.00');
    expect(offer.priceValidUntil).toBeUndefined();
  });
});

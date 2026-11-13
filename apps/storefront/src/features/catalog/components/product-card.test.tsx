import { describe, it, expect } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SearchDocument } from '@shopnetic/contracts';
import { ProductCard } from './product-card';

describe('ProductCard', () => {
  const dummyProduct: SearchDocument = {
    id: 'v1',
    variantId: '018f0000-0000-7000-8000-000000000001',
    productId: '018f0000-0000-7000-8000-000000000002',
    sku: 'TEE-BLK-M',
    slug: 'crew-neck-tshirt',
    titleI18n: { en: 'Crew Neck T-Shirt' },
    title: 'Crew Neck T-Shirt',
    description: '100% organic cotton tee',
    brandId: '018f0000-0000-7000-8000-000000000003',
    brandName: 'Nike',
    brandSlug: 'nike',
    categoryId: '018f0000-0000-7000-8000-000000000004',
    categoryPath: ['apparel', 'tops'],
    categoryName: 'Tops',
    attributes: { color: 'black', size: 'M' },
    priceRangeMinor: { min: 2500, max: 3000 },
    primaryImageUrl: 'http://localhost:4000/uploads/tee.jpg',
    sellerCount: 3,
    buyBoxWinnerOfferId: '018f0000-0000-7000-8000-000000000005',
    buyBoxPriceMinor: 2500,
    buyBoxCurrency: 'USD',
    buyBoxWinningSellerName: 'Apex Sellers',
    ratingAvg: 0,
    ratingCount: 0,
    inStock: true,
    isActive: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  it('renders product title, brand, price and seller count', () => {
    const html = renderToStaticMarkup(<ProductCard product={dummyProduct} locale="en" />);

    expect(html).toContain('Crew Neck T-Shirt');
    expect(html).toContain('Nike');
    expect(html).toContain('$25.00');
    expect(html).toContain('3 offers');
  });

  it('links to PDP with locale and slug', () => {
    const html = renderToStaticMarkup(<ProductCard product={dummyProduct} locale="en" />);

    expect(html).toContain('href="/en/p/crew-neck-tshirt"');
  });

  it('shows out of stock badge when product is not in stock', () => {
    const oosProduct = { ...dummyProduct, inStock: false };
    const html = renderToStaticMarkup(<ProductCard product={oosProduct} locale="en" />);

    expect(html).toContain('Out of stock');
  });
});

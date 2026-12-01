import { describe, expect, it } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { SearchDocument } from '@shopnetic/contracts';
import messages from '../../../../messages/en/catalog.json';
import { ListingGridStream } from './listing-grid-stream';
import type { ListingParams } from './params';

const sampleProduct: SearchDocument = {
  id: 'v1',
  variantId: '01a1e924-e4cc-72c2-bbc4-c45a78c96904',
  productId: '01a1d335-181c-7770-ba36-7a69699ffe4a',
  sku: 'TEE-1',
  slug: 'test-product-1',
  titleI18n: { en: 'Test Product 1' },
  title: 'Test Product 1',
  description: 'Test description',
  brandId: null,
  brandName: 'TestBrand',
  brandSlug: 'testbrand',
  categoryId: '01a1d335-17bc-7c22-9a55-79c091259be1',
  categoryPath: ['fashion'],
  categoryName: 'Fashion',
  attributes: {},
  priceRangeMinor: { min: 2500, max: 2500 },
  primaryImageUrl: null,
  sellerCount: 1,
  buyBoxWinnerOfferId: null,
  buyBoxPriceMinor: 2500,
  buyBoxCurrency: 'USD',
  buyBoxWinningSellerName: 'Apex Sellers',
  buyBoxVolumeMaxBps: null,
  sellerSlugs: ['apex-sellers'],
  inStockSellerSlugs: ['apex-sellers'],
  sellerOffers: [],
  ratingAvg: 4.5,
  ratingCount: 10,
  inStock: true,
  isActive: true,
  createdAt: 1000,
  updatedAt: 1000,
};

const defaultParams: ListingParams = {
  brands: [],
  inStockOnly: false,
  sortBy: 'relevance',
  page: 1,
};

function render(props: Partial<React.ComponentProps<typeof ListingGridStream>> = {}): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <ListingGridStream
        initialHits={[sampleProduct]}
        initialPage={1}
        totalPages={5}
        totalHits={100}
        locale="en"
        basePath="/en/search"
        params={defaultParams}
        {...props}
      >
        <nav aria-label="Pagination">Server Numbered Pagination</nav>
      </ListingGridStream>
    </NextIntlClientProvider>,
  );
}

describe('ListingGridStream', () => {
  it('renders initial hits and server pagination fallback in static SSR markup', () => {
    const html = render();
    expect(html).toContain('Test Product 1');
    expect(html).toContain('Server Numbered Pagination');
    expect(html).toContain('href="/en/p/test-product-1"');
  });

  it('renders on shop scope with that shop’s price on the card', () => {
    const shopProduct: SearchDocument = {
      ...sampleProduct,
      sellerOffers: [
        {
          sellerSlug: 'my-shop',
          priceMinor: 3999,
          listPriceMinor: null,
          currency: 'USD',
          inStock: true,
          volumeMaxBps: null,
        },
      ],
    };

    const html = render({
      initialHits: [shopProduct],
      shopSlug: 'my-shop',
    });

    expect(html).toContain('Test Product 1');
    expect(html).toContain('$39.99');
  });

  it('renders "Back to page 1" banner and retains numbered pagination when initialPage > 1', () => {
    const html = render({
      initialPage: 2,
      params: { ...defaultParams, page: 2 },
    });

    expect(html).toContain('Back to page 1');
    expect(html).toContain('href="/en/search"');
    expect(html).toContain('Server Numbered Pagination');
  });

  it('omits "Back to page 1" banner on page 1', () => {
    const html = render({
      initialPage: 1,
      params: { ...defaultParams, page: 1 },
    });

    expect(html).not.toContain('Back to page 1');
    expect(html).toContain('Server Numbered Pagination');
  });
});

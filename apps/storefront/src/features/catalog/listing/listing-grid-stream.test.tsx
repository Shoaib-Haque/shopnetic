import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render as rtlRender, screen, waitFor } from '@testing-library/react';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { SearchDocument } from '@shopnetic/contracts';
import messages from '../../../../messages/en/catalog.json';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/features/auth/session-store', () => ({
  useSession: () => ({ status: 'anon' }),
}));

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
  secondaryImageUrl: null,
  swatchHexes: [],
  variantCount: 1,
  categoryColorToken: null,
  sellerCount: 1,
  buyBoxWinnerOfferId: null,
  buyBoxPriceMinor: 2500,
  buyBoxCampaignName: null,
  buyBoxCampaignSlug: null,
  buyBoxCampaignType: null,
  buyBoxCampaignEndsAt: null,
  buyBoxCampaignSoldOut: false,
  buyBoxListPriceMinor: null,
  buyBoxCurrency: 'USD',
  buyBoxWinningSellerName: 'Apex Sellers',
  buyBoxSellerRatingAvg: null,
  buyBoxVolumeMaxBps: null,
  sellerSlugs: ['apex-sellers'],
  inStockSellerSlugs: ['apex-sellers'],
  sellerOffers: [],
  ratingAvg: 4.5,
  ratingCount: 10,
  weightedRating: 4.25,
  inStock: true,
  isActive: true,
  productKind: 'physical',
  isDigital: false,
  createdAt: 1000,
  updatedAt: 1000,
};

const defaultParams: ListingParams = {
  brands: [],
  inStockOnly: false,
  digitalOnly: false,
  onSaleOnly: false,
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
          campaignName: null,
          campaignSlug: null,
          campaignType: null,
          campaignEndsAt: null,
          campaignSoldOut: false,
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

describe('ListingGridStream (in the browser)', () => {
  type Callback = (entries: Array<{ isIntersecting: boolean }>) => void;
  let observed: Callback[] = [];

  afterEach(() => {
    cleanup();
    observed = [];
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  function mount(
    initialPage: number,
    props: Partial<React.ComponentProps<typeof ListingGridStream>> = {},
  ) {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: Callback) {
          observed.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(
        async () =>
          new Response(
            JSON.stringify({
              data: { hits: [{ ...sampleProduct, id: 'v2', slug: 'test-product-2' }] },
            }),
          ),
      ),
    );
    return rtlRender(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <ListingGridStream
          initialHits={[sampleProduct]}
          initialPage={initialPage}
          totalPages={5}
          totalHits={100}
          locale="en"
          basePath="/en/search"
          params={{ ...defaultParams, page: initialPage }}
          {...props}
        >
          <nav aria-label="Pagination">Server Numbered Pagination</nav>
        </ListingGridStream>
      </NextIntlClientProvider>,
    );
  }

  const numbered = () => screen.queryAllByText('Server Numbered Pagination');
  // The <noscript> copy is not shown in a browser; only the visible copy counts.
  const visibleNumbered = () => numbered().filter((el) => !el.closest('noscript'));

  it('hides the numbered pagination on page 1 once the page runs in the browser', () => {
    mount(1);
    expect(visibleNumbered()).toHaveLength(0);
  });

  it('keeps it on a deep link (page 2), then hides it once the next page streams in', async () => {
    mount(2);
    expect(visibleNumbered()).toHaveLength(1);

    const fire = observed.at(-1);
    expect(fire).toBeDefined();
    await act(async () => {
      fire?.([{ isIntersecting: true }]);
    });

    await waitFor(() => {
      expect(
        screen.getAllByRole('link').some((a) => a.getAttribute('href') === '/en/p/test-product-2'),
      ).toBe(true);
    });
    expect(visibleNumbered()).toHaveLength(0);
  });

  it('asks for the same category and rating when it loads more', async () => {
    mount(1, { categorySlug: 'audio', params: { ...defaultParams, minRating: 4 } });
    await act(async () => {
      screen.getByRole('button', { name: 'Load more products' }).click();
    });
    const url = String(vi.mocked(fetch).mock.calls[0]?.[0] ?? '');
    expect(url).toContain('categoryPath=audio');
    expect(url).toContain('minRating=4');
    expect(url).toContain('page=2');
  });

  it('keeps the products and offers a retry when loading more fails (plan/54 E9)', async () => {
    mount(1, { aisles: { token: 'tech' } });
    vi.mocked(fetch).mockResolvedValueOnce(new Response('', { status: 500 }));
    await act(async () => {
      screen.getByRole('button', { name: 'Load more products' }).click();
    });
    expect(screen.getByRole('alert').textContent).toContain("Couldn't load more products.");
    expect(screen.getByText('Test Product 1')).toBeTruthy();
    await act(async () => {
      screen.getByRole('button', { name: 'Try again' }).click();
    });
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(2));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

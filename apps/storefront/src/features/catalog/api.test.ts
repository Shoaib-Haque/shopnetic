import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const {
  fetchMerchandisingRails,
  fetchProductBySlug,
  fetchSellerBySlug,
  fetchBrandDirectory,
  fetchBrandBySlug,
  searchProducts,
} = await import('./api');

const okRails = { newArrivals: [], deals: [], trending: [] };

function mockFetch(impl: () => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(impl));
}

describe('fetchMerchandisingRails', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the rails on success — an empty catalog is still a success', async () => {
    mockFetch(async () => new Response(JSON.stringify({ data: okRails }), { status: 200 }));
    await expect(fetchMerchandisingRails()).resolves.toEqual(okRails);
  });

  it('returns null on a server error so the page can tell failure from "no products"', async () => {
    mockFetch(
      async () =>
        new Response(JSON.stringify({ error: { code: 'INTERNAL', status: 500 } }), {
          status: 500,
        }),
    );
    await expect(fetchMerchandisingRails()).resolves.toBeNull();
  });

  it('returns null when the network call itself fails (API down / offline)', async () => {
    mockFetch(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(fetchMerchandisingRails()).resolves.toBeNull();
  });

  it('returns null on a malformed / empty body', async () => {
    mockFetch(async () => new Response('{}', { status: 200 }));
    await expect(fetchMerchandisingRails()).resolves.toBeNull();
  });
});

describe('fetchProductBySlug', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const product = {
    id: '00000000-0000-4000-8000-000000000001',
    slug: 'tee',
    titleI18n: { en: 'Tee' },
    categoryId: '00000000-0000-4000-8000-000000000002',
    categoryName: { en: 'T-shirts' },
    categorySlug: 't-shirts',
  };

  it('parses a product at the boundary (contract defaults applied)', async () => {
    mockFetch(async () => new Response(JSON.stringify({ data: product }), { status: 200 }));
    const out = await fetchProductBySlug('tee');
    expect(out?.slug).toBe('tee');
    expect(out?.options).toEqual([]);
    expect(out?.variants).toEqual([]);
  });

  it('returns null only for a real 404 (→ notFound)', async () => {
    mockFetch(async () => new Response('{}', { status: 404 }));
    await expect(fetchProductBySlug('gone')).resolves.toBeNull();
  });

  it('throws on a 5xx, a network failure or a malformed body — an outage is not a 404', async () => {
    mockFetch(async () => new Response('{}', { status: 503 }));
    await expect(fetchProductBySlug('tee')).rejects.toThrow('503');
    mockFetch(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(fetchProductBySlug('tee')).rejects.toThrow('fetch failed');
    mockFetch(async () => new Response(JSON.stringify({ data: { slug: 1 } }), { status: 200 }));
    await expect(fetchProductBySlug('tee')).rejects.toThrow('unexpected response shape');
  });

  it('re-reads uncached once when the cached response has an old shape', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { slug: 1 } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: product }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchProductBySlug('tee')).resolves.toMatchObject({ slug: 'tee' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[1]).toEqual({ cache: 'no-store' });
  });

  const answer = (title: string, ageSeconds: number): Response =>
    new Response(JSON.stringify({ data: { ...product, titleI18n: { en: title } } }), {
      status: 200,
      headers: { date: new Date(Date.now() - ageSeconds * 1000).toUTCString() },
    });

  it('re-reads a cached copy older than a minute, so no visitor sees an old price', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer('Old', 600))
      .mockResolvedValueOnce(answer('New', 0));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchProductBySlug('tee')).resolves.toMatchObject({ titleI18n: { en: 'New' } });
    expect(fetchMock.mock.calls[1]?.[1]).toEqual({ cache: 'no-store' });
  });

  it('keeps a cached copy younger than a minute', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(answer('Cached', 30));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchProductBySlug('tee')).resolves.toMatchObject({ titleI18n: { en: 'Cached' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows the old copy when the API is down, and 404 when the product is gone', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer('Old', 600))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(answer('Old', 600))
      .mockResolvedValueOnce(new Response('{}', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchProductBySlug('tee')).resolves.toMatchObject({ titleI18n: { en: 'Old' } });
    await expect(fetchProductBySlug('tee')).resolves.toBeNull();
  });
});

describe('fetchSellerBySlug', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const shop = {
    id: '00000000-0000-4000-8000-000000000001',
    slug: 'apex',
    storeName: 'Apex',
    createdAt: '2026-01-01T00:00:00.000Z',
    productCount: 0,
    page: 2,
    totalPages: 0,
  };

  it('requests the page/sort and parses the profile', async () => {
    const fetchMock = vi.fn(
      async (_url: string) => new Response(JSON.stringify({ data: shop }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const out = await fetchSellerBySlug('apex', { page: 2, sort: 'price_asc' });
    expect(out?.storeName).toBe('Apex');
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/sellers/apex?page=2&sort=price_asc');
  });

  it('null for a real 404 (unknown or unapproved shop); throws on outage', async () => {
    mockFetch(async () => new Response('{}', { status: 404 }));
    await expect(fetchSellerBySlug('gone')).resolves.toBeNull();
    mockFetch(async () => new Response('{}', { status: 500 }));
    await expect(fetchSellerBySlug('apex')).rejects.toThrow('500');
  });
});

describe('fetchBrandDirectory', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const brands = [
    {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Apple',
      slug: 'apple',
      displayNameI18n: { en: 'Apple' },
      logoUrl: 'https://cdn.example.com/apple.png',
      productCount: 15,
    },
  ];

  it('returns active brands on 200', async () => {
    mockFetch(async () => new Response(JSON.stringify({ data: { brands } }), { status: 200 }));
    const out = await fetchBrandDirectory();
    expect(out).toHaveLength(1);
    expect(out[0]?.slug).toBe('apple');
    expect(out[0]?.productCount).toBe(15);
  });

  it('throws on 500 or fetch error so Next.js renders error boundary (B5)', async () => {
    mockFetch(async () => new Response('{}', { status: 500 }));
    await expect(fetchBrandDirectory()).rejects.toThrow();
    mockFetch(async () => {
      throw new TypeError('offline');
    });
    await expect(fetchBrandDirectory()).rejects.toThrow();
  });
});

describe('fetchBrandBySlug', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const canonicalBrand = {
    kind: 'canonical',
    brand: {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Bose',
      slug: 'bose',
      displayNameI18n: null,
      logoUrl: null,
      productCount: 8,
    },
  };

  const redirectBrand = {
    kind: 'redirect',
    canonicalSlug: 'bose',
  };

  it('parses a canonical brand response', async () => {
    mockFetch(async () => new Response(JSON.stringify({ data: canonicalBrand }), { status: 200 }));
    const out = await fetchBrandBySlug('bose');
    expect(out?.kind).toBe('canonical');
    if (out?.kind === 'canonical') {
      expect(out.brand.name).toBe('Bose');
      expect(out.brand.productCount).toBe(8);
    }
  });

  it('parses a redirect brand response', async () => {
    mockFetch(async () => new Response(JSON.stringify({ data: redirectBrand }), { status: 200 }));
    const out = await fetchBrandBySlug('bose-old');
    expect(out?.kind).toBe('redirect');
    if (out?.kind === 'redirect') {
      expect(out.canonicalSlug).toBe('bose');
    }
  });

  it('returns null on 404 (brand not found or inactive)', async () => {
    mockFetch(async () => new Response('{}', { status: 404 }));
    await expect(fetchBrandBySlug('unknown')).resolves.toBeNull();
  });

  it('throws on server outage or network failure', async () => {
    mockFetch(async () => new Response('{}', { status: 503 }));
    await expect(fetchBrandBySlug('bose')).rejects.toThrow('503');
  });
});

describe('searchProducts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends every list filter to the API, the rating included (plan/54 SR-T21)', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('{"data":null}'));
    vi.stubGlobal('fetch', fetchMock);
    await searchProducts({
      q: 'lamp',
      brandSlugs: ['nike', 'bose'],
      minPrice: 1000,
      maxPrice: 5000,
      minRating: 4,
      inStockOnly: true,
      digitalOnly: true,
      onSaleOnly: true,
      sortBy: 'rating_desc',
      page: 2,
      limit: 24,
    });
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.search).toBe(
      '?q=lamp&brandSlugs=nike&brandSlugs=bose&minPrice=1000&maxPrice=5000&minRating=4' +
        '&inStockOnly=true&digitalOnly=true&onSaleOnly=true&sortBy=rating_desc&page=2&limit=24',
    );
  });
});

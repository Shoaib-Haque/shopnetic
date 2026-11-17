import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { fetchMerchandisingRails, fetchProductBySlug, fetchSellerBySlug } = await import('./api');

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

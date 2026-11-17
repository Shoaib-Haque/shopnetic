import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { fetchMerchandisingRails } = await import('./api');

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

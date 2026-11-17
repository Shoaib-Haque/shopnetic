import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));

import { GET } from './route';

describe('GET /api/search (BFF proxy)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('validates and proxies valid query parameters to NestJS catalog search', async () => {
    const mockUpstreamResponse = new Response(
      JSON.stringify({
        data: {
          hits: [{ id: 'v1', slug: 'cool-tee', title: 'Cool Tee' }],
          totalHits: 1,
          page: 1,
          totalPages: 1,
          limit: 24,
          facets: { categories: [], brands: [], attributes: {}, priceStats: { min: 0, max: 0 } },
          zeroResults: false,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );

    globalThis.fetch = vi.fn().mockResolvedValue(mockUpstreamResponse);

    const req = new NextRequest(
      'http://localhost:3000/api/search?q=tee&categoryPath=t-shirts&brand=nike&page=2&limit=24',
      {
        headers: {
          'x-debug-delay': '150',
          'x-correlation-id': 'corr-123',
        },
      },
    );

    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.hits[0].slug).toBe('cool-tee');

    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/catalog/v1/search?'),
      expect.objectContaining({
        headers: expect.objectContaining({
          'x-debug-delay': '150',
          'x-correlation-id': 'corr-123',
        }),
      }),
    );

    const calledUrl = String(vi.mocked(globalThis.fetch).mock.calls[0]?.[0] ?? '');
    expect(calledUrl).toContain('q=tee');
    expect(calledUrl).toContain('categoryPath=t-shirts');
    expect(calledUrl).toContain('brandSlugs=nike');
    expect(calledUrl).toContain('page=2');
  });

  it('returns 400 when query parameter validation fails', async () => {
    const req = new NextRequest('http://localhost:3000/api/search?page=-5');
    const res = await GET(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe('INVALID_QUERY');
  });

  it('returns 503 error envelope when upstream catalog search is unreachable', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Connection refused'));

    const req = new NextRequest('http://localhost:3000/api/search?q=jeans');
    const res = await GET(req);

    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.error.code).toBe('SEARCH_UNAVAILABLE');
  });
});

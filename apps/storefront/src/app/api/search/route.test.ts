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
      'http://localhost:3000/api/search?q=tee&categoryPath=t-shirts&brand=nike&minRating=4&page=2&limit=24',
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
    expect(calledUrl).toContain('minRating=4');
    expect(calledUrl).toContain('page=2');
  });

  it('returns 400 RFC-9457 envelope without leaking raw issues when validation fails', async () => {
    const req = new NextRequest('http://localhost:3000/api/search?page=-5', {
      headers: { 'x-correlation-id': 'req-invalid-1' },
    });
    const res = await GET(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toEqual({
      type: 'https://errors.shopnetic.com/invalid_query',
      title: 'Invalid search query parameters',
      status: 400,
      code: 'INVALID_QUERY',
      requestId: 'req-invalid-1',
    });
    expect(json.error.issues).toBeUndefined();
    expect(res.headers.get('x-request-id')).toBe('req-invalid-1');
  });

  it('returns 504 UPSTREAM_TIMEOUT error envelope when upstream fetch times out', async () => {
    const timeoutErr = new Error('The operation was aborted');
    timeoutErr.name = 'TimeoutError';
    globalThis.fetch = vi.fn().mockRejectedValue(timeoutErr);

    const req = new NextRequest('http://localhost:3000/api/search?q=jacket', {
      headers: { 'x-request-id': 'req-timeout-1' },
    });
    const res = await GET(req);

    expect(res.status).toBe(504);
    const json = await res.json();
    expect(json.error).toEqual({
      type: 'https://errors.shopnetic.com/upstream_timeout',
      title: 'Upstream search service timed out',
      status: 504,
      code: 'UPSTREAM_TIMEOUT',
      requestId: 'req-timeout-1',
    });
    expect(res.headers.get('x-request-id')).toBe('req-timeout-1');
  });

  it('returns 503 error envelope when upstream catalog search is unreachable', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Connection refused'));

    const req = new NextRequest('http://localhost:3000/api/search?q=jeans', {
      headers: { 'x-request-id': 'req-unreachable-1' },
    });
    const res = await GET(req);

    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.error).toEqual({
      type: 'https://errors.shopnetic.com/search_unavailable',
      title: 'Catalog search is temporarily unavailable',
      status: 503,
      code: 'SEARCH_UNAVAILABLE',
      requestId: 'req-unreachable-1',
    });
    expect(res.headers.get('x-request-id')).toBe('req-unreachable-1');
  });

  it('sets x-request-id header from body.error.requestId when forwarding upstream error envelope', async () => {
    const upstreamErrorBody = {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid parameter',
        status: 400,
        requestId: 'req_upstream_nested_999',
      },
    };
    const mockUpstreamResponse = new Response(JSON.stringify(upstreamErrorBody), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });

    globalThis.fetch = vi.fn().mockResolvedValue(mockUpstreamResponse);

    const req = new NextRequest('http://localhost:3000/api/search?q=shoes', {
      headers: { 'x-request-id': 'req_client_initial_111' },
    });
    const res = await GET(req);

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.requestId).toBe('req_upstream_nested_999');
    expect(res.headers.get('x-request-id')).toBe('req_upstream_nested_999');
  });
});

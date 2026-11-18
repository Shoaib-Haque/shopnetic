import { describe, expect, it, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));

import { GET } from './route';

const upstreamOk = () =>
  new Response(
    JSON.stringify({
      data: { query: 'tee', suggestions: [], categories: [], products: [] },
      meta: { requestId: 'req_up' },
    }),
    {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'public, s-maxage=60, stale-while-revalidate=300',
      },
    },
  );

describe('GET /api/search/suggest (BFF)', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('proxies q / categoryPath / locale and relays the public Cache-Control', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(upstreamOk());
    const res = await GET(
      new NextRequest('http://localhost:3000/api/search/suggest?q=tee&categoryPath=fashion'),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('s-maxage=60');
    const url = vi.mocked(globalThis.fetch).mock.calls[0]?.[0];
    expect(String(url)).toContain(
      '/catalog/v1/search/suggest?q=tee&locale=en&categoryPath=fashion',
    );
  });

  it.each([
    ['too short', 'q=a'],
    ['missing', ''],
    ['too long', `q=${'x'.repeat(65)}`],
    ['bad scope', 'q=tee&categoryPath=../etc'],
  ])('rejects %s with 400 INVALID_QUERY and never calls upstream', async (_label, qs) => {
    globalThis.fetch = vi.fn();
    const res = await GET(new NextRequest(`http://localhost:3000/api/search/suggest?${qs}`));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatchObject({ code: 'INVALID_QUERY', status: 400 });
    expect(body.error).not.toHaveProperty('issues');
    expect(res.headers.get('x-request-id')).toBe(body.error.requestId);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('maps a timeout to 504 UPSTREAM_TIMEOUT', async () => {
    const err = new Error('timed out');
    err.name = 'TimeoutError';
    globalThis.fetch = vi.fn().mockRejectedValue(err);
    const res = await GET(new NextRequest('http://localhost:3000/api/search/suggest?q=tee'));
    expect(res.status).toBe(504);
    expect((await res.json()).error.code).toBe('UPSTREAM_TIMEOUT');
  });

  it('never caches an upstream error', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'SEARCH_UNAVAILABLE', requestId: 'req_x' } }), {
        status: 503,
        headers: { 'cache-control': 'public, s-maxage=60' },
      }),
    );
    const res = await GET(new NextRequest('http://localhost:3000/api/search/suggest?q=tee'));
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control') ?? '').not.toContain('s-maxage');
    expect(res.headers.get('x-request-id')).toBe('req_x');
  });
});

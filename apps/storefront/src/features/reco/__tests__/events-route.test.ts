import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value ? { value } : undefined;
    },
  })),
}));

const mockFetch = vi.fn<typeof fetch>();
global.fetch = mockFetch;

import { POST } from '@/app/api/events/route';
import { POST as clearPOST } from '@/app/api/reco/history/clear/route';
import { POST as logoutPOST } from '@/app/api/auth/logout/route';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { VISITOR_COOKIE } from '../visitor-cookie';

const P = '0191c2b4-5a6e-7c3d-8e9f-0a1b2c3d4e5f';
const TOKEN = 'A'.repeat(43);
const req = (body: string, headers: Record<string, string> = {}) =>
  new Request('http://localhost:3000/api/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 Chrome', ...headers },
    body,
  });
const batch = JSON.stringify({ events: [{ type: 'pdp_view', productId: P }] });
const answer = (rotate: boolean) =>
  new Response(JSON.stringify({ data: { views: 1, searches: 0, railEvents: 0, rotate } }), {
    status: 202,
  });

/** plan/52 RC-T12: the events BFF route. */
describe('POST /api/events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    jar.clear();
  });

  it('makes the sn_vid cookie on first use and forwards it as a header', async () => {
    mockFetch.mockResolvedValueOnce(answer(false));
    const res = await POST(req(batch));
    expect(res.status).toBe(202);
    const cookie = res.cookies.get(VISITOR_COOKIE);
    expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.path).toBe('/');
    const headers = new Headers(mockFetch.mock.calls[0]?.[1]?.headers);
    expect(headers.get('x-visitor-token')).toBe(cookie?.value);
    expect(headers.get('authorization')).toBeNull();
    expect(headers.get('user-agent')).toBe('Mozilla/5.0 Chrome');
  });

  it('keeps an existing cookie and passes the access token when signed in', async () => {
    jar.set(VISITOR_COOKIE, TOKEN);
    jar.set(ACCESS_COOKIE, 'jwt-1');
    mockFetch.mockResolvedValueOnce(answer(false));
    const res = await POST(req(batch));
    expect(res.cookies.get(VISITOR_COOKIE)).toBeUndefined();
    const headers = new Headers(mockFetch.mock.calls[0]?.[1]?.headers);
    expect(headers.get('x-visitor-token')).toBe(TOKEN);
    expect(headers.get('authorization')).toBe('Bearer jwt-1');
  });

  it('replaces the cookie when the API says it belongs to another account', async () => {
    jar.set(VISITOR_COOKIE, TOKEN);
    mockFetch.mockResolvedValueOnce(answer(true));
    const res = await POST(req(batch));
    const next = res.cookies.get(VISITOR_COOKIE)?.value;
    expect(next).toBeDefined();
    expect(next).not.toBe(TOKEN);
  });

  it('answers 202 without calling the API for junk, too big or invalid batches', async () => {
    expect((await POST(req('not json'))).status).toBe(202);
    expect((await POST(req(JSON.stringify({ events: [] })))).status).toBe(202);
    expect((await POST(req('x'.repeat(17 * 1024)))).status).toBe(202);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('answers 202 when the API is down', async () => {
    mockFetch.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    expect((await POST(req(batch))).status).toBe(202);
  });
});

describe('sign-out and clear history drop the visitor cookie', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    jar.clear();
  });

  it('logout clears sn_vid', async () => {
    jar.set(VISITOR_COOKIE, TOKEN);
    const { NextRequest } = await import('next/server');
    const res = await logoutPOST(
      new NextRequest('http://localhost:3000/api/auth/logout', { method: 'POST', body: '{}' }),
    );
    expect(res.cookies.get(VISITOR_COOKIE)?.value).toBe('');
  });

  it('a successful clear drops sn_vid; a failed one keeps it', async () => {
    jar.set(ACCESS_COOKIE, 'jwt-1');
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { views: 2, searches: 1 } }), { status: 200 }),
    );
    const ok = await clearPOST(new Request('http://localhost:3000/api/reco/history/clear'));
    expect(ok.status).toBe(200);
    expect(ok.cookies.get(VISITOR_COOKIE)?.value).toBe('');

    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'INTERNAL' } }), { status: 500 }),
    );
    const failed = await clearPOST(new Request('http://localhost:3000/api/reco/history/clear'));
    expect(failed.status).toBe(500);
    expect(failed.cookies.get(VISITOR_COOKIE)).toBeUndefined();
  });
});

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

const { refreshMock } = vi.hoisted(() => ({ refreshMock: vi.fn() }));
vi.mock('@/features/auth/api-bridge', () => ({ refreshBuyerTokens: refreshMock }));

const mockFetch = vi.fn<typeof fetch>();
global.fetch = mockFetch;

import { GET as railsGET } from '@/app/api/reco/rails/route';
import { GET as compareGET } from '@/app/api/reco/compare/route';
import { ACCESS_COOKIE, SESSION_COOKIE } from '@/features/auth/session-cookie';
import { fetchRecoRails } from '../server/fetch-rails';
import { railsSearchParams } from '../rails-query';
import { VISITOR_COOKIE } from '../visitor-cookie';
import { card, rail } from './fixtures';

const P = '0191c2b4-5a6e-7c3d-8e9f-0a1b2c3d4e5f';
const V = '0191c2b4-5a6e-7c3d-8e9f-0a1b2c3d4e60';
const TOKEN = 'A'.repeat(43);
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const railsBody = { data: { rails: [rail('also_bought', [card(1), card(2), card(3), card(4)])] } };
const calledUrl = () => new URL(String(mockFetch.mock.calls[0]?.[0]));
const calledHeaders = () => new Headers(mockFetch.mock.calls[0]?.[1]?.headers);

beforeEach(() => {
  vi.clearAllMocks();
  jar.clear();
});

describe('railsSearchParams', () => {
  it('repeats array keys and leaves out unset ones', () => {
    const params = railsSearchParams({
      surface: 'pdp',
      productId: P,
      rails: ['recently_viewed'],
      exclude: [P, V],
    });
    expect(params.toString()).toBe(
      `surface=pdp&productId=${P}&rails=recently_viewed&exclude=${P}&exclude=${V}`,
    );
  });
});

/** plan/52 RC-T31: a server page's rails never fail the page. */
describe('fetchRecoRails (server)', () => {
  it('returns the rails and sends no cookie or token by default', async () => {
    mockFetch.mockResolvedValueOnce(ok(railsBody));
    const rails = await fetchRecoRails({ surface: 'category', categoryId: P });
    expect(rails.map((r) => r.rail)).toEqual(['also_bought']);
    expect(calledUrl().pathname).toBe('/reco/v1/rails');
    expect(calledHeaders().get('x-visitor-token')).toBeNull();
    expect(calledHeaders().get('authorization')).toBeNull();
    expect(mockFetch.mock.calls[0]?.[1]?.cache).toBe('no-store');
  });

  it('is empty on a 500, an unreadable answer or a network failure', async () => {
    mockFetch.mockResolvedValueOnce(new Response('{}', { status: 500 }));
    expect(await fetchRecoRails({ surface: 'empty' })).toEqual([]);
    mockFetch.mockResolvedValueOnce(new Response('not json', { status: 200 }));
    expect(await fetchRecoRails({ surface: 'empty' })).toEqual([]);
    mockFetch.mockResolvedValueOnce(ok({ data: { rails: [{ rail: 'nope' }] } }));
    expect(await fetchRecoRails({ surface: 'empty' })).toEqual([]);
    mockFetch.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await fetchRecoRails({ surface: 'empty' })).toEqual([]);
  });
});

describe('GET /api/reco/rails (BFF)', () => {
  it('forwards the visitor cookie and the access token, and the query', async () => {
    jar.set(VISITOR_COOKIE, TOKEN);
    jar.set(ACCESS_COOKIE, 'access-jwt');
    mockFetch.mockResolvedValueOnce(ok(railsBody));
    const res = await railsGET(
      new Request(
        `http://localhost:3000/api/reco/rails?surface=cart&variantIds=${P}&variantIds=${V}`,
      ),
    );
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = (await res.json()) as typeof railsBody;
    expect(body.data.rails).toHaveLength(1);
    expect(calledUrl().searchParams.getAll('variantIds')).toEqual([P, V]);
    expect(calledHeaders().get('x-visitor-token')).toBe(TOKEN);
    expect(calledHeaders().get('authorization')).toBe('Bearer access-jwt');
  });

  it('a bad query or a failing API gives no rails, never an error', async () => {
    const bad = await railsGET(new Request('http://localhost:3000/api/reco/rails?surface=pdp'));
    expect(bad.status).toBe(200);
    expect(await bad.json()).toEqual({ data: { rails: [] } });
    expect(mockFetch).not.toHaveBeenCalled();

    mockFetch.mockResolvedValueOnce(new Response('{}', { status: 503 }));
    const down = await railsGET(new Request('http://localhost:3000/api/reco/rails?surface=empty'));
    expect(await down.json()).toEqual({ data: { rails: [] } });
  });

  it('RC-T75: a run-out access cookie is refreshed once and the new cookies are set', async () => {
    jar.set(SESSION_COOKIE, 'refresh-token');
    refreshMock.mockResolvedValueOnce({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresIn: 900,
    });
    mockFetch.mockResolvedValueOnce(ok(railsBody));
    const res = await railsGET(new Request('http://localhost:3000/api/reco/rails?surface=empty'));
    expect(refreshMock).toHaveBeenCalledWith('refresh-token');
    expect(calledHeaders().get('authorization')).toBe('Bearer new-access');
    expect(res.cookies.get(ACCESS_COOKIE)?.value).toBe('new-access');
    expect(res.cookies.get(SESSION_COOKIE)?.value).toBe('new-refresh');
  });

  it('a failed refresh counts as a guest; a live access cookie is not refreshed', async () => {
    jar.set(SESSION_COOKIE, 'refresh-token');
    refreshMock.mockResolvedValueOnce(null);
    mockFetch.mockResolvedValueOnce(ok(railsBody));
    const res = await railsGET(new Request('http://localhost:3000/api/reco/rails?surface=empty'));
    expect(calledHeaders().get('authorization')).toBeNull();
    expect(res.cookies.get(ACCESS_COOKIE)).toBeUndefined();

    vi.clearAllMocks();
    jar.set(ACCESS_COOKIE, 'live');
    mockFetch.mockResolvedValueOnce(ok(railsBody));
    await railsGET(new Request('http://localhost:3000/api/reco/rails?surface=empty'));
    expect(refreshMock).not.toHaveBeenCalled();
    expect(calledHeaders().get('authorization')).toBe('Bearer live');
  });

  it('a cookie that is not ours is not forwarded', async () => {
    jar.set(VISITOR_COOKIE, 'bad value!');
    mockFetch.mockResolvedValueOnce(ok(railsBody));
    await railsGET(new Request('http://localhost:3000/api/reco/rails?surface=empty'));
    expect(calledHeaders().get('x-visitor-token')).toBeNull();
  });
});

describe('GET /api/reco/compare (BFF)', () => {
  it('passes the access token (delivery to the buyer) and returns the table', async () => {
    jar.set(ACCESS_COOKIE, 'access-jwt');
    const table = {
      products: [{ product: card(1), delivery: null, values: {} }],
      attributes: [],
    };
    mockFetch.mockResolvedValueOnce(ok({ data: table }));
    const res = await compareGET(
      new Request(`http://localhost:3000/api/reco/compare?productId=${P}`),
    );
    const body = (await res.json()) as { data: typeof table };
    expect(body.data.products).toHaveLength(1);
    expect(calledUrl().searchParams.get('productId')).toBe(P);
    expect(calledHeaders().get('authorization')).toBe('Bearer access-jwt');
  });

  it('a bad id or a failure is an empty table', async () => {
    const bad = await compareGET(new Request('http://localhost:3000/api/reco/compare?productId=x'));
    expect(await bad.json()).toEqual({ data: { products: [], attributes: [] } });
    mockFetch.mockRejectedValueOnce(new TypeError('fetch failed'));
    const down = await compareGET(
      new Request(`http://localhost:3000/api/reco/compare?productId=${P}`),
    );
    expect(await down.json()).toEqual({ data: { products: [], attributes: [] } });
  });
});

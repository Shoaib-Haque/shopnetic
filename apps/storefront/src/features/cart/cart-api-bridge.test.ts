import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));

// Mock next/headers cookies()
const mockCookiesStore = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: vi.fn().mockImplementation(async () => ({
    get: (name: string) => {
      const val = mockCookiesStore.get(name);
      return val ? { value: val } : undefined;
    },
  })),
}));

// Mock fetch
const mockFetch = vi.fn();
global.fetch = mockFetch;

// Mock refreshBuyerTokens
const mockRefreshBuyerTokens = vi.fn();
vi.mock('@/features/auth/api-bridge', () => ({
  refreshBuyerTokens: (...args: unknown[]) => mockRefreshBuyerTokens(...args),
}));

import { proxyCartRequest } from './cart-api-bridge';
import { ACCESS_COOKIE, ANON_COOKIE, SESSION_COOKIE } from '@/features/auth/session-cookie';

describe('Storefront proxyCartRequest', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCookiesStore.clear();
  });

  describe('Fast-path for guest with no cookies', () => {
    it('returns empty cart envelope without calling upstream or setting cookies on GET ""', async () => {
      const req = new NextRequest('http://localhost:3000/api/cart');
      const res = await proxyCartRequest('', req, { method: 'GET' });

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.itemCount).toBe(0);
      expect(json.data.groups).toEqual([]);
      expect(mockFetch).not.toHaveBeenCalled();
      expect(res.cookies.get(ANON_COOKIE)).toBeUndefined();
    });

    it('returns empty summary envelope without calling upstream or setting cookies on GET /summary', async () => {
      const req = new NextRequest('http://localhost:3000/api/cart/summary');
      const res = await proxyCartRequest('/summary', req, { method: 'GET' });

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.itemCount).toBe(0);
      expect(mockFetch).not.toHaveBeenCalled();
      expect(res.cookies.get(ANON_COOKIE)).toBeUndefined();
    });

    it('returns empty saved items envelope without calling upstream on GET /saved-items', async () => {
      const req = new NextRequest('http://localhost:3000/api/cart/saved-items');
      const res = await proxyCartRequest('/saved-items', req, { method: 'GET' });

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data).toEqual([]);
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe('First Add to Cart by Guest', () => {
    it('generates 32-byte hex sn_anon, passes x-anon-token, and sets sn_anon cookie on 2xx', async () => {
      mockFetch.mockResolvedValueOnce({
        status: 201,
        text: async () => JSON.stringify({ data: { id: 'cart-1', itemCount: 1 } }),
      });

      const req = new NextRequest('http://localhost:3000/api/cart/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ offerId: '01a1ede8-be36-77d3-864f-750c13f4c432', qty: 1 }),
      });

      const res = await proxyCartRequest('/items', req, {
        method: 'POST',
        body: { offerId: '01a1ede8-be36-77d3-864f-750c13f4c432', qty: 1 },
        createAnonIfMissing: true,
      });

      expect(res.status).toBe(201);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      const fetchCall = mockFetch.mock.calls[0];
      const fetchHeaders = (fetchCall?.[1] as RequestInit | undefined)?.headers as Record<
        string,
        string
      >;
      expect(fetchHeaders?.['x-anon-token']).toBeDefined();
      // 32 bytes hex = 64 characters
      expect(fetchHeaders?.['x-anon-token']?.length).toBe(64);

      const anonCookie = res.cookies.get(ANON_COOKIE);
      expect(anonCookie).toBeDefined();
      expect(anonCookie?.value).toBe(fetchHeaders?.['x-anon-token']);
    });

    it('does NOT set sn_anon cookie if add to cart upstream returns 4xx error (M1)', async () => {
      mockFetch.mockResolvedValueOnce({
        status: 422,
        text: async () => JSON.stringify({ error: { code: 'QTY_UNAVAILABLE' } }),
      });

      const req = new NextRequest('http://localhost:3000/api/cart/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ offerId: '01a1ede8-be36-77d3-864f-750c13f4c432', qty: 50 }),
      });

      const res = await proxyCartRequest('/items', req, {
        method: 'POST',
        body: { offerId: '01a1ede8-be36-77d3-864f-750c13f4c432', qty: 50 },
        createAnonIfMissing: true,
      });

      expect(res.status).toBe(422);
      expect(res.cookies.get(ANON_COOKIE)).toBeUndefined();
    });
  });

  describe('Exact Upstream URL Mapping (M1)', () => {
    it('calls exact upstream URL for every cart subpath', async () => {
      mockCookiesStore.set(ANON_COOKIE, 'dummy-anon-token');

      const testCases: Array<{
        subpath: string;
        method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
        expectedUrl: string;
      }> = [
        { subpath: '', method: 'GET', expectedUrl: 'http://localhost:4000/cart/v1' },
        {
          subpath: '/summary',
          method: 'GET',
          expectedUrl: 'http://localhost:4000/cart/v1/summary',
        },
        { subpath: '/items', method: 'POST', expectedUrl: 'http://localhost:4000/cart/v1/items' },
        {
          subpath: '/items/01a1ede8-be36-77d3-864f-750c13f4c432',
          method: 'PATCH',
          expectedUrl: 'http://localhost:4000/cart/v1/items/01a1ede8-be36-77d3-864f-750c13f4c432',
        },
        {
          subpath: '/items/01a1ede8-be36-77d3-864f-750c13f4c432',
          method: 'DELETE',
          expectedUrl: 'http://localhost:4000/cart/v1/items/01a1ede8-be36-77d3-864f-750c13f4c432',
        },
        {
          subpath: '/items/01a1ede8-be36-77d3-864f-750c13f4c432/save-for-later',
          method: 'POST',
          expectedUrl:
            'http://localhost:4000/cart/v1/items/01a1ede8-be36-77d3-864f-750c13f4c432/save-for-later',
        },
        {
          subpath: '/saved-items',
          method: 'GET',
          expectedUrl: 'http://localhost:4000/cart/v1/saved-items',
        },
        {
          subpath: '/saved-items/01a1ede8-be36-77d3-864f-750c13f4c432',
          method: 'DELETE',
          expectedUrl:
            'http://localhost:4000/cart/v1/saved-items/01a1ede8-be36-77d3-864f-750c13f4c432',
        },
        {
          subpath: '/saved-items/01a1ede8-be36-77d3-864f-750c13f4c432/move-to-cart',
          method: 'POST',
          expectedUrl:
            'http://localhost:4000/cart/v1/saved-items/01a1ede8-be36-77d3-864f-750c13f4c432/move-to-cart',
        },
        {
          subpath: '/alerts/01a1ede8-be36-77d3-864f-750c13f4c432/acknowledge',
          method: 'POST',
          expectedUrl:
            'http://localhost:4000/cart/v1/alerts/01a1ede8-be36-77d3-864f-750c13f4c432/acknowledge',
        },
        {
          subpath: '/alerts/acknowledge-all',
          method: 'POST',
          expectedUrl: 'http://localhost:4000/cart/v1/alerts/acknowledge-all',
        },
      ];

      for (const tc of testCases) {
        mockFetch.mockResolvedValueOnce({
          status: 200,
          text: async () => JSON.stringify({ data: {} }),
        });

        const req = new NextRequest(`http://localhost:3000/api/cart${tc.subpath}`);
        await proxyCartRequest(tc.subpath, req, { method: tc.method });

        expect(mockFetch).toHaveBeenLastCalledWith(
          tc.expectedUrl,
          expect.objectContaining({ method: tc.method }),
        );
      }
    });
  });

  describe('Dev debug headers (12c)', () => {
    it('forwards x-debug-delay / x-debug-fault upstream outside production', async () => {
      mockCookiesStore.set(ANON_COOKIE, 'a'.repeat(64));
      mockFetch.mockResolvedValueOnce({ status: 500, text: async () => '{"error":{}}' });

      const req = new NextRequest('http://localhost:3000/api/cart', {
        headers: { 'x-debug-delay': '800', 'x-debug-fault': '500' },
      });
      const res = await proxyCartRequest('', req, { method: 'GET' });

      expect(res.status).toBe(500);
      const headers = (mockFetch.mock.calls[0]?.[1] as RequestInit | undefined)?.headers as Record<
        string,
        string
      >;
      expect(headers['x-debug-delay']).toBe('800');
      expect(headers['x-debug-fault']).toBe('500');
    });
  });

  describe('Authenticated Buyer & Silent Refresh', () => {
    it('calls upstream with Bearer token when sn_at exists', async () => {
      mockCookiesStore.set(ACCESS_COOKIE, 'valid-buyer-access-token');

      mockFetch.mockResolvedValueOnce({
        status: 200,
        text: async () => JSON.stringify({ data: { id: 'cart-buyer', itemCount: 2 } }),
      });

      const req = new NextRequest('http://localhost:3000/api/cart');
      const res = await proxyCartRequest('', req, { method: 'GET' });

      expect(res.status).toBe(200);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const call1Headers = (mockFetch.mock.calls[0]?.[1] as RequestInit | undefined)
        ?.headers as Record<string, string>;
      expect(call1Headers?.['authorization']).toBe('Bearer valid-buyer-access-token');
    });

    it('silently refreshes tokens on 401 and retries when sn_rt exists', async () => {
      mockCookiesStore.set(ACCESS_COOKIE, 'expired-access-token');
      mockCookiesStore.set(SESSION_COOKIE, 'active-refresh-token');

      // 1st call fails with 401
      mockFetch.mockResolvedValueOnce({
        status: 401,
        text: async () => JSON.stringify({ error: { code: 'UNAUTHENTICATED' } }),
      });

      // Refresh succeeds
      mockRefreshBuyerTokens.mockResolvedValueOnce({
        accessToken: 'fresh-buyer-access-token',
        refreshToken: 'rotated-refresh-token',
        expiresIn: 900,
      });

      // 2nd call succeeds
      mockFetch.mockResolvedValueOnce({
        status: 200,
        text: async () => JSON.stringify({ data: { id: 'cart-buyer', itemCount: 3 } }),
      });

      const req = new NextRequest('http://localhost:3000/api/cart');
      const res = await proxyCartRequest('', req, { method: 'GET' });

      expect(res.status).toBe(200);
      expect(mockRefreshBuyerTokens).toHaveBeenCalledWith('active-refresh-token');
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const call2Headers = (mockFetch.mock.calls[1]?.[1] as RequestInit | undefined)
        ?.headers as Record<string, string>;
      expect(call2Headers?.['authorization']).toBe('Bearer fresh-buyer-access-token');

      // Verifies cookie rotation on response
      expect(res.cookies.get(ACCESS_COOKIE)?.value).toBe('fresh-buyer-access-token');
      expect(res.cookies.get(SESSION_COOKIE)?.value).toBe('rotated-refresh-token');
    });
  });
});

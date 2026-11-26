import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));

const mockCookiesStore = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: vi.fn().mockImplementation(async () => ({
    get: (name: string) => {
      const val = mockCookiesStore.get(name);
      return val ? { value: val } : undefined;
    },
  })),
}));

const mockFetch = vi.fn();
global.fetch = mockFetch;

const mockRefreshBuyerTokens = vi.fn();
vi.mock('@/features/auth/api-bridge', () => ({
  refreshBuyerTokens: (...args: unknown[]) => mockRefreshBuyerTokens(...args),
}));

import {
  getBuyerSocketTicket,
  proxyAddressRequest,
  proxyCheckoutRequest,
  proxyOrdersRequest,
} from './checkout-api-bridge';
import { ACCESS_COOKIE, SESSION_COOKIE } from '@/features/auth/session-cookie';

describe('Storefront Checkout & Address API Bridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCookiesStore.clear();
  });

  describe('Authentication and Token Refresh', () => {
    it('returns 401 when no auth tokens are present', async () => {
      const req = new NextRequest('http://localhost:3000/api/addresses');
      const res = await proxyAddressRequest('', req, { method: 'GET' });

      expect(res.status).toBe(401);
      const json = await res.json();
      expect(json.error.code).toBe('UNAUTHORIZED');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('uses access token cookie when present', async () => {
      mockCookiesStore.set(ACCESS_COOKIE, 'valid-access-token');
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

      const req = new NextRequest('http://localhost:3000/api/addresses');
      const res = await proxyAddressRequest('', req, { method: 'GET' });

      expect(res.status).toBe(200);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/identity/v1/me/addresses'),
        expect.objectContaining({
          headers: expect.objectContaining({
            authorization: 'Bearer valid-access-token',
          }),
        }),
      );
    });

    it('performs silent token refresh on 401 from upstream API', async () => {
      mockCookiesStore.set(ACCESS_COOKIE, 'expired-access-token');
      mockCookiesStore.set(SESSION_COOKIE, 'valid-refresh-token');

      // First call fails with 401
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Token expired' } }),
          {
            status: 401,
            headers: { 'content-type': 'application/json' },
          },
        ),
      );

      // Refresh succeeds
      mockRefreshBuyerTokens.mockResolvedValueOnce({
        accessToken: 'new-refreshed-access-token',
        refreshToken: 'new-refreshed-refresh-token',
        accessExpiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        refreshExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      });

      // Second call after refresh succeeds
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

      const req = new NextRequest('http://localhost:3000/api/addresses');
      const res = await proxyAddressRequest('', req, { method: 'GET' });

      expect(res.status).toBe(200);
      expect(mockRefreshBuyerTokens).toHaveBeenCalledWith('valid-refresh-token');
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch).toHaveBeenLastCalledWith(
        expect.stringContaining('/identity/v1/me/addresses'),
        expect.objectContaining({
          headers: expect.objectContaining({
            authorization: 'Bearer new-refreshed-access-token',
          }),
        }),
      );
      // New cookie headers set
      expect(res.cookies.get(ACCESS_COOKIE)?.value).toBe('new-refreshed-access-token');
      expect(res.cookies.get(SESSION_COOKIE)?.value).toBe('new-refreshed-refresh-token');
    });
  });

  describe('Headers and Caching', () => {
    it('sets Cache-Control: no-store on all responses', async () => {
      mockCookiesStore.set(ACCESS_COOKIE, 'valid-token');
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { id: 'sess-1' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

      const req = new NextRequest('http://localhost:3000/api/checkout/sessions');
      const res = await proxyCheckoutRequest('/sessions', req, { method: 'POST' });

      expect(res.headers.get('cache-control')).toBe('no-store, no-cache, must-revalidate');
    });

    it('forwards Idempotency-Key header on place order requests', async () => {
      mockCookiesStore.set(ACCESS_COOKIE, 'valid-token');
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { orderNumber: 'SN-123456' } }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }),
      );

      const req = new NextRequest('http://localhost:3000/api/checkout/sessions/sess-1/place', {
        headers: {
          'idempotency-key': 'idem-uuid-999',
        },
      });
      const res = await proxyCheckoutRequest('/sess-1/place', req, {
        method: 'POST',
        idempotencyKey: 'idem-uuid-999',
      });

      expect(res.status).toBe(201);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/checkout/v1/sessions/sess-1/place'),
        expect.objectContaining({
          headers: expect.objectContaining({
            'idempotency-key': 'idem-uuid-999',
          }),
        }),
      );
    });

    it('forwards x-debug-delay and x-debug-fault headers outside production', async () => {
      mockCookiesStore.set(ACCESS_COOKIE, 'valid-token');
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

      const req = new NextRequest('http://localhost:3000/api/orders', {
        headers: {
          'x-debug-delay': '500',
          'x-debug-fault': '500',
        },
      });
      await proxyOrdersRequest('', req, { method: 'GET' });

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/orders/v1/me/orders'),
        expect.objectContaining({
          headers: expect.objectContaining({
            'x-debug-delay': '500',
            'x-debug-fault': '500',
          }),
        }),
      );
    });
  });

  describe('socket ticket', () => {
    it('returns a realtime ticket and the gateway url, never the access token', async () => {
      mockCookiesStore.set(ACCESS_COOKIE, 'secret-access-token');
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: { ticket: 'rt-ticket', expiresIn: 60, renewWithin: 300 } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
      const req = new NextRequest('http://localhost:3000/api/notifications/socket-token', {
        method: 'POST',
      });
      const res = await getBuyerSocketTicket(req);
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain('secret-access-token');
      expect(JSON.parse(text).data).toEqual({
        ticket: 'rt-ticket',
        expiresIn: 60,
        renewWithin: 300,
        realtimeUrl: expect.stringMatching(/^http/),
      });
      const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('/realtime/v1/ticket');
      expect(JSON.parse(String(init.body))).toEqual({ namespace: 'buyer' });
    });

    it('passes a 401 through when signed out', async () => {
      const req = new NextRequest('http://localhost:3000/api/notifications/socket-token', {
        method: 'POST',
      });
      const res = await getBuyerSocketTicket(req);
      expect(res.status).toBe(401);
    });
  });
});

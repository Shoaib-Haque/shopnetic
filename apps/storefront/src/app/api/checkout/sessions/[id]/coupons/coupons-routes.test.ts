import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));

const mockCookiesStore = {
  get: vi.fn(),
};

vi.mock('next/headers', () => ({
  cookies: vi.fn(() => Promise.resolve(mockCookiesStore)),
}));

vi.mock('@/config/server-env', () => ({
  isProd: false,
  serverEnv: {
    API_BASE_URL: 'http://api.test',
    REALTIME_URL: 'http://realtime.test',
  },
}));

vi.mock('@/features/auth/api-bridge', () => ({
  refreshBuyerTokens: vi.fn(),
}));

const mockFetch = vi.fn();
global.fetch = mockFetch;

describe('Storefront Checkout Coupons BFF routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCookiesStore.get.mockImplementation((name: string) =>
      name === 'sn_at' ? { value: 'access-tok' } : undefined,
    );
    mockFetch.mockResolvedValue({
      status: 200,
      text: () => Promise.resolve(JSON.stringify({ data: { id: 'sess-1' } })),
    });
  });

  it('POST /api/checkout/sessions/[id]/coupons forwards body as one JSON object', async () => {
    const { POST } = await import('./route');
    const req = new NextRequest('http://localhost/api/checkout/sessions/sess-1/coupons', {
      method: 'POST',
      body: JSON.stringify({ code: 'WELCOME10' }),
    });
    const res = await POST(req, { params: Promise.resolve({ id: 'sess-1' }) });
    expect(res.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://api.test/checkout/v1/sessions/sess-1/coupons');
    expect(init.method).toBe('POST');
    expect(typeof init.body).toBe('string');
    expect(JSON.parse(String(init.body))).toEqual({ code: 'WELCOME10' });
  });

  it('DELETE /api/checkout/sessions/[id]/coupons/[code] forwards DELETE to API', async () => {
    const { DELETE } = await import('./[code]/route');
    const req = new NextRequest('http://localhost/api/checkout/sessions/sess-1/coupons/WELCOME10', {
      method: 'DELETE',
    });
    const res = await DELETE(req, {
      params: Promise.resolve({ id: 'sess-1', code: 'WELCOME10' }),
    });
    expect(res.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://api.test/checkout/v1/sessions/sess-1/coupons/WELCOME10');
    expect(init.method).toBe('DELETE');
  });
});

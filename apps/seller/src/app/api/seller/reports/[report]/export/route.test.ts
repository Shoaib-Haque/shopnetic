import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

vi.mock('server-only', () => ({}));

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => (name === 'sn_seller_at' ? { value: 'seller-access-token' } : undefined),
  })),
}));

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GET /api/seller/reports/[report]/export', () => {
  it('streams CSV from <API_BASE_URL>/seller/v1/reports/<report>/export for sales, products, and money', async () => {
    for (const report of ['sales', 'products', 'traffic', 'money'] as const) {
      const csvText = `bucket,currency\n2026-12-01,USD\n`;
      fetchMock.mockResolvedValueOnce(
        new Response(csvText, {
          status: 200,
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': `attachment; filename="shopnetic-${report}-2026-12-01-2026-12-04.csv"`,
          },
        }),
      );

      const req = new Request(
        `http://localhost:3001/api/seller/reports/${report}/export?from=2026-12-01&to=2026-12-04&granularity=day`,
      );
      const res = await GET(req, { params: Promise.resolve({ report }) });

      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
      expect(res.headers.get('content-disposition')).toBe(
        `attachment; filename="shopnetic-${report}-2026-12-01-2026-12-04.csv"`,
      );
      expect(await res.text()).toBe(csvText);

      const base = process.env.API_BASE_URL ?? 'http://localhost:4000';
      const lastCall = fetchMock.mock.calls.at(-1);
      expect(lastCall?.[0]).toBe(
        `${base}/seller/v1/reports/${report}/export?from=2026-12-01&to=2026-12-04&granularity=day`,
      );
    }
  });

  it('returns 404 for unknown report names without calling upstream', async () => {
    const req = new Request('http://localhost:3001/api/seller/reports/unknown/export');
    const res = await GET(req, { params: Promise.resolve({ report: 'unknown' }) });
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

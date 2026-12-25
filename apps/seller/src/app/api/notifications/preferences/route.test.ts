import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PUT } from './route';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => (name === 'sn_seller_at' ? { value: 'seller-access-token' } : undefined),
  })),
}));

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => vi.stubGlobal('fetch', fetchMock));
afterEach(() => vi.unstubAllGlobals());

describe('PUT /api/notifications/preferences', () => {
  it('names the body as JSON, or the API reads no body and answers 422', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"data":{}}', { status: 200 }));
    const body = JSON.stringify({ preferences: [] });
    const { NextRequest } = await import('next/server');
    const res = await PUT(
      new NextRequest('http://localhost:3001/api/notifications/preferences', {
        method: 'PUT',
        body,
      }),
    );
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/notifications/v1/preferences?audience=seller');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    expect(init?.body).toBe(body);
  });
});

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

vi.mock('server-only', () => ({}));

import { GET } from './route';

describe('GET /api/admin/storage/view', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('returns 400 when required query params are missing', async () => {
    const req = new Request('http://localhost:3002/api/admin/storage/view?key=test.pdf');
    const res = await GET(req);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('Missing view parameters');
  });

  it('proxies binary buffer with correct Content-Type and byte length without JSON corruption', async () => {
    const fakePdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]); // %PDF-1.4
    const mockUpstreamResponse = new Response(fakePdfBytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline; filename="passport.pdf"',
      },
    });

    globalThis.fetch = vi.fn().mockResolvedValue(mockUpstreamResponse);

    const req = new Request(
      'http://localhost:3002/api/admin/storage/view?key=kyc%2Fpassport.pdf&token=sig123&expires=1800000000',
    );
    const res = await GET(req);

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/pdf');
    expect(res.headers.get('Content-Length')).toBe(String(fakePdfBytes.byteLength));
    expect(res.headers.get('Content-Disposition')).toBe('inline; filename="passport.pdf"');
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=300');

    const receivedBuffer = await res.arrayBuffer();
    expect(new Uint8Array(receivedBuffer)).toEqual(fakePdfBytes);

    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringContaining(
        '/admin/v1/storage/view?key=kyc%2Fpassport.pdf&token=sig123&expires=1800000000',
      ),
      expect.objectContaining({ method: 'GET', cache: 'no-store' }),
    );
  });

  it('forwards upstream HTTP error status and message when signature is invalid', async () => {
    const mockErrorResponse = new Response(
      JSON.stringify({
        error: { code: 'FORBIDDEN', message: 'Invalid or expired view signature' },
      }),
      {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      },
    );

    globalThis.fetch = vi.fn().mockResolvedValue(mockErrorResponse);

    const req = new Request(
      'http://localhost:3002/api/admin/storage/view?key=kyc%2Fdoc.pdf&token=bad&expires=100',
    );
    const res = await GET(req);

    expect(res.status).toBe(403);
    expect(res.headers.get('Content-Type')).toBe('application/json');
    const body = await res.json();
    expect(body.error.code).toBe('FORBIDDEN');
  });

  it('returns 502 when upstream API is unreachable', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

    const req = new Request(
      'http://localhost:3002/api/admin/storage/view?key=kyc%2Fdoc.pdf&token=tok&expires=1800000000',
    );
    const res = await GET(req);

    expect(res.status).toBe(502);
    expect(await res.text()).toContain('Storage upstream unavailable');
  });
});

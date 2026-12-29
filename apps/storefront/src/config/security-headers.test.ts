// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '../../next.config';

async function headersFor(path: string): Promise<Record<string, string>> {
  const rules = (await nextConfig.headers?.()) ?? [];
  const all = rules.filter((r) => r.source === '/:path*' || r.source === path);
  return Object.fromEntries(all.flatMap((r) => r.headers.map((h) => [h.key, h.value])));
}

describe('security headers (RV-43)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('every page forbids framing, sniffing and foreign form targets', async () => {
    const headers = await headersFor('/en');
    expect(headers).toMatchObject({
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
    expect(headers['Content-Security-Policy']).toBe(
      "base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
    );
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it('a production build adds HSTS and drops what only development needs', async () => {
    expect(await headersFor('/en')).not.toHaveProperty('Strict-Transport-Security');
    vi.stubEnv('NODE_ENV', 'production');
    const headers = await headersFor('/en');
    expect(headers['Strict-Transport-Security']).toBe('max-age=31536000');
    expect(headers['Content-Security-Policy-Report-Only']).not.toMatch(/unsafe-eval|http:|ws:/);
  });

  it('the watched policy knows the Stripe card form', async () => {
    const watched = (await headersFor('/en'))['Content-Security-Policy-Report-Only'];
    expect(watched).toMatch(/script-src [^;]*https:\/\/js\.stripe\.com/);
    expect(watched).toMatch(/frame-src [^;]*https:\/\/hooks\.stripe\.com/);
  });
});

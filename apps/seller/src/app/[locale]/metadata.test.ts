import { describe, expect, it, vi } from 'vitest';

vi.mock('@/features/seller-api/proxy-with-bearer', () => ({
  getSellerSession: vi.fn(async () => ({ actor: null, seller: null })),
}));

describe('seller SEO metadata (RV-125)', () => {
  it('marks all locale pages noindex, nofollow in layout metadata', async () => {
    const { metadata } = await import('./layout');
    expect(metadata.title).toBe('Shopnetic Seller');
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it('disallows all crawlers in robots.ts', async () => {
    const { default: robots } = await import('../robots');
    expect(robots()).toEqual({
      rules: [{ userAgent: '*', disallow: '/' }],
    });
  });
});

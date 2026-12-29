import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { StorefrontSellerProfile } from '@shopnetic/contracts';
import { ShopHeader } from './shop-header';

vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/features/messaging/message-seller-button', () => ({ MessageSellerButton: () => null }));
vi.mock('next/form', () => ({ default: () => null }));

describe('ShopHeader (RV-27)', () => {
  it('an address with quotes and brackets stays an image source, never a style', async () => {
    const bannerUrl = 'https://old-host.example/a.png?x=");background:url("https://spy.example/p';
    const shop: StorefrontSellerProfile = Object.assign(Object.create(null), {
      storeName: 'Old shop',
      createdAt: '2026-01-01T00:00:00.000Z',
      country: 'US',
      ratingAvg: 0,
      ratingCount: 0,
      logoUrl: null,
      bannerUrl,
    });
    const html = renderToStaticMarkup(
      await ShopHeader({ shop, locale: 'en', basePath: '/en/shop/old', q: undefined }),
    );
    expect(html).not.toContain('style=');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('img')?.getAttribute('src')).toBe(bannerUrl);
  });
});

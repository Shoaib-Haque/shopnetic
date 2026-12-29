import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PublicFeaturedShop, StorefrontBrandItem } from '@shopnetic/contracts';
import catalogMessages from '../../../../messages/en/catalog.json';
import commonMessages from '../../../../messages/en/common.json';

vi.mock('next-intl/server', () => ({
  getTranslations: async (ns?: string) => {
    const root: Record<string, unknown> = { ...commonMessages, ...catalogMessages };
    const parts = ns ? ns.split('.') : [];
    const lookup = (key: string): unknown => {
      let cur: unknown = root;
      for (const p of [...parts, ...key.split('.')]) {
        if (cur && typeof cur === 'object' && p in cur) {
          cur = (cur as Record<string, unknown>)[p];
        } else {
          return key;
        }
      }
      return cur;
    };
    return (key: string, values?: Record<string, string | number>) => {
      const val = lookup(key);
      if (typeof val !== 'string') return key;
      if (!values) return val;
      return val.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? `{${k}}`));
    };
  },
}));
vi.mock('./aisle-hall', () => ({ AisleHall: () => null }));
vi.mock('./aisle-departments', () => ({ AisleDepartments: () => null }));
vi.mock('./aisle-rail', () => ({ AisleRail: () => null }));
vi.mock('./aisle-product-tile', () => ({ AisleProductTile: () => null }));
vi.mock('./aisle-campaign-tile', () => ({ AisleCampaignTile: () => null }));
vi.mock('@/features/reco/components/home-personal-rails', () => ({
  HomePersonalRails: () => null,
}));

import { AisleHomeView } from './aisle-home-view';

const makeBrand = (i: number): StorefrontBrandItem => ({
  id: `00000000-0000-7000-8000-00000000000${i}`,
  name: `Brand ${i}`,
  slug: `brand-${i}`,
  displayNameI18n: { en: `Brand ${i}` },
  logoUrl: null,
  productCount: 10 + i,
});

const makeShop = (i: number): PublicFeaturedShop => ({
  sellerId: `00000000-0000-7000-8000-00000000010${i}`,
  slug: `shop-${i}`,
  displayName: `Shop ${i}`,
  ratingAvg: 4.5 + i * 0.1,
  ratingCount: 10 + i,
  inStockProductCount: 4 + i,
  departmentSlug: `dept-${i}`,
  products: [
    {
      productId: `00000000-0000-7000-8000-00000000020${i}`,
      slug: `prod-${i}`,
      title: `Product ${i}`,
      primaryImageUrl: `https://cdn.example.test/p-${i}.webp`,
      primaryImageIsCutout: true,
      categoryPath: ['kitchen'],
      categoryColorToken: 'kitchen',
    },
  ],
});

const baseProps = {
  locale: 'en',
  categories: [],
  rails: null,
  menu: { featured: [], departments: [], more: [], flashSlug: null },
  sellerAppUrl: 'https://seller.example.test',
  homeSlots: null,
};

describe('AisleHomeView M7 & M13', () => {
  it('hides popular brands under 6 and renders when 6+ exist (M7)', async () => {
    const html5 = renderToStaticMarkup(
      await AisleHomeView({ ...baseProps, brands: [1, 2, 3, 4, 5].map(makeBrand) }),
    );
    expect(html5).not.toContain('Popular brands');

    const html6 = renderToStaticMarkup(
      await AisleHomeView({ ...baseProps, brands: [1, 2, 3, 4, 5, 6].map(makeBrand) }),
    );
    expect(html6).toContain('Popular brands');
    expect(html6).toContain('href="/en/brands/brand-6"');
  });

  it('hides good shops under 3 and renders rated shops when 3 exist (M13)', async () => {
    const html2 = renderToStaticMarkup(
      await AisleHomeView({ ...baseProps, featuredShops: [1, 2].map(makeShop) }),
    );
    expect(html2).not.toContain('Good shops to know');

    const html3 = renderToStaticMarkup(
      await AisleHomeView({ ...baseProps, featuredShops: [1, 2, 3].map(makeShop) }),
    );
    expect(html3).toContain('Good shops to know');
    expect(html3).toContain('Shop 1');
    expect(html3).toContain('4.6');
    expect(html3).toContain('(11)');
    expect(html3).toContain('href="/en/shop/shop-1"');
  });
});

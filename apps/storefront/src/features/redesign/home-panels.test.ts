import { describe, expect, it } from 'vitest';
import {
  publicHomeSlotsResponseSchema,
  searchDocumentSchema,
  type SearchDocument,
} from '@shopnetic/contracts';
import { buildHomePanels, type HomePanelTexts } from './home-panels';

const texts: HomePanelTexts = {
  label: (token) => `Label ${token}`,
  headline: (token) => `Headline ${token}`,
  tagline: (token) => `Tagline ${token}`,
  shopDepartment: (name) => `Shop ${name}`,
  featured: 'Featured',
  featuredEvent: 'Featured event',
  shopEvent: 'Shop the event',
};
const uuid = (n: number): string => `01a22c12-0000-7000-8000-${String(n).padStart(12, '0')}`;
const doc = (n: number, department: string): SearchDocument =>
  searchDocumentSchema.parse({
    id: `var_${n}`,
    variantId: uuid(n),
    productId: uuid(n),
    sku: `S${n}`,
    slug: `p${n}`,
    titleI18n: { en: `Product ${n}` },
    title: `Product ${n}`,
    categoryId: uuid(900),
    categoryPath: [department],
    primaryImageUrl: `http://media.test/${n}.jpg`,
    priceRangeMinor: { min: 1000 + n, max: 2000 },
    inStock: true,
    createdAt: 1,
    updatedAt: 1,
  });
const aisle = (n: number, slug: string, name: string, colorToken: string | null = null) => ({
  id: uuid(100 + n),
  title: { en: `Staff headline ${n}` },
  department: { slug, name: { en: name }, colorToken },
  href: `/c/${slug}`,
  products: [doc(n * 10, slug), doc(n * 10 + 1, slug)],
});
const slots = (value: object) =>
  publicHomeSlotsResponseSchema.parse({ hero: [], rails: [], ...value });
const build = (value: object | null, products: SearchDocument[] = []) =>
  buildHomePanels({
    locale: 'en',
    slots: value && slots(value),
    products,
    departmentNames: new Map([
      ['home-kitchen', 'Home & Kitchen'],
      ['electronics', 'Electronics'],
      ['fashion', 'Fashion'],
    ]),
    texts,
  });

describe('home panels (plan/54 SR-T11)', () => {
  it('shows the five standard departments when staff made none or the request failed', () => {
    for (const value of [null, {}]) {
      const panels = build(value);
      expect(panels.map((p) => p.token)).toEqual(['kitchen', 'tech', 'home', 'sport', 'style']);
      // A department that does not exist leads to all products, never to a missing page.
      expect(panels.map((p) => p.href)).toEqual([
        '/en/c/home-kitchen',
        '/en/c/electronics',
        '/en/search',
        '/en/search',
        '/en/c/fashion',
      ]);
    }
  });

  it('puts staff panels first and fills up with departments that are not among them', () => {
    const panels = build({
      aisles: [aisle(1, 'fashion', 'Fashion'), aisle(2, 'toys', 'Toys', 'sport')],
    });
    expect(panels.map((p) => p.name)).toEqual([
      'Fashion',
      'Toys',
      'Home & Kitchen',
      'Electronics',
      'Label home',
    ]);
    expect(panels[0]).toMatchObject({
      headline: 'Staff headline 1',
      tagline: 'Tagline style',
      token: 'style',
      href: '/en/c/fashion',
      ctaLabel: 'Shop fashion',
      heroProduct: { slug: 'p10', priceMinor: 1010 },
      secondaryImages: [{ url: 'http://media.test/11.jpg', isPhoto: false }],
    });
    // A department of the shop's own: its colour, and no made-up tagline.
    expect(panels[1]).toMatchObject({ token: 'sport', headline: 'Staff headline 2' });
    expect(panels[1]).not.toHaveProperty('tagline');
  });

  it('does not repeat a product of a staff panel in a standard one', () => {
    const shared = doc(10, 'electronics');
    const panels = build({ aisles: [aisle(1, 'fashion', 'Fashion')] }, [
      shared,
      doc(50, 'electronics'),
    ]);
    expect(panels.find((p) => p.token === 'tech')?.heroProduct?.slug).toBe('p50');
  });

  it('never shows another department on a panel of a real one', () => {
    const panels = build(null, [doc(70, 'fashion'), doc(71, 'fashion'), doc(72, 'home-goods')]);
    const slugOf = (token: string) => panels.find((p) => p.token === token)?.heroProduct?.slug;
    expect(slugOf('tech')).toBeUndefined();
    expect(slugOf('style')).toBe('p70');
    // No such department here: its panel leads to all products and may show any.
    expect(slugOf('home')).toBe('p72');
  });

  it('takes products on white before photos with a background', () => {
    const photo = { ...doc(60, 'electronics'), primaryImageIsCutout: false };
    const panels = build(null, [photo, doc(61, 'electronics')]);
    const tech = panels.find((p) => p.token === 'tech');
    expect(tech?.heroProduct?.slug).toBe('p61');
    expect(tech?.secondaryImages).toEqual([{ url: 'http://media.test/60.jpg', isPhoto: true }]);
  });

  it('never shows more than five', () => {
    const panels = build({
      aisles: [1, 2, 3, 4, 5, 6].map((n) => aisle(n, `d${n}`, `D${n}`)),
    });
    expect(panels.map((p) => p.name)).toEqual(['D1', 'D2', 'D3', 'D4', 'D5']);
  });
});

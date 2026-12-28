import { describe, expect, it } from 'vitest';
import {
  publicHomeSlotsResponseSchema,
  searchDocumentSchema,
  type SearchDocument,
} from '@shopnetic/contracts';
import { buildHomePanels, splitHeroBanners, type HomePanelTexts } from './home-panels';

const texts: HomePanelTexts = {
  label: (token) => `Label ${token}`,
  headline: (token) => `Headline ${token}`,
  tagline: (token) => `Tagline ${token}`,
  shopDepartment: (name) => `Shop ${name}`,
  featured: 'Featured',
  featuredEvent: 'Featured event',
  shopEvent: 'Shop the event',
  explore: 'Explore',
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
const build = (
  value: object | null,
  products: SearchDocument[] = [],
  colors: [string, string][] = [],
) =>
  buildHomePanels({
    locale: 'en',
    slots: value && slots(value),
    products,
    departmentNames: new Map([
      ['home-kitchen', 'Home & Kitchen'],
      ['electronics', 'Electronics'],
      ['fashion', 'Fashion'],
    ]),
    departmentColors: new Map(colors),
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

  it('gives a standard panel the colour staff chose, with its own products and texts', () => {
    // Fashion and electronics both blue: each still shows its own products.
    const [, tech, , , fashion] = build(
      null,
      [doc(1, 'electronics'), doc(2, 'fashion')],
      [['fashion', 'tech']],
    );
    expect(fashion).toMatchObject({ token: 'tech', headline: texts.headline('style') });
    expect(fashion?.heroProduct?.slug).toBe('p2');
    expect(tech?.heroProduct?.slug).toBe('p1');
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

describe('campaign panel (plan/54 SR-T10)', () => {
  const picture = { colorToken: 'sport', imageUrl: 'http://media.test/tent.png', isPhoto: false };
  const banner = (n: number, patch: object = {}) => ({
    id: uuid(300 + n),
    title: { en: `Banner ${n}` },
    targetKind: 'campaign',
    href: `/campaigns/b${n}`,
    imageUrl: `http://media.test/wide-${n}.jpg`,
    imageMobileUrl: null,
    campaign: {
      slug: `b${n}`,
      type: 'event',
      startsAt: '2026-12-01T00:00:00.000Z',
      endsAt: '2026-12-31T00:00:00.000Z',
    },
    ...patch,
  });

  it('takes over the first panel with its own colour and picture', () => {
    const panels = build({
      hero: [banner(1, { panel: picture })],
      aisles: [aisle(1, 'fashion', 'Fashion')],
    });
    expect(panels).toHaveLength(5);
    expect(panels[0]).toMatchObject({
      token: 'sport',
      name: 'Banner 1',
      headline: 'Banner 1',
      href: '/en/campaigns/b1',
      ctaLabel: 'Shop the event',
      badge: 'Featured event',
      countdown: { targetAt: '2026-12-31T00:00:00.000Z', type: 'event', mode: 'ends' },
      heroProduct: null,
      secondaryImages: [],
      campaignPicture: { url: 'http://media.test/tent.png', isPhoto: false },
    });
    // In place of the department of the same colour, so two panels never look like one.
    expect(panels.map((p) => p.token)).toEqual(['sport', 'style', 'kitchen', 'tech', 'home']);
    // It ended: the department is back.
    expect(build({ aisles: [aisle(1, 'fashion', 'Fashion')] })[0]?.name).toBe('Fashion');
  });

  it('takes the place of the first panel when no department has its colour', () => {
    const panels = build({
      hero: [banner(1, { panel: picture })],
      aisles: [1, 2, 3, 4, 5].map((n) => aisle(n, `d${n}`, `D${n}`, 'tech')),
    });
    expect(panels.map((p) => p.name)).toEqual(['Banner 1', 'D2', 'D3', 'D4', 'D5']);
  });

  it('does not call a link to a page an event', () => {
    const [panel] = build({
      hero: [
        banner(1, { panel: picture, targetKind: 'url', href: '/c/electronics', campaign: null }),
      ],
    });
    expect(panel).toMatchObject({ ctaLabel: 'Explore', href: '/en/c/electronics' });
    expect(panel).not.toHaveProperty('badge');
  });

  it('gives the panel to the first banner that has one; the others are strips', () => {
    const { hero } = slots({
      hero: [banner(1), banner(2, { panel: picture }), banner(3, { panel: picture })],
    });
    const { panel, strips } = splitHeroBanners(hero);
    expect(panel?.id).toBe(uuid(302));
    expect(strips.map((b) => b.id)).toEqual([uuid(301), uuid(303)]);
  });

  it('leaves the departments alone when no banner has a panel', () => {
    expect(build({ hero: [banner(1)] })).toEqual(build({}));
  });
});

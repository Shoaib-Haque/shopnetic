import { describe, expect, it } from 'vitest';
import {
  normalizeInternalSlotUrl,
  normalizeSlotKeyword,
  publicFeaturedSlotsQuerySchema,
  slotItemCreateBodySchema,
  type SlotKind,
} from './slots.js';

const id = (n: number): string => `01a22c12-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => id(i + 1));
const startsAt = '2027-01-01T00:00:00.000Z';
const image = 'slot/a/1-ab-desktop-x.png';
const title = { en: 'Mugs' };

/** One valid item per slot of the CM-T42 table. */
const VALID = {
  home_hero: { targetKind: 'url', targetUrl: '/c/mugs', title, imageKey: image },
  home_aisle: { targetKind: 'products', targetProductIds: ids(3), title, categoryId: id(90) },
  home_rail: { targetKind: 'products', targetProductIds: ids(4), title },
  category_banner: {
    targetKind: 'url',
    targetUrl: '/c/mugs',
    title,
    imageKey: image,
    categoryId: id(90),
  },
  search_featured: {
    targetKind: 'products',
    targetProductIds: ids(1),
    title,
    keywords: ['mug'],
  },
} as const satisfies Record<SlotKind, object>;

const badFields = (slot: SlotKind, patch: object = {}): string[] => {
  const r = slotItemCreateBodySchema.safeParse({ slot, startsAt, ...VALID[slot], ...patch });
  return r.success ? [] : [...new Set(r.error.issues.map((i) => String(i.path[0])))];
};
const toCampaign = { targetKind: 'campaign', targetCampaignId: id(80), targetUrl: null };
const toCategory = { targetKind: 'category', targetCategoryId: id(81), targetUrl: null };
const railTo = (target: object): object => ({ ...target, targetProductIds: [], title: null });

describe('slot rules (plan/49 CM-T42)', () => {
  it.each(Object.keys(VALID).map((k) => [k]))('accepts a valid %s', (slot) => {
    expect(badFields(slotItemCreateBodySchema.innerType().shape.slot.parse(slot))).toEqual([]);
  });

  it.each<[string, SlotKind, object, string[]]>([
    [
      'hero to a campaign, its own banner and name',
      'home_hero',
      { ...toCampaign, title: null, imageKey: null },
      [],
    ],
    ['hero to a category without a title', 'home_hero', { ...toCategory, title: null }, []],
    [
      'hero to a category without an image',
      'home_hero',
      { ...toCategory, imageKey: null },
      ['imageKey'],
    ],
    ['hero link without an image', 'home_hero', { imageKey: null }, ['imageKey']],
    ['hero link without a title', 'home_hero', { title: null }, ['title']],
    [
      'hero with products',
      'home_hero',
      { targetKind: 'products', targetProductIds: ids(4), targetUrl: null },
      ['targetKind'],
    ],
    ['hero with a category to show on', 'home_hero', { categoryId: id(1) }, ['categoryId']],
    ['home panel without a department', 'home_aisle', { categoryId: null }, ['categoryId']],
    [
      'home panel with 4 products',
      'home_aisle',
      { targetProductIds: ids(4) },
      ['targetProductIds'],
    ],
    ['rail to a category', 'home_rail', railTo(toCategory), []],
    ['rail to a campaign', 'home_rail', railTo(toCampaign), []],
    ['rail with 12 products', 'home_rail', { targetProductIds: ids(12) }, []],
    ['rail with 3 products', 'home_rail', { targetProductIds: ids(3) }, ['targetProductIds']],
    ['rail with 13 products', 'home_rail', { targetProductIds: ids(13) }, ['targetProductIds']],
    [
      'rail with the same product twice',
      'home_rail',
      { targetProductIds: [...ids(4), id(1)] },
      ['targetProductIds'],
    ],
    ['rail of products without a title', 'home_rail', { title: null }, ['title']],
    ['rail with an image', 'home_rail', { imageKey: image }, ['imageKey']],
    [
      'rail with a link',
      'home_rail',
      { targetKind: 'url', targetUrl: '/x', targetProductIds: [] },
      ['targetKind'],
    ],
    ['banner without a category', 'category_banner', { categoryId: null }, ['categoryId']],
    [
      'banner to its own category',
      'category_banner',
      { ...toCategory, categoryId: id(81) },
      ['targetCategoryId'],
    ],
    ['banner to another category', 'category_banner', toCategory, []],
    [
      'Featured with 4 products on a category only',
      'search_featured',
      { targetProductIds: ids(4), keywords: [], categoryId: id(1) },
      [],
    ],
    [
      'Featured with 5 products',
      'search_featured',
      { targetProductIds: ids(5) },
      ['targetProductIds'],
    ],
    [
      'Featured with neither keyword nor category',
      'search_featured',
      { keywords: [' '] },
      ['keywords'],
    ],
    ['Featured with a 1-letter keyword', 'search_featured', { keywords: ['a'] }, ['keywords']],
    [
      'Featured with a 51-letter keyword',
      'search_featured',
      { keywords: ['a'.repeat(51)] },
      ['keywords'],
    ],
    ['Featured with 21 keywords', 'search_featured', { keywords: ids(21) }, ['keywords']],
    [
      'Featured to a campaign',
      'search_featured',
      { ...toCampaign, targetProductIds: [] },
      ['targetKind', 'targetProductIds'],
    ],
    ['an end before the start', 'home_hero', { endsAt: '2026-12-31T00:00:00.000Z' }, ['endsAt']],
    ['two targets', 'home_hero', { targetCampaignId: id(80) }, ['targetCampaignId']],
  ])('%s', (_name, slot, patch, fields) => {
    expect(badFields(slot, patch)).toEqual(fields);
  });

  it('keeps each keyword once, normalised', () => {
    const r = slotItemCreateBodySchema.parse({
      slot: 'search_featured',
      startsAt,
      ...VALID.search_featured,
      keywords: ['  Café   Mug ', 'cafe mug', 'TEA', ''],
    });
    expect(r.keywords).toEqual(['cafe mug', 'tea']);
    expect(normalizeSlotKeyword(' CRÈME  brûlée ')).toBe('creme brulee');
  });
});

describe('slot links (plan/49 CM-T45)', () => {
  it.each([
    ['/c/mugs', '/c/mugs'],
    ['/en/c/mugs', '/c/mugs'],
    ['/en', '/'],
    ['/en?x=1', '/?x=1'],
    ['/english-tea', '/english-tea'],
    ['/search?q=mug', '/search?q=mug'],
    ['//host', null],
    ['/en//host', null],
    ['/\\host', null],
    ['https://host', null],
    ['host.com', null],
    ['', null],
    ['/api/x', null],
    ['/en/api/x', null],
    ['/API', null],
    ['/../api/x', null],
    ['/c/%2e%2E/x', null],
    ['/c/mu\tgs', null],
    ['\t//host', null],
    [`/${'a'.repeat(512)}`, null],
  ])('%j → %j', (raw, want) => {
    expect(normalizeInternalSlotUrl(raw)).toBe(want);
  });
});

describe('publicFeaturedSlotsQuerySchema', () => {
  it('drops the NUL character, which the database refuses', () => {
    expect(publicFeaturedSlotsQuerySchema.parse({ q: 'a\u0000b', category: '\u0000' })).toEqual({
      q: 'a b',
      category: ' ',
    });
    expect(publicFeaturedSlotsQuerySchema.parse({})).toEqual({});
  });
});

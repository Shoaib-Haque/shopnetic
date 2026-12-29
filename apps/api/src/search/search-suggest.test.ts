import { describe, it, expect } from 'vitest';
import {
  matchBrands,
  buildSuggestResponse,
  highlightRanges,
  suggestTokens,
} from './search.service.js';

const hit = (over: Partial<Parameters<typeof buildSuggestResponse>[2][number]> = {}) => ({
  productId: 'p1',
  slug: 'classic-cotton-tee',
  title: 'Classic Cotton Tee',
  titleI18n: { en: 'Classic Cotton Tee' },
  brandName: 'Nike',
  categoryName: 'T-Shirts',
  categoryPath: ['fashion', 'mens-clothing', 't-shirts'],
  primaryImageUrl: null,
  buyBoxPriceMinor: 1535,
  buyBoxCurrency: 'USD',
  priceRangeMinor: { min: 1535, max: 3486 },
  ...over,
});

describe('suggestTokens', () => {
  it('lower-cases and splits on non-alphanumerics', () => {
    expect(suggestTokens('  Cotton-TEE 2 ')).toEqual(['cotton', 'tee', '2']);
  });
});

describe('highlightRanges', () => {
  it('matches only at word starts and merges overlaps', () => {
    expect(highlightRanges('Stainless Steel Tee', ['tee'])).toEqual([[16, 19]]);
    expect(highlightRanges('Cotton Tee', ['cot', 'cotton'])).toEqual([[0, 6]]);
  });
  it('returns [] when nothing matches', () => {
    expect(highlightRanges('Headphones', ['tee'])).toEqual([]);
  });
});

describe('buildSuggestResponse', () => {
  it('needs every token to hit a word start for a completion', () => {
    const res = buildSuggestResponse('cotton tee', 'en', [hit()], {});
    expect(res.suggestions.map((s) => s.text)).toEqual(['Classic Cotton Tee']);
    const none = buildSuggestResponse('cotton jeans', 'en', [hit()], {});
    expect(none.suggestions).toEqual([]);
  });

  it('dedupes completions case-insensitively and caps them at 5', () => {
    const hits = Array.from({ length: 8 }, (_, i) =>
      hit({ productId: `p${i}`, title: `Tee Model ${i}`, titleI18n: { en: `Tee Model ${i}` } }),
    );
    hits.push(hit({ productId: 'dup', title: 'TEE MODEL 0', titleI18n: { en: 'TEE MODEL 0' } }));
    const res = buildSuggestResponse('tee', 'en', hits, {});
    expect(res.suggestions).toHaveLength(5);
    expect(new Set(res.suggestions.map((s) => s.text.toLowerCase())).size).toBe(5);
  });

  it('uses the locale title when present, else the default title', () => {
    const res = buildSuggestResponse(
      'tee',
      'fr',
      [hit({ titleI18n: { en: 'Classic Cotton Tee', fr: 'Tee Coton' } })],
      {},
    );
    expect(res.products[0]?.title).toBe('Tee Coton');
    const fallback = buildSuggestResponse('tee', 'de', [hit()], {});
    expect(fallback.products[0]?.title).toBe('Classic Cotton Tee');
  });

  it('ranks leaf categories by facet count, one row per leaf, max 3', () => {
    const hits = [
      hit({ productId: 'a', categoryPath: ['fashion', 'shirts'], categoryName: 'Shirts' }),
      hit({ productId: 'b', categoryPath: ['fashion', 'shirts'], categoryName: 'Shirts' }),
      hit({ productId: 'c', categoryPath: ['home', 'towels'], categoryName: 'Towels' }),
      hit({ productId: 'd', categoryPath: ['kids', 'tops'], categoryName: 'Tops' }),
      hit({ productId: 'e', categoryPath: ['sport', 'jerseys'], categoryName: 'Jerseys' }),
    ];
    const res = buildSuggestResponse('tee', 'en', hits, {
      shirts: 2,
      towels: 9,
      tops: 1,
      jerseys: 5,
    });
    expect(res.categories.map((c) => c.slug)).toEqual(['towels', 'jerseys', 'shirts']);
    expect(res.categories[0]?.path).toEqual(['home', 'towels']);
  });

  it('products: max 4, price falls back to the lowest offer, then null', () => {
    const hits = Array.from({ length: 6 }, (_, i) => hit({ productId: `p${i}`, slug: `tee-${i}` }));
    hits[1] = hit({ productId: 'p1', slug: 'tee-1', buyBoxPriceMinor: null });
    const res = buildSuggestResponse('tee', 'en', hits, {});
    expect(res.products).toHaveLength(4);
    expect(res.products[1]?.priceMinor).toBe(1535);
  });

  it('one product row per slug (stale index entries for the same product are hidden)', () => {
    const res = buildSuggestResponse(
      'tee',
      'en',
      [hit({ productId: 'old' }), hit({ productId: 'new' })],
      {},
    );
    expect(res.products.map((p) => p.productId)).toEqual(['old']);
  });

  it('zero hits gives an empty but valid response', () => {
    expect(buildSuggestResponse('zzz', 'en', [], {})).toEqual({
      query: 'zzz',
      suggestions: [],
      categories: [],
      brands: [],
      products: [],
    });
  });
});

describe('matchBrands (plan/54 SR-D21 M3)', () => {
  const names = new Map([
    ['kitchenaid', 'KitchenAid'],
    ['kith', 'Kith'],
    ['kiton', 'Kiton'],
    ['kinto', 'Kinto'],
    ['north-kit', 'North Kit'],
    ['empty', 'Kitless'],
  ]);
  const counts = { kith: 2, kitchenaid: 5, kiton: 1, 'north-kit': 3, kinto: 9 };

  it('up to 3 brands with products, a word of the name starts with the query, most products first', () => {
    expect(matchBrands('kit', counts, names)).toEqual([
      { slug: 'kitchenaid', name: 'KitchenAid', count: 5 },
      { slug: 'north-kit', name: 'North Kit', count: 3 },
      { slug: 'kith', name: 'Kith', count: 2 },
    ]);
  });

  it('nothing for the middle of a word or for signs only', () => {
    expect(matchBrands('aid', counts, names)).toEqual([]);
    expect(matchBrands('--', counts, names)).toEqual([]);
  });
});

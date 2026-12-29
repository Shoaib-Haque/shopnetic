import { describe, expect, it } from 'vitest';
import type { SearchSuggestResponse } from '@shopnetic/contracts';
import { buildSuggestOptions, splitHighlight, stepActiveIndex } from './combobox-model';

const data: SearchSuggestResponse = {
  query: 'tee',
  suggestions: [{ text: 'Classic Cotton Tee', highlight: [[15, 18]] }],
  brands: [],
  categories: [{ slug: 't-shirts', path: ['fashion', 't-shirts'], name: 'T-Shirts', count: 3 }],
  products: [
    {
      productId: 'p1',
      slug: 'classic-cotton-tee',
      title: 'Classic Cotton Tee',
      imageUrl: null,
      priceMinor: 1535,
      currency: 'USD',
      categoryPath: [],
    },
  ],
};

describe('buildSuggestOptions', () => {
  it('empty field → recent searches only', () => {
    expect(buildSuggestOptions('  ', ['tee', 'jeans'], data).map((o) => o.kind)).toEqual([
      'recent',
      'recent',
    ]);
  });
  it('typed query → completions, categories, products, then "see all"', () => {
    expect(buildSuggestOptions('tee', ['x'], data).map((o) => o.kind)).toEqual([
      'suggestion',
      'category',
      'product',
      'all',
    ]);
  });
  it('typed query with no answer yet → no rows (no stale "see all" flicker)', () => {
    expect(buildSuggestOptions('tee', [], null)).toEqual([]);
  });
  it('"see all" carries the trimmed query', () => {
    const all = buildSuggestOptions('  tee ', [], data).at(-1);
    expect(all).toMatchObject({ kind: 'all', text: 'tee' });
  });
});

describe('stepActiveIndex', () => {
  it('Down from the input → first row; Up from the input → last row', () => {
    expect(stepActiveIndex(-1, 1, 4)).toBe(0);
    expect(stepActiveIndex(-1, -1, 4)).toBe(3);
  });
  it('past either end → back to the input (-1)', () => {
    expect(stepActiveIndex(3, 1, 4)).toBe(-1);
    expect(stepActiveIndex(0, -1, 4)).toBe(-1);
  });
  it('moves within the list and handles an empty list', () => {
    expect(stepActiveIndex(1, 1, 4)).toBe(2);
    expect(stepActiveIndex(-1, 1, 0)).toBe(-1);
  });
});

describe('splitHighlight', () => {
  it('splits plain and matched parts', () => {
    expect(splitHighlight('Classic Cotton Tee', [[8, 14]])).toEqual([
      { text: 'Classic ', hit: false },
      { text: 'Cotton', hit: true },
      { text: ' Tee', hit: false },
    ]);
  });
  it('ignores out-of-range or overlapping ranges safely', () => {
    expect(
      splitHighlight('Tee', [
        [0, 2],
        [1, 9],
      ]),
    ).toEqual([
      { text: 'Te', hit: true },
      { text: 'e', hit: true },
    ]);
    expect(splitHighlight('Tee', [])).toEqual([{ text: 'Tee', hit: false }]);
  });
});

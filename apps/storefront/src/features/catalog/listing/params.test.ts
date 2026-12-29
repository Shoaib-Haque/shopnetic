import { describe, expect, it } from 'vitest';
import {
  LISTING_MAX_PAGE,
  hasActiveFilters,
  listingHref,
  parseListingParams,
  toggleBrand,
  withoutFilter,
} from './params';

describe('parseListingParams', () => {
  it('defaults an empty query', () => {
    expect(parseListingParams({})).toEqual({
      brands: [],
      inStockOnly: false,
      digitalOnly: false,
      onSaleOnly: false,
      sortBy: 'relevance',
      page: 1,
    });
  });

  it('reads every filter, including repeated brands', () => {
    const p = parseListingParams({
      q: '  tee ',
      categoryPath: 'fashion',
      brand: ['nike', 'bose', 'nike'],
      minPrice: '10',
      maxPrice: '50.5',
      inStockOnly: 'true',
      sortBy: 'price_asc',
      page: '3',
    });
    expect(p).toEqual({
      q: 'tee',
      categoryPath: 'fashion',
      brands: ['nike', 'bose'],
      minPrice: 10,
      maxPrice: 50.5,
      inStockOnly: true,
      digitalOnly: false,
      onSaleOnly: false,
      sortBy: 'price_asc',
      page: 3,
    });
  });

  it('falls back to defaults for malformed values instead of failing', () => {
    const p = parseListingParams({
      sortBy: 'cheapest',
      page: '-2',
      minPrice: 'abc',
      maxPrice: '',
      categoryPath: 'Bad Slug"',
      brand: ['ok-brand', '"; drop'],
    });
    expect(p).toEqual({
      brands: ['ok-brand'],
      inStockOnly: false,
      digitalOnly: false,
      onSaleOnly: false,
      sortBy: 'relevance',
      page: 1,
    });
  });

  it('swaps a reversed price range and caps the page number', () => {
    const p = parseListingParams({ minPrice: '90', maxPrice: '10', page: '99999' });
    expect(p.minPrice).toBe(10);
    expect(p.maxPrice).toBe(90);
    expect(p.page).toBe(1);
    expect(parseListingParams({ page: String(LISTING_MAX_PAGE) }).page).toBe(LISTING_MAX_PAGE);
  });
});

describe('listingHref', () => {
  const base = parseListingParams({ q: 'tee', brand: 'nike', sortBy: 'newest', page: '4' });

  it('keeps every filter when paging', () => {
    expect(listingHref('/en/search', base, { page: 5 })).toBe(
      '/en/search?q=tee&brand=nike&sortBy=newest&page=5',
    );
  });

  it('resets to page 1 on any filter change and omits defaults', () => {
    expect(listingHref('/en/search', base, toggleBrand(base, 'bose'))).toBe(
      '/en/search?q=tee&brand=nike&brand=bose&sortBy=newest',
    );
    expect(listingHref('/en/c/fashion', parseListingParams({}))).toBe('/en/c/fashion');
  });

  it('removes a single filter via chips', () => {
    expect(listingHref('/en/search', base, withoutFilter(base, 'brand', 'nike'))).toBe(
      '/en/search?q=tee&sortBy=newest',
    );
    const priced = parseListingParams({ minPrice: '5', maxPrice: '9', inStockOnly: 'true' });
    expect(listingHref('/x', priced, withoutFilter(priced, 'price'))).toBe('/x?inStockOnly=true');
  });
});

describe('hasActiveFilters', () => {
  it('ignores the query and sort, counts narrowing filters', () => {
    expect(hasActiveFilters(parseListingParams({ q: 'tee', sortBy: 'newest' }))).toBe(false);
    expect(hasActiveFilters(parseListingParams({ inStockOnly: 'true' }))).toBe(true);
  });
});

describe('minRating (plan/54 SR-T21)', () => {
  it('takes whole stars from 1 to 5 and ignores the rest', () => {
    expect(parseListingParams({ minRating: '4' }).minRating).toBe(4);
    for (const bad of ['9', '0', '3.5', 'abc', ''])
      expect(parseListingParams({ minRating: bad })).not.toHaveProperty('minRating');
  });

  it('stays on when the page, the sort or a brand changes', () => {
    const p = parseListingParams({ minRating: '4' });
    expect(hasActiveFilters(p)).toBe(true);
    expect(listingHref('/en/search', p, { page: 2 })).toBe('/en/search?minRating=4&page=2');
    expect(listingHref('/en/search', p, { sortBy: 'newest' })).toContain('minRating=4');
    expect(listingHref('/en/search', p, toggleBrand(p, 'nike'))).toContain('minRating=4');
    expect(listingHref('/en/search', p, withoutFilter(p, 'minRating'))).toBe('/en/search');
  });
});

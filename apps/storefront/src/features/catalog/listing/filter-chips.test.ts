import { describe, expect, it } from 'vitest';
import { buildFilterChips, clearAllHref, countActiveChips } from './filter-chips';
import { parseListingParams } from './params';

const labels = {
  categoryName: (s: string) => `cat:${s}`,
  brandName: (s: string) => `brand:${s}`,
  price: (min: number | undefined, max: number | undefined) => `${min ?? ''}-${max ?? ''}`,
  rating: (min: number) => `${min}+`,
  inStock: 'In stock only',
  digital: 'Digital only',
  onSale: 'On sale',
};
const open = { categoryFixed: false, brandFixed: false };

describe('buildFilterChips (plan/40 section 6.5)', () => {
  const params = parseListingParams({
    q: 'tee',
    categoryPath: 'fashion',
    brand: ['acme', 'zeta'],
    minPrice: '10',
    inStockOnly: 'true',
    sortBy: 'newest',
  });

  it('one chip per filter, each href removes only that filter', () => {
    const chips = buildFilterChips('/en/search', params, open, labels);
    expect(chips.map((c) => c.key)).toEqual([
      'category',
      'brand:acme',
      'brand:zeta',
      'price',
      'stock',
    ]);
    const acme = chips.find((c) => c.key === 'brand:acme');
    expect(acme?.label).toBe('brand:acme');
    expect(acme?.href).toContain('brand=zeta');
    expect(acme?.href).not.toContain('brand=acme');
    expect(acme?.href).toContain('q=tee');
    expect(acme?.href).toContain('sortBy=newest');
  });

  it('keys stay stable when another filter is removed (chips animate, not remount)', () => {
    const before = buildFilterChips('/en/search', params, open, labels).map((c) => c.key);
    const after = buildFilterChips('/en/search', { ...params, brands: ['zeta'] }, open, labels).map(
      (c) => c.key,
    );
    expect(after).toEqual(before.filter((k) => k !== 'brand:acme'));
  });

  it("the scope's fixed axis is never a chip", () => {
    const keys = buildFilterChips(
      '/en/brands/acme',
      params,
      { categoryFixed: true, brandFixed: true },
      labels,
    ).map((c) => c.key);
    expect(keys).toEqual(['price', 'stock']);
    expect(countActiveChips(params, { categoryFixed: true, brandFixed: true })).toBe(2);
    expect(countActiveChips(params, open)).toBe(5);
  });

  it('clear all keeps the query and sort, drops every filter', () => {
    expect(clearAllHref('/en/search', params)).toBe('/en/search?q=tee&sortBy=newest');
  });
});

describe('plan/51 DG-T57: "Digital only" filter', () => {
  const params = parseListingParams({ q: 'guide', digitalOnly: 'true' });

  it('reads the URL key, shows a chip that removes it, and counts it', () => {
    expect(params.digitalOnly).toBe(true);
    const chips = buildFilterChips('/en/search', params, open, labels);
    expect(chips).toEqual([{ key: 'digital', label: 'Digital only', href: '/en/search?q=guide' }]);
    expect(countActiveChips(params, open)).toBe(1);
    expect(clearAllHref('/en/search', params)).toBe('/en/search?q=guide');
  });

  it('a malformed value is off', () => {
    expect(parseListingParams({ digitalOnly: 'yes' }).digitalOnly).toBe(false);
  });
});

describe('plan/54 SR-D20: "On sale" filter', () => {
  it('chip and count agree with the address, removing it keeps the brand (A72)', () => {
    const params = parseListingParams({ brand: 'acme', onSaleOnly: 'true' });
    expect(buildFilterChips('/en/search', params, open, labels)).toEqual([
      { key: 'brand:acme', label: 'brand:acme', href: '/en/search?onSaleOnly=true' },
      { key: 'sale', label: 'On sale', href: '/en/search?brand=acme' },
    ]);
    expect(countActiveChips(params, open)).toBe(2);
    expect(clearAllHref('/en/search', params)).toBe('/en/search');
    expect(parseListingParams({ onSaleOnly: '1' }).onSaleOnly).toBe(false);
  });
});

describe('plan/54 SR-T21: "4 stars & up" filter', () => {
  const params = parseListingParams({ q: 'lamp', minRating: '4' });

  it('shows a chip that removes it, counts it, and goes with "clear all"', () => {
    const [chip] = buildFilterChips('/en/search', params, open, labels);
    expect(chip).toMatchObject({ key: 'rating', label: '4+', href: '/en/search?q=lamp' });
    expect(countActiveChips(params, open)).toBe(1);
    expect(clearAllHref('/en/search', params)).toBe('/en/search?q=lamp');
  });
});

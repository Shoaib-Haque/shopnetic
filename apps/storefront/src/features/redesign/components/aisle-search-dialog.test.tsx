import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import catalogMessages from '../../../../messages/en/catalog.json';
import commonMessages from '../../../../messages/en/common.json';
import { addRecentSearch, getRecentSearches } from '@/features/catalog/search/recent-searches';

const nav = vi.hoisted(() => ({ pathname: '/en', search: '', push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));
const suggestions = {
  suggestions: [{ text: 'cotton shirt', highlight: [[7, 12]] }],
  categories: [],
  brands: [{ slug: 'shirtly', name: 'Shirtly', count: 4 }],
  products: [
    {
      productId: 'p1',
      slug: 'white-shirt',
      title: 'White shirt',
      imageUrl: null,
      priceMinor: 1000,
      currency: 'USD',
      categoryPath: [],
    },
  ],
};
vi.mock('@/features/catalog/search/use-suggest', () => ({
  useSuggest: (query: string) =>
    query ? { status: 'ready', data: suggestions } : { status: 'idle' },
}));

import { AisleSearchDialog } from './aisle-search-dialog';

const ui = (
  <NextIntlClientProvider locale="en" messages={{ ...catalogMessages, ...commonMessages }}>
    <AisleSearchDialog locale="en" scopes={[]} />
  </NextIntlClientProvider>
);
const openIt = () => {
  render(ui);
  fireEvent.click(screen.getByRole('button', { name: 'Search products' }));
};
const field = () => screen.getByRole('textbox', { name: 'Search products' });

describe('AisleSearchDialog (plan/54 L13 to L17)', () => {
  beforeEach(() => {
    // jsdom has no modal dialogs.
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    localStorage.clear();
    Object.assign(nav, { pathname: '/en', search: '' });
    nav.push.mockClear();
  });
  afterEach(cleanup);

  it('shows the words of the search on screen, only on the results page', () => {
    Object.assign(nav, { pathname: '/en/search', search: 'q=red+shoes' });
    const { unmount } = render(ui);
    expect(screen.getByText('red shoes')).toBeTruthy();
    unmount();
    nav.pathname = '/en/c/fashion';
    render(ui);
    expect(screen.queryByText('red shoes')).toBeNull();
  });

  it('removes one recent search with the x and one with Delete', () => {
    for (const q of ['lamp', 'pan', 'tent']) addRecentSearch(q);
    openIt();
    fireEvent.click(screen.getByRole('button', { name: 'Remove “pan” from recent searches' }));
    expect(getRecentSearches()).toEqual(['tent', 'lamp']);
    fireEvent.keyDown(screen.getByRole('button', { name: 'lamp' }), { key: 'Delete' });
    expect(getRecentSearches()).toEqual(['tent']);
    expect(document.activeElement).toBe(field());
  });

  it('has the brands above the products, reached with the same arrow keys (A75)', () => {
    openIt();
    fireEvent.change(field(), { target: { value: 'shirt' } });
    const brand = screen.getByRole('link', { name: /Shirtly.*4 products/ });
    expect(brand.getAttribute('href')).toBe('/en/brands/shirtly');
    const options = [...document.querySelectorAll('[data-option]')];
    expect(options.at(-2)).toBe(brand);
    expect(options.at(-1)?.getAttribute('href')).toBe('/en/p/white-shirt');
    // The completion, "See all results", the brand.
    for (let i = 0; i < 3; i++) {
      fireEvent.keyDown(document.activeElement ?? field(), { key: 'ArrowDown' });
    }
    expect(document.activeElement).toBe(brand);
  });

  it('has bold matching letters, a spoken count, and buttons to clear and to search', () => {
    openIt();
    fireEvent.change(field(), { target: { value: 'shirt' } });
    expect(screen.getByText('shirt').tagName).toBe('MARK');
    expect(screen.getByText(/^3 suggestions available/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(nav.push).toHaveBeenCalledWith('/en/search?q=shirt');
    fireEvent.click(screen.getByRole('button', { name: 'Search products' }));
    fireEvent.change(field(), { target: { value: 'shirt' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(field()).toHaveProperty('value', '');
  });

  it('sends a plain search form when there is no JavaScript', () => {
    const plain = /<noscript>(.*)<\/noscript>/.exec(renderToString(ui))?.[1] ?? '';
    expect(plain).toContain('action="/en/search"');
    expect(plain).toContain('name="q"');
  });
});

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FacetPanel } from './facet-panel';
import { parseListingParams } from './params';

vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('next/form', () => ({
  default: ({ children, action }: { children: React.ReactNode; action: string }) => (
    <form action={action}>{children}</form>
  ),
}));

const show = async (query: Record<string, string>, aisles = true) =>
  render(
    await FacetPanel({
      basePath: '/en/search',
      params: parseListingParams(query),
      brands: [],
      departments: { children: [] },
      currencySymbol: '$',
      aisles,
      idPrefix: 'test',
    }),
  );
const quick = () =>
  screen
    .getAllByRole('link', { name: /^price(Under|Between|Over)/ })
    .map((a) => [a.getAttribute('href'), a.textContent?.includes('selected')]);

describe('FacetPanel in the redesign (plan/54 SR-D20)', () => {
  afterEach(cleanup);

  it('a quick price sets both numbers and is on; pressing it again takes them away (A73)', async () => {
    await show({ q: 'pan', minPrice: '25', maxPrice: '50' });
    expect(quick()).toEqual([
      ['/en/search?q=pan&minPrice=0&maxPrice=25', false],
      ['/en/search?q=pan', true],
      ['/en/search?q=pan&minPrice=50&maxPrice=100', false],
      ['/en/search?q=pan&minPrice=100&maxPrice=200', false],
      ['/en/search?q=pan&minPrice=200', false],
    ]);
  });

  it('own numbers leave every quick price off', async () => {
    await show({ minPrice: '25', maxPrice: '60' });
    expect(quick().some(([, on]) => on)).toBe(false);
  });

  it('"On sale" goes on and off and stays on when prices are typed', async () => {
    const { container, unmount } = await show({ onSaleOnly: 'true' });
    expect(screen.getByRole('link', { name: /^onSale/ }).getAttribute('href')).toBe('/en/search');
    expect(container.querySelector('form input[name=onSaleOnly]')?.getAttribute('value')).toBe(
      'true',
    );
    unmount();
    await show({});
    expect(screen.getByRole('link', { name: 'onSale' }).getAttribute('href')).toBe(
      '/en/search?onSaleOnly=true',
    );
  });

  it('the old design has neither', async () => {
    await show({}, false);
    expect(screen.queryByRole('link', { name: 'onSale' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'quickPrices' })).toBeNull();
  });
});

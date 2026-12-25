import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { CategoryItem } from '@/features/catalog/api';
import common from '../../../messages/en/common.json';
import { buildDepartmentMenu, departmentOfPath } from './department-menu';

let pathname = '/en';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

import { AisleNav } from './components/aisle-nav';

const cat = (slug: string, parentId: string | null, position: number): CategoryItem => ({
  id: slug,
  slug,
  nameI18n: { en: slug.toUpperCase() },
  parentId,
  path: null,
  position,
});
const TREE = [
  cat('pets', null, 0),
  cat('fashion', null, 1),
  cat('electronics', null, 2),
  cat('shoes', 'fashion', 1),
  cat('dresses', 'fashion', 0),
];

describe('buildDepartmentMenu', () => {
  it('puts curated departments first and keeps every other one under "more"', () => {
    const menu = buildDepartmentMenu(TREE, { shoes: 3 }, { fashion: '/f.png' }, 'en');
    expect(menu.featured.map((d) => d.slug)).toEqual(['electronics', 'fashion']);
    expect(menu.more.map((d) => d.slug)).toEqual(['pets']);
    expect(menu.featured[1]).toMatchObject({
      token: 'style',
      imageUrl: '/f.png',
      children: [
        { slug: 'dresses', count: 0 },
        { slug: 'shoes', count: 3 },
      ],
    });
  });

  it('has no counts when they could not be loaded', () => {
    const menu = buildDepartmentMenu(TREE, {}, {}, 'en');
    expect(menu.featured[1]?.children[0]).not.toHaveProperty('count');
  });

  it('finds the department of a category page only', () => {
    expect(departmentOfPath('/en/c/fashion/shoes')).toBe('fashion');
    expect(departmentOfPath('/en/cart')).toBeNull();
  });
});

describe('AisleNav', () => {
  const show = (flashHref: string | null = null) =>
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={common}>
        <AisleNav
          locale="en"
          menu={buildDepartmentMenu(TREE, { shoes: 3 }, {}, 'en')}
          flashHref={flashHref}
        />
      </NextIntlClientProvider>,
    );
  const button = () => screen.getByRole('button', { name: 'All departments' });

  beforeEach(() => {
    pathname = '/en/c/fashion/shoes';
  });
  afterEach(cleanup);

  it('keeps every link in the HTML while closed, and marks the current department', () => {
    const { container } = show();
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('a[href="/en/c/fashion/shoes"]')).not.toBeNull();
    expect(container.querySelector('a[href="/en/c/pets"]')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'FASHION' }).getAttribute('aria-current')).toBe('page');
  });

  it('opens on click; Escape closes it and returns focus', () => {
    show();
    fireEvent.click(button());
    expect(screen.getByRole('link', { name: /SHOES.*3 products/ })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button());
  });

  it('closes on a click outside', () => {
    show();
    fireEvent.click(button());
    fireEvent.pointerDown(document.body);
    expect(button().getAttribute('aria-expanded')).toBe('false');
  });

  it('shows "Flash sale" only while one runs', () => {
    show();
    expect(screen.queryByRole('link', { name: 'Flash sale' })).toBeNull();
    cleanup();
    show('/en/campaigns/x');
    expect(screen.getByRole('link', { name: 'Flash sale' })).toBeTruthy();
  });
});

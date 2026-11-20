import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FilterChipsRow } from './filter-chips-row';

const chips = [
  {
    key: 'brand:acme',
    label: 'Acme',
    href: '/en/search?brand=zeta',
    removeLabel: 'Remove filter: Acme',
  },
  {
    key: 'stock',
    label: 'In stock only',
    href: '/en/search?brand=acme',
    removeLabel: 'Remove filter: In stock only',
  },
];
const clearAll = { href: '/en/search', label: 'Clear all filters' };

describe('FilterChipsRow (plan/40 section 6.5)', () => {
  it('renders one nofollow remove-link per chip plus Clear all, in a 40px row', () => {
    const html = renderToStaticMarkup(
      <FilterChipsRow
        chips={chips}
        clearAll={clearAll}
        label="Active filters"
        className="lg:pl-[18rem]"
      />,
    );
    expect(html).toContain('aria-label="Active filters"');
    expect(html).toContain('min-h-10');
    expect(html).toContain('lg:pl-[18rem]');
    expect(html).toContain('aria-label="Remove filter: Acme"');
    expect(html).toContain('href="/en/search?brand=zeta"');
    expect(html.match(/rel="nofollow"/g)).toHaveLength(3);
    expect(html).toContain('Clear all filters');
  });

  it('renders nothing when no filter is active', () => {
    expect(
      renderToStaticMarkup(
        <FilterChipsRow chips={[]} clearAll={clearAll} label="Active filters" />,
      ),
    ).toBe('');
  });
});

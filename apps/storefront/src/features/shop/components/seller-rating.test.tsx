import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SellerRating, formatSellerRatingAvg } from './seller-rating';

const props = {
  avgText: '4.6',
  countText: '(3 ratings)',
  label: 'Seller rating 4.6 out of 5 from 3 ratings',
  newSellerText: 'New seller',
};

describe('SellerRating (plan/43 BM-D6)', () => {
  it('under 3 ratings: "New seller", no stars', () => {
    const html = renderToStaticMarkup(<SellerRating {...props} count={2} />);
    expect(html).toContain('New seller');
    expect(html).not.toContain('4.6');
  });

  it('from 3 ratings: average, star and count, one label for screen readers', () => {
    const html = renderToStaticMarkup(<SellerRating {...props} count={3} />);
    expect(html).not.toContain('New seller');
    expect(html).toContain(
      '<span class="sr-only">Seller rating 4.6 out of 5 from 3 ratings</span>',
    );
    expect(html).toContain('(3 ratings)');
  });

  it('formats one decimal in the page locale', () => {
    expect(formatSellerRatingAvg(4.56, 'en')).toBe('4.6');
    expect(formatSellerRatingAvg(4, 'en')).toBe('4.0');
    expect(formatSellerRatingAvg(4.56, 'de')).toBe('4,6');
  });
});

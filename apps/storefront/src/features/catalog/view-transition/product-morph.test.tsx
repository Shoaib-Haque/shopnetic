import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProductMorph, viewTransitionName } from './product-morph';

describe('ProductMorph (plan/40 section 6.1)', () => {
  it('builds a CSS-ident-safe name per product', () => {
    expect(viewTransitionName('classic-cotton-tee')).toBe('product-classic-cotton-tee');
    expect(viewTransitionName('a.b/c é')).toBe('product-a_b_c__');
  });

  it('renders children unchanged without React ViewTransition (plain React / unsupported)', () => {
    expect(
      renderToStaticMarkup(
        <ProductMorph slug="tee">
          <img alt="x" src="/x.jpg" />
        </ProductMorph>,
      ),
    ).toMatch(/<img alt="x" src="\/x.jpg"\/>$/);
  });

  it('disabled: plain children', () => {
    expect(
      renderToStaticMarkup(
        <ProductMorph slug="tee" enabled={false}>
          <span>a</span>
        </ProductMorph>,
      ),
    ).toBe('<span>a</span>');
  });
});

import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const searchProducts = vi.fn();
vi.mock('@/features/catalog/api', () => ({ searchProducts }));
vi.mock('@/features/catalog/components/product-rail', () => ({ ProductRail: () => null }));

const { RelatedRail } = await import('./related-rail');

const hit = (productId: string, slug = `slug-${productId}`) => ({ id: productId, productId, slug });
const props = {
  locale: 'en',
  productId: 'self',
  productSlug: 'self-slug',
  categorySlug: 't-shirts',
  title: 'More in T-Shirts',
  viewAllHref: '/en/c/fashion/t-shirts',
};

describe('RelatedRail', () => {
  it('queries the leaf category and drops the product being viewed', async () => {
    searchProducts.mockResolvedValueOnce({ hits: [hit('a'), hit('self'), hit('b')] });
    const el = await RelatedRail(props);
    expect(searchProducts).toHaveBeenCalledWith({ categoryPath: 't-shirts', limit: 13 });
    expect(el.props.products.map((p: { productId: string }) => p.productId)).toEqual(['a', 'b']);
  });

  it('also drops the viewed product by slug (stale index id)', async () => {
    searchProducts.mockResolvedValueOnce({ hits: [hit('a'), hit('old-id', 'self-slug')] });
    const el = await RelatedRail(props);
    expect(el.props.products.map((p: { productId: string }) => p.productId)).toEqual(['a']);
  });

  it('hands an empty list to the rail (which renders nothing) when search fails', async () => {
    searchProducts.mockResolvedValueOnce(null);
    const el = await RelatedRail(props);
    expect(el.props.products).toEqual([]);
  });
});

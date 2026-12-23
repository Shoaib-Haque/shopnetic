import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { searchDocumentSchema, type SearchDocument } from '@shopnetic/contracts';
import {
  assembleRails,
  candidateIds,
  interleave,
  type RailPlan,
  type ShownProducts,
} from './rail-assembly.js';

const card = (productId: string): SearchDocument =>
  searchDocumentSchema.parse({
    id: productId,
    variantId: randomUUID(),
    productId,
    sku: 'SKU',
    slug: `p-${productId.slice(0, 8)}`,
    titleI18n: { en: 'Item' },
    title: 'Item',
    categoryId: randomUUID(),
    priceRangeMinor: { min: 100, max: 100 },
    createdAt: 0,
    updatedAt: 0,
  });

/** `n` shown products, each with its own seller unless `seller` is given. */
function products(n: number, seller?: string): string[] {
  return Array.from({ length: n }, () => randomUUID()).map((id) => {
    sellers.set(id, seller ?? randomUUID());
    cards.set(id, card(id));
    return id;
  });
}
const sellers = new Map<string, string | null>();
const cards = new Map<string, SearchDocument>();
const shown: ShownProducts = { sellers, cards };

const one = (rail: RailPlan['rail'], ...steps: RailPlan['steps']): RailPlan => ({
  rail,
  titleParams: {},
  steps,
});

/** plan/52 RC-T22, RC-T23, RC-P6: fallbacks and filters of the rails. */
describe('assembleRails', () => {
  it('uses the first step with at least 4 products and marks a fallback', () => {
    const few = products(3);
    const many = products(6);
    const [rail] = assembleRails(
      [
        one(
          'bought_together',
          { source: 'bought_together', ids: few },
          { source: 'also_bought', ids: many },
        ),
      ],
      shown,
      new Set(),
    );
    expect(rail?.reason).toEqual({ source: 'also_bought', fallback: true });
    expect(rail?.products.map((p) => p.productId)).toEqual(many);
  });

  it('leaves a rail out when no step reaches 4', () => {
    expect(
      assembleRails(
        [one('also_viewed', { source: 'also_viewed', ids: products(3) })],
        shown,
        new Set(),
      ),
    ).toEqual([]);
  });

  it('keeps at most 12, in order', () => {
    const ids = products(20);
    const [rail] = assembleRails([one('trending', { source: 'trending', ids })], shown, new Set());
    expect(rail?.products.map((p) => p.productId)).toEqual(ids.slice(0, 12));
  });

  it('takes at most 3 per seller, unless the plan lifts the cap', () => {
    const seller = randomUUID();
    const same = products(5, seller);
    const others = products(2);
    const ids = [...same, ...others];
    const [capped] = assembleRails(
      [one('also_bought', { source: 'also_bought', ids })],
      shown,
      new Set(),
    );
    expect(capped?.products.map((p) => p.productId)).toEqual([...same.slice(0, 3), ...others]);

    const [free] = assembleRails(
      [
        {
          ...one('more_from_seller', { source: 'more_from_seller', ids: same }),
          sellerCap: Infinity,
        },
      ],
      shown,
      new Set(),
    );
    expect(free?.products).toHaveLength(5);
  });

  it('skips left-out, not shown and card-less products, and repeats across rails', () => {
    const ids = products(8);
    const notShown = randomUUID();
    const noCard = randomUUID();
    sellers.set(noCard, randomUUID());
    const rails = assembleRails(
      [
        one('bought_together', {
          source: 'bought_together',
          ids: [notShown, noCard, ...ids.slice(0, 5)],
        }),
        one('also_bought', { source: 'also_bought', ids }),
      ],
      shown,
      new Set(ids.slice(0, 1)),
    );
    expect(rails[0]?.products.map((p) => p.productId)).toEqual(ids.slice(1, 5));
    // The lower rail may not repeat those: 3 are left (ids 5..7), too few, so it is left out.
    expect(rails).toHaveLength(1);
  });

  it('merges the title params of the step over the rail', () => {
    const ids = products(4);
    const [rail] = assembleRails(
      [
        {
          rail: 'best_in_category',
          titleParams: { category: { en: 'Shoes' } },
          steps: [
            { source: 'best_in_category', ids: [] },
            {
              source: 'best_in_parent_category',
              ids,
              titleParams: { category: { en: 'Fashion' } },
            },
          ],
        },
      ],
      shown,
      new Set(),
    );
    expect(rail).toMatchObject({
      titleKey: 'best_in_category',
      titleParams: { category: { en: 'Fashion' } },
      reason: { source: 'best_in_parent_category', fallback: true },
    });
  });

  it('lists every candidate once, and interleaves ranked lists', () => {
    const a = products(2);
    const b = products(1);
    expect(
      candidateIds([
        one(
          'trending',
          { source: 'trending', ids: [...a, ...a] },
          { source: 'popular_now', ids: b },
        ),
      ]),
    ).toEqual([...a, ...b]);
    expect(interleave([['a1', 'a2', 'a3'], ['b1'], ['c1', 'c2']])).toEqual([
      'a1',
      'b1',
      'c1',
      'a2',
      'c2',
      'a3',
    ]);
  });
});

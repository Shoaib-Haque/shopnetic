import { describe, expect, it } from 'vitest';
import {
  adminBuyerTaxExemptInputSchema,
  categoryChain,
  GENERAL_GOODS_TAX_CODE,
  isTaxExemptOn,
  resolveTaxCode,
  taxCodeSchema,
} from './tax.js';
import { createCategoryRequestSchema, updateProductRequestSchema } from './catalog.js';

describe('tax codes (plan/33 TX-T3)', () => {
  it('accepts only txcd_ + 8 digits', () => {
    expect(taxCodeSchema.safeParse('txcd_30011000').success).toBe(true);
    for (const bad of ['txcd_3001100', 'TXCD_30011000', 'txcd_3001100a', ' txcd_30011000']) {
      expect(taxCodeSchema.safeParse(bad).success).toBe(false);
    }
    expect(createCategoryRequestSchema.shape.taxCode.safeParse(null).success).toBe(true);
    expect(updateProductRequestSchema.safeParse({ taxCode: 'nope' }).success).toBe(false);
  });

  it('product code wins, then the nearest category, then general goods', () => {
    const chain = [
      { id: 'leaf', taxCode: null },
      { id: 'mid', taxCode: 'txcd_30011000' },
      { id: 'root', taxCode: 'txcd_20010000' },
    ];
    expect(resolveTaxCode('txcd_35010000', chain)).toEqual({
      code: 'txcd_35010000',
      source: 'product',
      categoryId: null,
    });
    expect(resolveTaxCode(null, chain)).toEqual({
      code: 'txcd_30011000',
      source: 'category',
      categoryId: 'mid',
    });
    expect(resolveTaxCode(null, [{ id: 'leaf', taxCode: null }])).toEqual({
      code: GENERAL_GOODS_TAX_CODE,
      source: 'default',
      categoryId: null,
    });
  });

  it('walks the parent chain and stops on a loop', () => {
    const byId = new Map([
      ['a', { id: 'a', parentId: 'b' }],
      ['b', { id: 'b', parentId: null }],
      ['x', { id: 'x', parentId: 'y' }],
      ['y', { id: 'y', parentId: 'x' }],
    ]);
    expect(categoryChain('a', byId).map((c) => c.id)).toEqual(['a', 'b']);
    expect(categoryChain('x', byId).map((c) => c.id)).toEqual(['x', 'y']);
    expect(categoryChain(null, byId)).toEqual([]);
  });
});

describe('tax-exempt buyers (plan/33 TX-T17)', () => {
  it('is exempt with a reason until the end date, inclusive', () => {
    expect(isTaxExemptOn({ reason: 'Resale certificate', until: null }, '2026-12-08')).toBe(true);
    expect(isTaxExemptOn({ reason: 'x', until: '2026-12-08' }, '2026-12-08')).toBe(true);
    expect(isTaxExemptOn({ reason: 'x', until: '2026-12-07' }, '2026-12-08')).toBe(false);
    expect(isTaxExemptOn({ reason: null, until: null }, '2026-12-08')).toBe(false);
  });

  it('needs a 3–200 character reason and a YYYY-MM-DD end date', () => {
    const at = '2026-12-08T10:00:00.000Z';
    expect(
      adminBuyerTaxExemptInputSchema.parse({ reason: ' ok! ', expectedUpdatedAt: at }),
    ).toEqual({
      reason: 'ok!',
      until: null,
      expectedUpdatedAt: at,
    });
    expect(
      adminBuyerTaxExemptInputSchema.safeParse({ reason: 'no', expectedUpdatedAt: at }).success,
    ).toBe(false);
    expect(
      adminBuyerTaxExemptInputSchema.safeParse({ reason: 'x'.repeat(201), expectedUpdatedAt: at })
        .success,
    ).toBe(false);
    expect(
      adminBuyerTaxExemptInputSchema.safeParse({
        reason: 'Nonprofit',
        until: '12/31/2027',
        expectedUpdatedAt: at,
      }).success,
    ).toBe(false);
  });
});

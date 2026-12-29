import { describe, expect, it } from 'vitest';
import { csvOfferRowProblem, csvOfferRowSchema } from './bulk-import.js';

const row = (o: Record<string, string>) =>
  csvOfferRowSchema.safeParse({ variantSku: 'A', priceMinor: '1999', currency: 'USD', ...o });

describe('CSV offer row (RV-9, RV-10)', () => {
  it.each([
    [{}, null],
    [{ priceMinor: '0' }, 'more than 0'],
    [{ priceMinor: '000' }, 'more than 0'],
    [{ priceMinor: '99999901' }, 'highest allowed'],
    [{ priceMinor: '-5' }, 'positive digits'],
    [{ priceMinor: '19.99' }, 'positive digits'],
    [{ minQty: '3', maxQty: '2' }, 'maxQty'],
    [{ minQty: '3', maxQty: '3' }, null],
  ])('%o → %s', (cells, message) => {
    const res = row(cells);
    if (message === null) expect(res.success).toBe(true);
    else expect(res.error?.issues.map((i) => i.message).join()).toContain(message);
  });

  it('digital needs the switch and has no stock; the price stays above the sale price', () => {
    const ctx = { isDigital: false, isDigitalAllowed: false, salePriceMinor: null };
    const r = { priceMinor: '1000', initialStock: 1 };
    expect(csvOfferRowProblem(r, ctx)).toBeNull();
    expect(csvOfferRowProblem(r, { ...ctx, isDigital: true })).toContain('may not sell');
    const allowed = { ...ctx, isDigital: true, isDigitalAllowed: true };
    expect(csvOfferRowProblem(r, allowed)).toContain('no stock');
    expect(csvOfferRowProblem({ ...r, initialStock: 0 }, allowed)).toBeNull();
    expect(csvOfferRowProblem(r, { ...ctx, salePriceMinor: 1000n })).toContain('sale price');
    expect(csvOfferRowProblem(r, { ...ctx, salePriceMinor: 999n })).toBeNull();
  });
});

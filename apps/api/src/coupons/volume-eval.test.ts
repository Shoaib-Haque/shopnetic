import { describe, it, expect } from 'vitest';
import {
  bpsForUnits,
  computeVolumeNudges,
  isVolumeRuleLive,
  maxBps,
  priceLines,
  volumeUnitPrice,
  type VolumeLineInput,
  type VolumeRuleForEval,
} from './volume-eval.js';

const S = 'seller-apex';
const OTHER = 'seller-other';
const TEE = 'p-tee';
const CAP = 'p-cap';

const RULE: VolumeRuleForEval = {
  id: 'r-1',
  sellerId: S,
  productId: TEE,
  steps: [
    { minQty: 5, percentBps: 1000 },
    { minQty: 3, percentBps: 500 },
  ],
};

function line(id: string, qty: number, over: Partial<VolumeLineInput> = {}): VolumeLineInput {
  return {
    id,
    sellerId: S,
    productId: TEE,
    qty,
    listPriceMinor: 3099n,
    salePriceMinor: null,
    ...over,
  };
}

describe('VP3 price', () => {
  it('rounds the saving down (the buyer never pays less than the % says)', () => {
    expect(volumeUnitPrice(3099n, 500)).toBe(3099n - 154n);
    expect(volumeUnitPrice(3099n, 1000)).toBe(3099n - 309n);
    expect(volumeUnitPrice(3099n, 0)).toBe(3099n);
  });

  it.each([
    [2, 0],
    [3, 500],
    [4, 500],
    [5, 1000],
    [40, 1000],
  ])('%i units reach %i bps', (units, bps) => {
    expect(bpsForUnits(RULE.steps, units)).toBe(bps);
  });

  it('CP-D35: variants of one product count together; each line keeps its own list price', () => {
    const res = priceLines(
      [line('black-m', 2), line('gray-l', 3, { listPriceMinor: 3599n })],
      [RULE],
    );
    expect(res.get('black-m')).toEqual({ unitPriceMinor: 2790n, onSale: false, volumeBps: 1000 });
    expect(res.get('gray-l')).toEqual({ unitPriceMinor: 3240n, onSale: false, volumeBps: 1000 });
  });

  it('another product or another seller does not count and gets no price', () => {
    const res = priceLines(
      [line('tee', 2), line('cap', 3, { productId: CAP }), line('other', 3, { sellerId: OTHER })],
      [RULE],
    );
    expect(res.get('tee')?.volumeBps).toBe(0);
    expect(res.get('cap')).toEqual({ unitPriceMinor: 3099n, onSale: false, volumeBps: 0 });
    expect(res.get('other')?.volumeBps).toBe(0);
  });

  it('CP-D37: the lower of the sale price and the volume price; a tie keeps the sale', () => {
    // 5 units reach 10 % ($27.90); a $27.00 sale is lower, so the sale stays.
    const sale = priceLines([line('l', 5, { salePriceMinor: 2700n })], [RULE]).get('l');
    expect(sale).toEqual({ unitPriceMinor: 2700n, onSale: true, volumeBps: 0 });
    // Sale $29.00 loses to 10 % ($27.90): volume wins and the line is no longer a sale item.
    const vol = priceLines([line('l', 5, { salePriceMinor: 2900n })], [RULE]).get('l');
    expect(vol).toEqual({ unitPriceMinor: 2790n, onSale: false, volumeBps: 1000 });
    const tie = priceLines([line('l', 5, { salePriceMinor: 2790n })], [RULE]).get('l');
    expect(tie).toEqual({ unitPriceMinor: 2790n, onSale: true, volumeBps: 0 });
  });

  it('no rule: sale and list prices as before', () => {
    const res = priceLines([line('a', 9, { salePriceMinor: 2500n }), line('b', 9)], []);
    expect(res.get('a')).toEqual({ unitPriceMinor: 2500n, onSale: true, volumeBps: 0 });
    expect(res.get('b')).toEqual({ unitPriceMinor: 3099n, onSale: false, volumeBps: 0 });
  });
});

describe('VP9 nudges', () => {
  it('below the first step: add the missing units, under the first line', () => {
    const n = computeVolumeNudges([line('a', 1), line('b', 1)], [RULE]);
    expect(n).toEqual([
      { sellerId: S, productId: TEE, lineId: 'a', missingQty: 1, nextBps: 500, currentBps: 0 },
    ]);
  });

  it('between steps: the next step; at the top step: none', () => {
    expect(computeVolumeNudges([line('a', 3)], [RULE])[0]).toMatchObject({
      missingQty: 2,
      nextBps: 1000,
      currentBps: 500,
    });
    expect(computeVolumeNudges([line('a', 5)], [RULE])).toEqual([]);
  });

  it('no rule, no nudge', () => {
    expect(computeVolumeNudges([line('a', 1)], [])).toEqual([]);
  });
});

describe('VP4 live rule and VP10 badge', () => {
  const now = new Date('2026-12-01T10:00:00Z');
  const base = { status: 'active', deletedAt: null, startsAt: null, endsAt: null };

  it('open dates are always on; paused, deleted, not started or ended are not live', () => {
    expect(isVolumeRuleLive(base, now)).toBe(true);
    expect(isVolumeRuleLive({ ...base, status: 'paused' }, now)).toBe(false);
    expect(isVolumeRuleLive({ ...base, deletedAt: now }, now)).toBe(false);
    expect(isVolumeRuleLive({ ...base, startsAt: new Date('2026-12-02T00:00:00Z') }, now)).toBe(
      false,
    );
    expect(isVolumeRuleLive({ ...base, endsAt: now }, now)).toBe(false);
    expect(
      isVolumeRuleLive(
        {
          ...base,
          startsAt: new Date('2026-11-30T00:00:00Z'),
          endsAt: new Date('2026-12-02T00:00:00Z'),
        },
        now,
      ),
    ).toBe(true);
  });

  it('the badge shows the largest %', () => {
    expect(maxBps(RULE.steps)).toBe(1000);
    expect(maxBps([])).toBeNull();
  });
});

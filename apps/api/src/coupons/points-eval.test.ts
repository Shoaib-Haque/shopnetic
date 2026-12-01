import { describe, expect, it } from 'vitest';
import { applyPoints, maxUsablePoints } from './points-eval.js';

const line = (id: string, sellerId: string, paidMinor: bigint) => ({ id, sellerId, paidMinor });

describe('C6a points at checkout (plan/34 LP4, CP-D44)', () => {
  it('needs a balance of 500', () => {
    expect(maxUsablePoints(499, 100_00n)).toBe(0);
    expect(maxUsablePoints(500, 100_00n)).toBe(500);
  });

  it('caps at 50 % of the items, in steps of 100', () => {
    // $25.50 items: half is 1275 → 1200.
    expect(maxUsablePoints(5000, 25_50n)).toBe(1200);
    // Balance 1,750 → 1,700.
    expect(maxUsablePoints(1750, 100_00n)).toBe(1700);
    expect(maxUsablePoints(5000, 0n)).toBe(0);
  });

  it('lowers the request to what fits and rounds to the step', () => {
    const r = applyPoints([line('a', 's1', 20_00n)], 5000, 5000);
    expect(r.applied).toBe(1000);
    expect(r.maxUsable).toBe(1000);
    expect(applyPoints([line('a', 's1', 100_00n)], 750, 5000).applied).toBe(700);
  });

  it('splits over lines and sellers by what they cost, summing exactly', () => {
    const r = applyPoints(
      [line('a', 's1', 30_00n), line('b', 's2', 10_00n), line('c', 's2', 3_33n)],
      1000,
      5000,
    );
    const sum = [...r.perLine.values()].reduce((s, v) => s + v, 0n);
    expect(sum).toBe(1000n);
    expect(r.perSeller.get('s1')! + r.perSeller.get('s2')!).toBe(1000n);
    expect(r.perLine.get('a')).toBe(692n);
  });

  it('ignores lines that cost nothing after other discounts', () => {
    const r = applyPoints([line('a', 's1', 0n), line('b', 's1', 40_00n)], 500, 600);
    expect(r.perLine.has('a')).toBe(false);
    expect(r.perLine.get('b')).toBe(500n);
  });

  it('applies nothing when asked for 0', () => {
    const r = applyPoints([line('a', 's1', 40_00n)], 0, 5000);
    expect(r.applied).toBe(0);
    expect(r.maxUsable).toBe(2000);
    expect(r.perLine.size).toBe(0);
  });
});

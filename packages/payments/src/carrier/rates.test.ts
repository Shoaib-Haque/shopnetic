import { describe, expect, it } from 'vitest';
import { chooseRate, moneyTextToMinor } from './rates.js';
import type { CarrierRate } from './types.js';

function rate(rateRef: string, amountMinor: bigint, estDays: number | null): CarrierRate {
  return { rateRef, carrier: 'USPS', service: rateRef, amountMinor, estDays };
}

describe('moneyTextToMinor', () => {
  it('turns provider prices into cents without floats', () => {
    expect(moneyTextToMinor('7.45')).toBe(745n);
    expect(moneyTextToMinor('13')).toBe(1300n);
    expect(moneyTextToMinor('0.5')).toBe(50n);
    expect(moneyTextToMinor(' 310.11 ')).toBe(31011n);
    // 0.1 + 0.2 style float errors cannot happen
    expect(moneyTextToMinor('19.99')).toBe(1999n);
  });

  it('refuses anything that is not a plain price', () => {
    for (const bad of ['', '-1.00', '1.234', 'abc', '1,000.00', '1e3', '.5', '5.']) {
      expect(moneyTextToMinor(bad)).toBeNull();
    }
  });
});

describe('chooseRate (SH-T42)', () => {
  it('takes the cheapest rate that fits the zone days', () => {
    const rates = [rate('fast', 2547n, 1), rate('ground', 677n, 2), rate('slow-cheap', 500n, 6)];
    expect(chooseRate(rates, 3)?.rateRef).toBe('ground');
  });

  it('counts a rate on the last day as fitting', () => {
    expect(chooseRate([rate('a', 900n, 1), rate('b', 600n, 3)], 3)?.rateRef).toBe('b');
  });

  it('takes the fastest rate when none fits, cheaper on equal days', () => {
    const rates = [rate('six', 500n, 6), rate('four-dear', 900n, 4), rate('four', 800n, 4)];
    expect(chooseRate(rates, 2)?.rateRef).toBe('four');
  });

  it('never treats a rate without days as fitting', () => {
    const rates = [rate('nodays', 100n, null), rate('late', 900n, 5)];
    expect(chooseRate(rates, 3)?.rateRef).toBe('late');
  });

  it('takes the cheapest when no rate has days', () => {
    expect(chooseRate([rate('b', 900n, null), rate('a', 700n, null)], 3)?.rateRef).toBe('a');
  });

  it('is the same whatever the order of the rates', () => {
    const rates = [rate('y', 600n, 2), rate('x', 600n, 2), rate('z', 600n, 1)];
    expect(chooseRate(rates, 3)?.rateRef).toBe('z');
    expect(chooseRate([...rates].reverse(), 3)?.rateRef).toBe('z');
    expect(chooseRate([rate('y', 600n, 2), rate('x', 600n, 2)], 3)?.rateRef).toBe('x');
  });

  it('gives null without rates', () => {
    expect(chooseRate([], 3)).toBeNull();
  });
});

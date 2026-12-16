import { describe, expect, it } from 'vitest';
import {
  resolveZone,
  shippingZoneFieldsSchema,
  totalWeightG,
  updateShippingPriceRequestSchema,
  zonePrice,
} from './shipping.js';

const base = {
  flatRateMinor: 499,
  freeOverMinor: 5000,
  expectedUpdatedAt: '2026-11-24T12:00:00.000Z',
};
const accepts = (patch: object): boolean =>
  updateShippingPriceRequestSchema.safeParse({ ...base, ...patch }).success;

describe('updateShippingPriceRequestSchema', () => {
  it.each([
    ['base', {}],
    ['flat 0', { flatRateMinor: 0 }],
    ['flat max', { flatRateMinor: 100_000 }],
    ['free-over off', { freeOverMinor: null }],
    ['free-over 1', { freeOverMinor: 1 }],
    ['free-over max', { freeOverMinor: 100_000_000 }],
  ])('accepts %s', (_name, patch) => expect(accepts(patch)).toBe(true));

  it.each([
    ['flat negative', { flatRateMinor: -1 }],
    ['flat over max', { flatRateMinor: 100_001 }],
    ['flat fraction', { flatRateMinor: 4.99 }],
    ['flat text', { flatRateMinor: '499' }],
    ['free-over 0', { freeOverMinor: 0 }],
    ['free-over over max', { freeOverMinor: 100_000_001 }],
    ['free-over left out', { freeOverMinor: undefined }],
    ['bad date', { expectedUpdatedAt: 'yesterday' }],
    ['unknown key', { currency: 'EUR' }],
  ])('rejects %s', (_name, patch) => expect(accepts(patch)).toBe(false));
});

describe('resolveZone', () => {
  const zone = (name: string, states: string[], zipPrefixes: string[], isRest = false) => ({
    name,
    states,
    zipPrefixes,
    isRest,
  });
  const zones = [
    zone('rest', [], [], true),
    zone('texas', ['TX'], []),
    zone('dallas', [], ['750', '751', '752']),
    zone('downtown', [], ['75201']),
    zone('uptown', [], ['7520']),
  ];
  const at = (state: string, postalCode: string) => resolveZone({ state, postalCode }, zones).name;

  it.each([
    ['longest ZIP beginning wins', 'TX', '75201', 'downtown'],
    ['also with ZIP+4', 'TX', '75201-1234', 'downtown'],
    ['next longest', 'TX', '75204', 'uptown'],
    ['ZIP before state', 'TX', '75150', 'dallas'],
    ['state', 'TX', '77001', 'texas'],
    ['rest', 'NY', '10001', 'rest'],
    ['a ZIP beginning only counts at the start', 'NY', '10750', 'rest'],
  ])('%s', (_name, state, zip, expected) => expect(at(state, zip)).toBe(expected));

  it('does not depend on the order of the zones', () => {
    const reversed = [...zones].reverse();
    expect(resolveZone({ state: 'TX', postalCode: '75201' }, reversed).name).toBe('downtown');
    expect(resolveZone({ state: 'TX', postalCode: '77001' }, reversed).name).toBe('texas');
  });

  it('never guesses when the rest zone is missing', () => {
    expect(() => resolveZone({ state: 'NY', postalCode: '10001' }, zones.slice(1))).toThrow();
  });
});

describe('zonePrice', () => {
  // plan/50 section 3.
  const rest = {
    baseFeeMinor: 799n,
    baseWeightG: 1000,
    extraKgMinor: 150n,
    freeOverMinor: 7500n,
  };
  it.each([
    [0, 799n],
    [1000, 799n],
    [1001, 949n],
    [2000, 949n],
    [2001, 1099n],
    [3200, 1249n],
  ])('%i g costs %s', (weightG, fee) =>
    expect(zonePrice(rest, weightG, 4000n)).toEqual({ feeMinor: fee, fullFeeMinor: fee }),
  );

  it('is free from the limit on, and keeps the full fee for the struck-through price', () => {
    expect(zonePrice(rest, 3200, 7499n).feeMinor).toBe(1249n);
    expect(zonePrice(rest, 3200, 7500n)).toEqual({ feeMinor: 0n, fullFeeMinor: 1249n });
    expect(zonePrice({ ...rest, freeOverMinor: null }, 3200, 10_000_000n).feeMinor).toBe(1249n);
  });
});

describe('totalWeightG', () => {
  it('multiplies by quantity and uses the default for a missing or zero weight', () => {
    const lines = [
      { qty: 2, weightG: 300 },
      { qty: 3, weightG: null },
      { qty: 1, weightG: 0 },
    ];
    expect(totalWeightG(lines, 500)).toBe(600 + 1500 + 500);
    expect(totalWeightG([], 500)).toBe(0);
  });
});

describe('shippingZoneFieldsSchema', () => {
  const zone = {
    name: 'Dallas',
    states: ['TX'],
    zipPrefixes: ['750', '75201'],
    delivers: true,
    way: 'own_staff',
    baseFeeMinor: 499,
    baseWeightG: 1000,
    extraKgMinor: 150,
    freeOverMinor: null,
    daysMin: 1,
    daysMax: 3,
  };
  const ok = (patch: object) => shippingZoneFieldsSchema.safeParse({ ...zone, ...patch }).success;

  it('accepts a zone', () => expect(ok({})).toBe(true));
  it.each([
    ['empty name', { name: '  ' }],
    ['unknown state', { states: ['XX'] }],
    ['state twice', { states: ['TX', 'TX'] }],
    ['short ZIP beginning', { zipPrefixes: ['75'] }],
    ['ZIP+4', { zipPrefixes: ['75201-1234'] }],
    ['ZIP beginning twice', { zipPrefixes: ['750', '750'] }],
    ['unknown way', { way: 'drone' }],
    ['fee over max', { baseFeeMinor: 100_001 }],
    ['base weight 0', { baseWeightG: 0 }],
    ['days over max', { daysMax: 61 }],
    ['unknown key', { isRest: true }],
  ])('rejects %s', (_name, patch) => expect(ok(patch)).toBe(false));
});

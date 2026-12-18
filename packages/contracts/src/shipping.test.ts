import { describe, expect, it } from 'vitest';
import {
  createShippingZoneRequestSchema,
  deliverByDate,
  formatDeliverBy,
  resolveZone,
  shippingZoneFieldsSchema,
  totalWeightG,
  updateShippingSettingsRequestSchema,
  updateShippingZoneRequestSchema,
  zonePrice,
} from './shipping.js';

const zoneBase = {
  name: 'Texas',
  states: ['TX'],
  zipPrefixes: [],
  delivers: true,
  baseFeeMinor: 799,
  baseWeightG: 1000,
  extraKgMinor: 150,
  freeOverMinor: 7500,
  daysMin: 2,
  daysMax: 5,
};

describe('createShippingZoneRequestSchema', () => {
  const accepts = (patch: object): boolean =>
    createShippingZoneRequestSchema.safeParse({ ...zoneBase, ...patch }).success;

  it.each([
    ['base', {}],
    ['one day only', { daysMin: 3, daysMax: 3 }],
    ['ZIP beginnings only', { states: [], zipPrefixes: ['750'] }],
    ['never free', { freeOverMinor: null }],
    ['not delivered', { delivers: false }],
    // plan/50 SH4b: the API refuses carrier while the provider is none (CARRIER_NOT_AVAILABLE).
    ['a carrier zone', { way: 'carrier' }],
  ])('accepts %s', (_name, patch) => expect(accepts(patch)).toBe(true));

  it.each([
    ['no area', { states: [] }],
    ['last day before first day', { daysMin: 5, daysMax: 4 }],
    ['fee left out', { baseFeeMinor: undefined }],
    ['free from $0', { freeOverMinor: 0 }],
    ['an unknown way', { way: 'drone' }],
  ])('refuses %s', (_name, patch) => expect(accepts(patch)).toBe(false));
});

describe('updateShippingZoneRequestSchema', () => {
  const expectedUpdatedAt = '2026-12-16T12:00:00.000Z';
  it('leaves the area rule to the API, because the rest zone has none', () => {
    expect(
      updateShippingZoneRequestSchema.safeParse({ ...zoneBase, states: [], expectedUpdatedAt })
        .success,
    ).toBe(true);
    expect(updateShippingZoneRequestSchema.safeParse(zoneBase).success).toBe(false);
  });
});

describe('updateShippingSettingsRequestSchema', () => {
  const base = {
    returnPickupMinor: 499,
    defaultWeightG: 500,
    expectedUpdatedAt: '2026-12-16T12:00:00.000Z',
  };
  it.each([
    ['base', {}, true],
    ['free pickup', { returnPickupMinor: 0 }, true],
    ['weight 0', { defaultWeightG: 0 }, false],
    ['a price over the limit', { returnPickupMinor: 100_001 }, false],
    ['an unknown key', { freeOverMinor: 1 }, false],
  ])('%s', (_name, patch, ok) =>
    expect(updateShippingSettingsRequestSchema.safeParse({ ...base, ...patch }).success).toBe(ok),
  );
});

describe('deliverByDate', () => {
  it('adds handling and zone days, in UTC, over the new year', () => {
    const from = new Date('2026-12-28T23:30:00.000Z');
    expect(deliverByDate(from, 2, 5)).toBe('2027-01-04');
    expect(formatDeliverBy('2026-12-24', 'en')).toBe('Thu, Dec 24');
  });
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

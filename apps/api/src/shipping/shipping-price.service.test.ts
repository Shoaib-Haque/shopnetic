import { describe, expect, it } from 'vitest';
import type { ShippingZone } from '@shopnetic/db';
import { ShippingQuote } from './shipping-price.service.js';

const zone = (patch: Partial<ShippingZone> = {}): ShippingZone => ({
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Rest of USA',
  states: [],
  zipPrefixes: [],
  isRest: true,
  delivers: true,
  way: 'own_staff',
  baseFeeMinor: 799n,
  baseWeightG: 1000,
  extraKgMinor: 150n,
  freeOverMinor: 7500n,
  daysMin: 2,
  daysMax: 5,
  updatedBy: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  archivedAt: null,
  ...patch,
});
const now = new Date('2026-12-17T10:00:00.000Z');

describe('ShippingQuote', () => {
  const quote = new ShippingQuote(
    zone(),
    new Map([
      ['a', 3200],
      ['b', 400],
    ]),
  );

  it('prices each seller part by its own weight and amount (plan/50 section 3)', () => {
    expect(quote.cartView('a', 2000n, 2, now)).toEqual({
      delivers: true,
      feeMinor: 1249,
      fullFeeMinor: 1249,
      deliverBy: '2026-12-24',
    });
    expect(quote.price('a', 8000n)).toEqual({ feeMinor: 0n, fullFeeMinor: 1249n });
    expect(quote.price('b', 2000n).feeMinor).toBe(799n);
  });

  it('charges nothing and promises no day where Shopnetic does not deliver', () => {
    const closed = new ShippingQuote(zone({ delivers: false }), new Map([['a', 3200]]));
    expect(closed.cartView('a', 2000n, 2, now)).toEqual({
      delivers: false,
      feeMinor: 0,
      fullFeeMinor: 0,
      deliverBy: null,
    });
  });
});

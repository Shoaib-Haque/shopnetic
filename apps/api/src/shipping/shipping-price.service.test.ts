import { describe, expect, it, vi } from 'vitest';
import type { ShippingZone } from '@shopnetic/db';
import { ShippingPriceService, ShippingQuote } from './shipping-price.service.js';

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
      freeOverMinor: 7500,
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
      freeOverMinor: null,
    });
  });
});

describe('ShippingPriceService.estimateForPostalCode (plan/54 SR-D13)', () => {
  const service = (zones: ShippingZone[]) =>
    new ShippingPriceService({
      shippingZone: { findMany: vi.fn().mockResolvedValue(zones) },
      platformShipping: { findUniqueOrThrow: vi.fn().mockResolvedValue({ defaultWeightG: 500 }) },
    } as never);
  const rest = zone({ id: 'z-rest', isRest: true, daysMin: 2, daysMax: 5 });
  const alaska = zone({ isRest: false, states: ['AK'], daysMin: 6, daysMax: 10 });

  it('finds a zone set by state from the ZIP code alone', async () => {
    const svc = service([alaska, rest]);
    expect(await svc.estimateForPostalCode('99501')).toMatchObject({
      delivers: true,
      daysMax: 10,
      freeOverMinor: 7500,
    });
    expect(await svc.estimateForPostalCode('10001-1234')).toMatchObject({
      postalCode: '10001',
      delivers: true,
      daysMax: 5,
    });
  });

  it('a ZIP prefix zone wins over a state zone', async () => {
    const anchorage = zone({ isRest: false, zipPrefixes: ['995'], daysMin: 1, daysMax: 3 });
    expect(await service([alaska, anchorage, rest]).estimateForPostalCode('99501')).toMatchObject({
      daysMax: 3,
    });
  });

  it('says so where nothing is delivered: a closed zone, a territory, military mail', async () => {
    const svc = service([{ ...alaska, delivers: false }, rest]);
    for (const zip of ['99501', '00901', '09012'])
      expect(await svc.estimateForPostalCode(zip)).toEqual({
        postalCode: zip,
        delivers: false,
        daysMin: null,
        daysMax: null,
        feeMinor: null,
      });
  });
});

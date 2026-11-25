import { describe, expect, it } from 'vitest';
import { calculateShipping } from './shipping-price.service.js';

describe('calculateShipping', () => {
  const price = { flatRateMinor: 499n, freeOverMinor: 5000n };

  it('charges the flat rate below the free-over amount and nothing from it on', () => {
    expect(calculateShipping(price, 4999n)).toBe(499n);
    expect(calculateShipping(price, 5000n)).toBe(0n);
    expect(calculateShipping(price, 5001n)).toBe(0n);
  });

  it('is never free when free-over is off', () => {
    expect(calculateShipping({ flatRateMinor: 499n, freeOverMinor: null }, 99_999_900n)).toBe(499n);
  });

  it('prices each parcel on its own: two sellers below the amount pay two fees', () => {
    const parcels = [3000n, 3000n].map((items) => calculateShipping(price, items));
    expect(parcels).toEqual([499n, 499n]);
  });
});

import { describe, expect, it } from 'vitest';
import { activeSalePriceMinor, effectivePriceMinor } from './pricing.js';

describe('activeSalePriceMinor', () => {
  const baseNow = new Date('2026-11-18T10:00:00.000Z');

  it('returns null when salePriceMinor is null or undefined', () => {
    expect(activeSalePriceMinor({ salePriceMinor: null }, baseNow)).toBeNull();
    expect(activeSalePriceMinor({ salePriceMinor: undefined }, baseNow)).toBeNull();
  });

  it('returns salePriceMinor when both startsAt and endsAt are missing (indefinite sale)', () => {
    expect(activeSalePriceMinor({ salePriceMinor: 1999 }, baseNow)).toBe(1999);
    expect(activeSalePriceMinor({ salePriceMinor: 1999n }, baseNow)).toBe(1999n);
    expect(
      activeSalePriceMinor({ salePriceMinor: 1999, saleStartsAt: null, saleEndsAt: null }, baseNow),
    ).toBe(1999);
  });

  it('returns null when sale has not started yet', () => {
    const futureDate = new Date('2026-11-18T10:01:00.000Z');
    expect(
      activeSalePriceMinor(
        { salePriceMinor: 1500, saleStartsAt: futureDate, saleEndsAt: null },
        baseNow,
      ),
    ).toBeNull();
    expect(
      activeSalePriceMinor(
        { salePriceMinor: 1500n, saleStartsAt: '2026-11-18T10:01:00.000Z', saleEndsAt: null },
        baseNow,
      ),
    ).toBeNull();
  });

  it('returns null when sale has already ended', () => {
    const pastDate = new Date('2026-11-18T09:59:00.000Z');
    expect(
      activeSalePriceMinor(
        { salePriceMinor: 1500, saleStartsAt: null, saleEndsAt: pastDate },
        baseNow,
      ),
    ).toBeNull();
    expect(
      activeSalePriceMinor(
        { salePriceMinor: 1500n, saleStartsAt: null, saleEndsAt: '2026-11-18T09:59:00.000Z' },
        baseNow,
      ),
    ).toBeNull();
  });

  it('returns salePriceMinor when now is inside the active window', () => {
    const start = new Date('2026-11-18T09:00:00.000Z');
    const end = new Date('2026-11-18T11:00:00.000Z');
    expect(
      activeSalePriceMinor({ salePriceMinor: 1200, saleStartsAt: start, saleEndsAt: end }, baseNow),
    ).toBe(1200);
    expect(
      activeSalePriceMinor(
        {
          salePriceMinor: 1200n,
          saleStartsAt: '2026-11-18T09:00:00.000Z',
          saleEndsAt: '2026-11-18T11:00:00.000Z',
        },
        baseNow,
      ),
    ).toBe(1200n);
  });

  it('includes boundaries: returns salePriceMinor when now equals saleStartsAt or saleEndsAt exactly', () => {
    // Exactly at start
    expect(
      activeSalePriceMinor(
        { salePriceMinor: 999, saleStartsAt: baseNow, saleEndsAt: null },
        baseNow,
      ),
    ).toBe(999);
    expect(
      activeSalePriceMinor(
        { salePriceMinor: 999n, saleStartsAt: baseNow.toISOString(), saleEndsAt: null },
        baseNow,
      ),
    ).toBe(999n);

    // Exactly at end
    expect(
      activeSalePriceMinor(
        { salePriceMinor: 999, saleStartsAt: null, saleEndsAt: baseNow },
        baseNow,
      ),
    ).toBe(999);
    expect(
      activeSalePriceMinor(
        { salePriceMinor: 999n, saleStartsAt: null, saleEndsAt: baseNow.toISOString() },
        baseNow,
      ),
    ).toBe(999n);

    // Both start and end equal now
    expect(
      activeSalePriceMinor(
        { salePriceMinor: 888, saleStartsAt: baseNow, saleEndsAt: baseNow },
        baseNow,
      ),
    ).toBe(888);
  });

  describe('effectivePriceMinor', () => {
    it('returns salePriceMinor when active, otherwise priceMinor', () => {
      const offer = {
        priceMinor: 79999n,
        salePriceMinor: 74999n,
        saleStartsAt: null,
        saleEndsAt: null,
      };
      expect(effectivePriceMinor(offer, baseNow)).toBe(74999n);

      const expiredOffer = {
        priceMinor: 79999n,
        salePriceMinor: 74999n,
        saleStartsAt: null,
        saleEndsAt: new Date('2026-11-18T09:00:00.000Z'),
      };
      expect(effectivePriceMinor(expiredOffer, baseNow)).toBe(79999n);
    });
  });
});

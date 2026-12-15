import { describe, expect, it } from 'vitest';
import { activeSalePriceMinor, effectivePriceMinor, resolveCampaignPricing } from './pricing.js';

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

  describe('resolveCampaignPricing (CM2a)', () => {
    const now = new Date('2026-12-12T12:00:00.000Z');
    const baseEntry = {
      entryId: '0193a000-0000-7000-8000-000000000001',
      campaignId: '0193a000-0000-7000-8000-000000000002',
      campaignName: '12.12 Sale',
      campaignPriceMinor: 1500n,
      fundingBaseMinor: 2000n,
      platformShareBps: 3000,
      dealQty: null,
      perBuyerLimit: null,
      sellerContinue: false,
      allowSellerContinue: true,
      liveFrom: '2026-12-12T00:00:00.000Z',
      liveTo: null,
      endsAt: '2026-12-13T23:59:59.000Z',
    };

    it('matches plan/49 section 3 worked example ($1.50 / $3.50 / $15.00 / commission $1.65)', () => {
      const res = resolveCampaignPricing({
        ownPriceMinor: 2000n,
        volumePriceMinor: null,
        qty: 1,
        entry: baseEntry,
        unitsLeft: null,
        budgetLeftMinor: 500000n,
        buyerBoughtAndHeldCount: 0,
        now,
      });
      expect(res.winner).toBe('campaign');
      expect(res.effectiveUnitPriceMinor).toBe(1500n);
      expect(res.discountMinor).toBe(500n);
      expect(res.platformPartMinor).toBe(150n);
      expect(res.sellerPartMinor).toBe(350n);
      const commissionBase = 2000n - res.sellerPartMinor;
      expect(commissionBase).toBe(1650n);
      expect((commissionBase * 1000n) / 10000n).toBe(165n);
    });

    it('floors P with 3 units and 33.33 % and keeps P + S = D', () => {
      const res = resolveCampaignPricing({
        ownPriceMinor: 1000n,
        volumePriceMinor: null,
        qty: 3,
        entry: {
          ...baseEntry,
          campaignPriceMinor: 700n,
          fundingBaseMinor: 1000n,
          platformShareBps: 3333,
        },
        unitsLeft: null,
        budgetLeftMinor: 10000n,
        buyerBoughtAndHeldCount: 0,
        now,
      });
      // D = (1000 - 700) * 3 = 900; P = floor(900 * 3333 / 10000) = floor(299.97) = 299; S = 601
      expect(res.discountMinor).toBe(900n);
      expect(res.platformPartMinor).toBe(299n);
      expect(res.sellerPartMinor).toBe(601n);
    });

    it('lets own sale price or volume price win when <= C', () => {
      const ownWins = resolveCampaignPricing({
        ownPriceMinor: 1400n,
        volumePriceMinor: null,
        qty: 1,
        entry: baseEntry,
        unitsLeft: null,
        budgetLeftMinor: 10000n,
        buyerBoughtAndHeldCount: 0,
        now,
      });
      expect(ownWins.winner).toBe('own');
      expect(ownWins.effectiveUnitPriceMinor).toBe(1400n);
      expect(ownWins.campaignEntryId).toBeNull();

      const volumeWins = resolveCampaignPricing({
        ownPriceMinor: 2000n,
        volumePriceMinor: 1500n,
        qty: 5,
        entry: baseEntry,
        unitsLeft: null,
        budgetLeftMinor: 10000n,
        buyerBoughtAndHeldCount: 0,
        now,
      });
      expect(volumeWins.winner).toBe('volume');
      expect(volumeWins.effectiveUnitPriceMinor).toBe(1500n);
      expect(volumeWins.campaignEntryId).toBeNull();
    });

    it('caps platform part P at fundingBaseMinor when own price is raised after approval', () => {
      const res = resolveCampaignPricing({
        ownPriceMinor: 2500n,
        volumePriceMinor: null,
        qty: 1,
        entry: baseEntry, // fundingBaseMinor: 2000n
        unitsLeft: null,
        budgetLeftMinor: 10000n,
        buyerBoughtAndHeldCount: 0,
        now,
      });
      expect(res.discountMinor).toBe(1000n);
      expect(res.platformPartMinor).toBe(150n); // P does NOT grow above 150n
      expect(res.sellerPartMinor).toBe(850n);
    });

    it('handles 0 % and 100 % platform share', () => {
      const share0 = resolveCampaignPricing({
        ownPriceMinor: 2000n,
        volumePriceMinor: null,
        qty: 1,
        entry: { ...baseEntry, platformShareBps: 0 },
        unitsLeft: null,
        budgetLeftMinor: null,
        buyerBoughtAndHeldCount: 0,
        now,
      });
      expect(share0.platformPartMinor).toBe(0n);
      expect(share0.sellerPartMinor).toBe(500n);

      const share100 = resolveCampaignPricing({
        ownPriceMinor: 2000n,
        volumePriceMinor: null,
        qty: 1,
        entry: { ...baseEntry, platformShareBps: 10000 },
        unitsLeft: null,
        budgetLeftMinor: 10000n,
        buyerBoughtAndHeldCount: 0,
        now,
      });
      expect(share100.platformPartMinor).toBe(500n);
      expect(share100.sellerPartMinor).toBe(0n);
    });
  });
});

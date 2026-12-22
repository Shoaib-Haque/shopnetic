import { describe, expect, it } from 'vitest';
import { plainTextToDoc } from '@shopnetic/contracts';
import { SensitivityClassificationService } from './sensitivity-classification.service.js';
import { Prisma, type Product as ProductRow } from '@shopnetic/db';

describe('SensitivityClassificationService (plan/32 §6)', () => {
  const service = new SensitivityClassificationService();

  const mockProduct: ProductRow = {
    id: '11111111-1111-1111-1111-111111111111',
    categoryId: '22222222-2222-2222-2222-222222222222',
    brandId: '33333333-3333-3333-3333-333333333333',
    titleI18n: { en: 'Original Tee' },
    descriptionI18n: { en: 'Soft cotton tee' },
    slug: 'original-tee',
    status: 'active',
    basePriceMinor: 2000n, // $20.00
    currency: 'USD',
    spec: { material: 'Cotton' },
    proposedBySellerId: null,
    lastReviewNote: null,
    taxCode: null,
    kind: 'physical',
    ratingAvg: new Prisma.Decimal(0),
    ratingCount: 0,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    deletedAt: null,
  };

  describe('isPriceSpike helper', () => {
    it('returns false for no price change', () => {
      expect(service.isPriceSpike(2000n, 2000)).toBe(false);
      expect(service.isPriceSpike(2000, 2000n)).toBe(false);
    });

    it('returns false for price changes strictly under 30%', () => {
      // 2000 -> 2500 (+25%)
      expect(service.isPriceSpike(2000n, 2500)).toBe(false);
      // 2000 -> 1500 (-25%)
      expect(service.isPriceSpike(2000n, 1500)).toBe(false);
      // 2000 -> 2598 (+29.9%)
      expect(service.isPriceSpike(2000n, 2598)).toBe(false);
    });

    it('returns true for price changes at or above 30%', () => {
      // 2000 -> 2600 (+30.0%)
      expect(service.isPriceSpike(2000n, 2600)).toBe(true);
      // 2000 -> 1400 (-30.0%)
      expect(service.isPriceSpike(2000n, 1400)).toBe(true);
      // 2000 -> 4000 (+100%)
      expect(service.isPriceSpike(2000n, 4000)).toBe(true);
    });

    it('handles null and undefined transitions as spikes', () => {
      expect(service.isPriceSpike(null, 2000)).toBe(true);
      expect(service.isPriceSpike(2000n, null)).toBe(true);
      expect(service.isPriceSpike(undefined, 2000)).toBe(true);
      expect(service.isPriceSpike(2000n, undefined)).toBe(true);
    });
  });

  describe('Product Updates Classification', () => {
    it('classifies title change as Tier 3', () => {
      const result = service.classifyProductUpdate(mockProduct, {
        title: { en: 'Updated Organic Tee' },
      });
      expect(result.maxTier).toBe(3);
      expect(result.requiresReview).toBe(true);
      expect(result.tier3Fields).toEqual(['titleI18n']);
    });

    it('classifies brand change as Tier 3', () => {
      const result = service.classifyProductUpdate(mockProduct, {
        brandId: '44444444-4444-4444-4444-444444444444',
      });
      expect(result.maxTier).toBe(3);
      expect(result.requiresReview).toBe(true);
      expect(result.tier3Fields).toEqual(['brandId']);
    });

    it('classifies slug change as Tier 3', () => {
      const result = service.classifyProductUpdate(mockProduct, {
        slug: 'new-seo-friendly-slug',
      });
      expect(result.maxTier).toBe(3);
      expect(result.requiresReview).toBe(true);
      expect(result.tier3Fields).toEqual(['slug']);
    });

    it('classifies currency change as Tier 3', () => {
      const result = service.classifyProductUpdate(mockProduct, {
        currency: 'EUR',
      });
      expect(result.maxTier).toBe(3);
      expect(result.requiresReview).toBe(true);
      expect(result.tier3Fields).toEqual(['currency']);
    });

    it('classifies price change >= 30% as Tier 3', () => {
      const result = service.classifyProductUpdate(mockProduct, {
        basePriceMinor: 3000, // +50% spike
      });
      expect(result.maxTier).toBe(3);
      expect(result.requiresReview).toBe(true);
      expect(result.tier3Fields).toEqual(['basePriceMinor']);
    });

    it('classifies price change < 30% as Tier 1 (auto-approved)', () => {
      const result = service.classifyProductUpdate(mockProduct, {
        basePriceMinor: 2200, // +10%
      });
      expect(result.maxTier).toBe(1);
      expect(result.requiresReview).toBe(false);
      expect(result.tier1Fields).toEqual(['basePriceMinor']);
      expect(result.tier3Fields).toHaveLength(0);
    });

    it('classifies description change as Tier 2 (async audit log)', () => {
      const result = service.classifyProductUpdate(mockProduct, {
        description: { en: plainTextToDoc('Expanded marketing description with sizing notes') },
      });
      expect(result.maxTier).toBe(2);
      expect(result.requiresReview).toBe(false);
      expect(result.tier2Fields).toEqual(['descriptionI18n']);
    });

    it('classifies spec change as Tier 2 (whole blob)', () => {
      const result = service.classifyProductUpdate(mockProduct, {
        spec: { material: '100% Organic Pima Cotton', weight: '180gsm' },
      });
      expect(result.maxTier).toBe(2);
      expect(result.requiresReview).toBe(false);
      expect(result.tier2Fields).toEqual(['spec']);
    });

    it('classifies multi-field edit containing both Tier 1 and Tier 3 as maxTier 3', () => {
      const result = service.classifyProductUpdate(mockProduct, {
        basePriceMinor: 2100, // +5% -> Tier 1
        spec: { care: 'Machine wash' }, // Tier 2
        title: { en: 'Brand New Title' }, // Tier 3
      });
      expect(result.maxTier).toBe(3);
      expect(result.requiresReview).toBe(true);
      expect(result.tier1Fields).toEqual(['basePriceMinor']);
      expect(result.tier2Fields).toEqual(['spec']);
      expect(result.tier3Fields).toEqual(['titleI18n']);
    });

    it('returns empty changes when values are identical (no-op)', () => {
      const result = service.classifyProductUpdate(mockProduct, {
        title: { en: 'Original Tee' },
        slug: 'original-tee',
        basePriceMinor: 2000,
        currency: 'USD',
      });
      expect(result.changes).toHaveLength(0);
      expect(result.maxTier).toBe(1);
      expect(result.requiresReview).toBe(false);
    });
  });

  describe('Offer Updates Classification', () => {
    const mockOffer = {
      priceMinor: 2500n, // $25.00
      currency: 'USD',
      condition: 'new',
      conditionNotes: 'Brand new in box',
      salePriceMinor: null,
      saleStartsAt: null,
      saleEndsAt: null,
      compareAtMinor: null,
      handlingDays: 2,
      minQty: 1,
      maxQty: 10,
    };

    it('classifies condition change as Tier 3', () => {
      const result = service.classifyOfferUpdate(mockOffer, {
        condition: 'refurbished',
      });
      expect(result.maxTier).toBe(3);
      expect(result.requiresReview).toBe(true);
      expect(result.tier3Fields).toEqual(['condition']);
    });

    it('classifies offer currency change as Tier 3', () => {
      const result = service.classifyOfferUpdate(mockOffer, {
        currency: 'CAD',
      });
      expect(result.maxTier).toBe(3);
      expect(result.requiresReview).toBe(true);
      expect(result.tier3Fields).toEqual(['currency']);
    });

    it('classifies offer price change >= 30% as Tier 3', () => {
      const result = service.classifyOfferUpdate(mockOffer, {
        priceMinor: 4000, // +60%
      });
      expect(result.maxTier).toBe(3);
      expect(result.requiresReview).toBe(true);
      expect(result.tier3Fields).toEqual(['priceMinor']);
    });

    it('classifies conditionNotes change as Tier 2 (Decision 14 split)', () => {
      const result = service.classifyOfferUpdate(mockOffer, {
        conditionNotes: 'Includes original packaging and accessories',
      });
      expect(result.maxTier).toBe(2);
      expect(result.requiresReview).toBe(false);
      expect(result.tier2Fields).toEqual(['conditionNotes']);
    });

    it('classifies routine sale and operational fields as Tier 1', () => {
      const result = service.classifyOfferUpdate(mockOffer, {
        priceMinor: 2600, // +4% (< 30%)
        salePriceMinor: 1999,
        saleStartsAt: '2026-11-15T00:00:00.000Z',
        saleEndsAt: '2026-11-20T00:00:00.000Z',
        compareAtMinor: 2999,
        handlingDays: 1,
        minQty: 2,
        maxQty: 5,
      });
      expect(result.maxTier).toBe(1);
      expect(result.requiresReview).toBe(false);
      expect(result.tier1Fields).toEqual([
        'priceMinor',
        'salePriceMinor',
        'saleStartsAt',
        'saleEndsAt',
        'compareAtMinor',
        'handlingDays',
        'minQty',
        'maxQty',
      ]);
    });
  });

  describe('Stock Updates Classification', () => {
    const mockStock = {
      onHand: 100,
      safetyStock: 10,
      backorder: false,
      restockEta: null,
    };

    it('classifies all inventory stock fields as Tier 1 (auto-approved)', () => {
      const result = service.classifyStockUpdate(mockStock, {
        onHand: 150,
        safetyStock: 15,
        backorder: true,
        restockEta: '2026-12-01T00:00:00.000Z',
      });
      expect(result.maxTier).toBe(1);
      expect(result.requiresReview).toBe(false);
      expect(result.tier1Fields).toEqual(['onHand', 'safetyStock', 'backorder', 'restockEta']);
      expect(result.tier2Fields).toHaveLength(0);
      expect(result.tier3Fields).toHaveLength(0);
    });
  });
});

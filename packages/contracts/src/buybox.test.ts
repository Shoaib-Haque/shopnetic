import { describe, expect, it } from 'vitest';
import { resolveBuybox, type BuyboxCandidateOffer } from './buybox.js';

function makeOffer(overrides: Partial<BuyboxCandidateOffer> = {}): BuyboxCandidateOffer {
  return {
    id: 'offer-1',
    sellerId: 'seller-1',
    priceMinor: 2000n,
    currency: 'USD',
    handlingDays: 2,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    stocks: [{ onHand: 10, reserved: 0, backorder: false }],
    ...overrides,
  };
}

describe('resolveBuybox', () => {
  const approvedSellers = new Set(['seller-1', 'seller-2', 'seller-3']);
  const now = new Date('2026-11-18T12:00:00Z');

  it('returns null winner when no offers exist', () => {
    const res = resolveBuybox({
      offers: [],
      approvedSellerIds: approvedSellers,
      now,
    });
    expect(res.winner).toBeNull();
    expect(res.winningOfferId).toBeNull();
    expect(res.minPriceMinor).toBeNull();
    expect(res.maxPriceMinor).toBeNull();
    expect(res.sellerCount).toBe(0);
  });

  it('excludes offers from unapproved sellers', () => {
    const offerUnapproved = makeOffer({
      id: 'o-bad',
      sellerId: 'unapproved-seller',
      priceMinor: 1000n,
    });
    const offerApproved = makeOffer({ id: 'o-good', sellerId: 'seller-1', priceMinor: 2000n });

    const res = resolveBuybox({
      offers: [offerUnapproved, offerApproved],
      approvedSellerIds: approvedSellers,
      now,
    });

    expect(res.winner?.offer.id).toBe('o-good');
    expect(res.winningPriceMinor).toBe(2000n);
    expect(res.sellerCount).toBe(1);
  });

  it('chooses the lowest effective price among qualifying offers', () => {
    const o1 = makeOffer({ id: 'o1', sellerId: 'seller-1', priceMinor: 2500n });
    const o2 = makeOffer({ id: 'o2', sellerId: 'seller-2', priceMinor: 1999n });
    const o3 = makeOffer({ id: 'o3', sellerId: 'seller-3', priceMinor: 2200n });

    const res = resolveBuybox({
      offers: [o1, o2, o3],
      approvedSellerIds: approvedSellers,
      now,
    });

    expect(res.winner?.offer.id).toBe('o2');
    expect(res.winningPriceMinor).toBe(1999n);
    expect(res.minPriceMinor).toBe(1999n);
    expect(res.maxPriceMinor).toBe(2500n);
    expect(res.sellerCount).toBe(3);
  });

  it('uses active sale price when within sale window', () => {
    const o1 = makeOffer({
      id: 'o1',
      sellerId: 'seller-1',
      priceMinor: 2000n,
      salePriceMinor: 1500n,
      saleStartsAt: new Date('2026-11-01T00:00:00Z'),
      saleEndsAt: new Date('2026-11-30T00:00:00Z'),
    });
    const o2 = makeOffer({ id: 'o2', sellerId: 'seller-2', priceMinor: 1800n });

    const res = resolveBuybox({
      offers: [o1, o2],
      approvedSellerIds: approvedSellers,
      now,
    });

    expect(res.winner?.offer.id).toBe('o1');
    expect(res.winningPriceMinor).toBe(1500n);
    expect(res.minPriceMinor).toBe(1500n);
  });

  it('ignores expired sale price and reverts to regular price (allowing cheaper competitor to win)', () => {
    const o1 = makeOffer({
      id: 'o1',
      sellerId: 'seller-1',
      priceMinor: 2000n,
      salePriceMinor: 1400n,
      saleStartsAt: new Date('2026-10-01T00:00:00Z'),
      saleEndsAt: new Date('2026-10-31T00:00:00Z'), // expired!
    });
    const o2 = makeOffer({ id: 'o2', sellerId: 'seller-2', priceMinor: 1800n });

    const res = resolveBuybox({
      offers: [o1, o2],
      approvedSellerIds: approvedSellers,
      now,
    });

    // o1's regular price is 2000n; o2 at 1800n should win!
    expect(res.winner?.offer.id).toBe('o2');
    expect(res.winningPriceMinor).toBe(1800n);
    expect(res.minPriceMinor).toBe(1800n);
    expect(res.maxPriceMinor).toBe(2000n);
  });

  it('breaks price ties by higher available stock', () => {
    const o1 = makeOffer({
      id: 'o1',
      sellerId: 'seller-1',
      priceMinor: 2000n,
      stocks: [{ onHand: 5, reserved: 0, backorder: false }],
    });
    const o2 = makeOffer({
      id: 'o2',
      sellerId: 'seller-2',
      priceMinor: 2000n,
      stocks: [{ onHand: 50, reserved: 0, backorder: false }],
    });

    const res = resolveBuybox({
      offers: [o1, o2],
      approvedSellerIds: approvedSellers,
      now,
    });

    expect(res.winner?.offer.id).toBe('o2');
  });

  it('breaks stock ties by lower handling days', () => {
    const o1 = makeOffer({
      id: 'o1',
      sellerId: 'seller-1',
      priceMinor: 2000n,
      handlingDays: 4,
      stocks: [{ onHand: 10, reserved: 0, backorder: false }],
    });
    const o2 = makeOffer({
      id: 'o2',
      sellerId: 'seller-2',
      priceMinor: 2000n,
      handlingDays: 1,
      stocks: [{ onHand: 10, reserved: 0, backorder: false }],
    });

    const res = resolveBuybox({
      offers: [o1, o2],
      approvedSellerIds: approvedSellers,
      now,
    });

    expect(res.winner?.offer.id).toBe('o2');
  });

  it('breaks handling days ties by earliest createdAt', () => {
    const o1 = makeOffer({
      id: 'o1',
      sellerId: 'seller-1',
      priceMinor: 2000n,
      handlingDays: 2,
      createdAt: new Date('2026-02-01T00:00:00Z'),
      stocks: [{ onHand: 10, reserved: 0, backorder: false }],
    });
    const o2 = makeOffer({
      id: 'o2',
      sellerId: 'seller-2',
      priceMinor: 2000n,
      handlingDays: 2,
      createdAt: new Date('2026-01-15T00:00:00Z'),
      stocks: [{ onHand: 10, reserved: 0, backorder: false }],
    });

    const res = resolveBuybox({
      offers: [o1, o2],
      approvedSellerIds: approvedSellers,
      now,
    });

    expect(res.winner?.offer.id).toBe('o2');
  });

  it('excludes out of stock offers unless backorders are allowed', () => {
    const o1 = makeOffer({
      id: 'o1',
      sellerId: 'seller-1',
      priceMinor: 1000n,
      stocks: [{ onHand: 5, reserved: 5, backorder: false }], // 0 available, no backorder
    });
    const o2 = makeOffer({
      id: 'o2',
      sellerId: 'seller-2',
      priceMinor: 2000n,
      stocks: [{ onHand: 0, reserved: 0, backorder: true }], // 0 available, backorder allowed
    });

    const res = resolveBuybox({
      offers: [o1, o2],
      approvedSellerIds: approvedSellers,
      now,
    });

    expect(res.winner?.offer.id).toBe('o2');
  });

  it('scopes competition to catalog product currency when present', () => {
    const oUsd = makeOffer({
      id: 'o-usd',
      sellerId: 'seller-1',
      currency: 'USD',
      priceMinor: 2000n,
    });
    const oEur = makeOffer({
      id: 'o-eur',
      sellerId: 'seller-2',
      currency: 'EUR',
      priceMinor: 1500n,
    });

    const res = resolveBuybox({
      offers: [oUsd, oEur],
      approvedSellerIds: approvedSellers,
      productCurrency: 'USD',
      now,
    });

    expect(res.winner?.offer.id).toBe('o-usd');
    expect(res.winningCurrency).toBe('USD');
  });

  it('falls back to the currency with the most qualifying offers when catalog currency has none', () => {
    const oEur1 = makeOffer({
      id: 'o-eur1',
      sellerId: 'seller-1',
      currency: 'EUR',
      priceMinor: 2000n,
    });
    const oEur2 = makeOffer({
      id: 'o-eur2',
      sellerId: 'seller-2',
      currency: 'EUR',
      priceMinor: 1900n,
    });
    const oGbp = makeOffer({
      id: 'o-gbp',
      sellerId: 'seller-3',
      currency: 'GBP',
      priceMinor: 1500n,
    });

    const res = resolveBuybox({
      offers: [oEur1, oEur2, oGbp],
      approvedSellerIds: approvedSellers,
      productCurrency: 'USD', // No USD offers
      now,
    });

    expect(res.winner?.offer.id).toBe('o-eur2');
    expect(res.winningCurrency).toBe('EUR');
  });
});

import { describe, it, expect } from 'vitest';
import {
  computeDealNudges,
  evaluateDeals,
  rewardForUnit,
  type BogoDealForEval,
  type DealLineForEval,
} from './bogo-eval.js';
import {
  computeSpendTierNudges,
  evaluateSessionCoupons,
  type SessionCouponInput,
  type SpendTierForEval,
} from './coupon-eval.js';

const S = 'seller-apex';
const OTHER = 'seller-other';

const TEE = { productId: 'p-tee', title: 'Tee', slug: 'tee' };
const CAP = { productId: 'p-cap', title: 'Cap', slug: 'cap' };
const HAT = { productId: 'p-hat', title: 'Hat', slug: 'hat' };

function line(
  id: string,
  productId: string,
  unitPriceMinor: bigint,
  qty: number,
  over: Partial<DealLineForEval> = {},
): DealLineForEval {
  return { id, sellerId: S, productId, unitPriceMinor, qty, onSale: false, ...over };
}

function deal(over: Partial<BogoDealForEval> = {}): BogoDealForEval {
  return {
    id: 'd-1',
    name: '3 for 2',
    ownerType: 'seller',
    sellerId: S,
    sellerName: 'Apex',
    buyQty: 2,
    getQty: 1,
    rewardKind: 'free',
    percentBps: null,
    amountMinor: null,
    maxSetsPerOrder: null,
    appliesToSaleItems: false,
    budgetMinor: null,
    spentMinor: 0n,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    buyProducts: [TEE],
    getProducts: [TEE],
    ...over,
  };
}

describe('BG3 sets: buy 2 get 1 free on one list', () => {
  it.each([
    [3, 1, 1000n],
    [5, 1, 1000n],
    [6, 2, 2000n],
  ])('%i units give %i set(s) and save %s', (qty, sets, saving) => {
    const res = evaluateDeals([line('l1', TEE.productId, 1000n, qty)], [deal()]);
    expect(res.applied).toHaveLength(1);
    expect(res.applied[0]!.sets).toBe(sets);
    expect(res.totalMinor).toBe(saving);
    expect(res.perLine.get('l1')).toBe(saving);
  });

  it('2 units give no set', () => {
    const res = evaluateDeals([line('l1', TEE.productId, 1000n, 2)], [deal()]);
    expect(res.applied).toEqual([]);
    expect(res.totalMinor).toBe(0n);
  });

  it('max sets per order caps the repeats', () => {
    const res = evaluateDeals(
      [line('l1', TEE.productId, 1000n, 9)],
      [deal({ maxSetsPerOrder: 2 })],
    );
    expect(res.applied[0]!.sets).toBe(2);
    expect(res.totalMinor).toBe(2000n);
  });

  it('rewards the cheapest unit and uses the most expensive units as buys', () => {
    const lines = [
      line('l-a', TEE.productId, 4000n, 1),
      line('l-b', TEE.productId, 1000n, 1),
      line('l-c', TEE.productId, 2500n, 1),
      line('l-d', TEE.productId, 3000n, 1),
    ];
    // buy 1 get 1 on four units: 2 sets; gets = $10 and $25, buys = $40 and $30.
    const res = evaluateDeals(lines, [deal({ buyQty: 1, getQty: 1 })]);
    expect(res.applied[0]!.sets).toBe(2);
    expect(res.totalMinor).toBe(3500n);
    expect(res.perLine.get('l-b')).toBe(1000n);
    expect(res.perLine.get('l-c')).toBe(2500n);
    expect(res.perLine.has('l-a')).toBe(false);
  });

  it('with one set, the buy unit is the most expensive one and the middle unit stays free', () => {
    const lines = [
      line('l-a', TEE.productId, 4000n, 1),
      line('l-b', TEE.productId, 1000n, 1),
      line('l-c', TEE.productId, 2500n, 1),
    ];
    const res = evaluateDeals(lines, [deal({ buyQty: 1, getQty: 1, maxSetsPerOrder: 1 })]);
    expect(res.applied[0]!.usedUnitKeys.sort()).toEqual(['l-a#0', 'l-b#0']);
  });
});

describe('BG3 separate lists', () => {
  it('rewards the cheapest qualifying get unit (CP-D28)', () => {
    const lines = [
      line('l-tee', TEE.productId, 2000n, 1),
      line('l-cap1', CAP.productId, 800n, 1),
      line('l-cap2', CAP.productId, 500n, 1),
    ];
    const res = evaluateDeals(lines, [deal({ buyQty: 1, getQty: 1, getProducts: [CAP] })]);
    expect(res.totalMinor).toBe(500n);
    expect(res.perLine.get('l-cap2')).toBe(500n);
    expect(res.perLine.has('l-cap1')).toBe(false);
  });

  it('a product in both lists is used once; a cheap unit is skipped when it is the only buy', () => {
    // Buy list {tee}, get list {tee, hat}. Taking the $5 tee as the reward leaves no buy unit,
    // so the $20 hat is rewarded and the tee is the buy.
    const lines = [line('l-tee', TEE.productId, 500n, 1), line('l-hat', HAT.productId, 2000n, 1)];
    const res = evaluateDeals(lines, [
      deal({ buyQty: 1, getQty: 1, buyProducts: [TEE], getProducts: [TEE, HAT] }),
    ]);
    expect(res.applied[0]!.sets).toBe(1);
    expect(res.perLine.get('l-hat')).toBe(2000n);
    expect(res.perLine.has('l-tee')).toBe(false);
  });

  it('ignores lines of another seller', () => {
    const lines = [
      line('l-tee', TEE.productId, 2000n, 1),
      line('l-cap', CAP.productId, 500n, 1, { sellerId: OTHER }),
    ];
    const res = evaluateDeals(lines, [deal({ buyQty: 1, getQty: 1, getProducts: [CAP] })]);
    expect(res.applied).toEqual([]);
  });
});

describe('BG4 reward per get unit', () => {
  it('percent floors, fixed is capped at the unit price, free is the unit price', () => {
    expect(
      rewardForUnit({ rewardKind: 'percent', percentBps: 5000, amountMinor: null }, 999n),
    ).toBe(499n);
    expect(
      rewardForUnit({ rewardKind: 'fixed', percentBps: null, amountMinor: 1500n }, 1000n),
    ).toBe(1000n);
    expect(rewardForUnit({ rewardKind: 'fixed', percentBps: null, amountMinor: 300n }, 1000n)).toBe(
      300n,
    );
    expect(rewardForUnit({ rewardKind: 'free', percentBps: null, amountMinor: null }, 1234n)).toBe(
      1234n,
    );
  });

  it('a percent deal saves floor(unit × bps / 10000) per rewarded unit', () => {
    const res = evaluateDeals(
      [line('l1', TEE.productId, 999n, 4)],
      [deal({ buyQty: 1, getQty: 1, rewardKind: 'percent', percentBps: 5000 })],
    );
    expect(res.applied[0]!.sets).toBe(2);
    expect(res.totalMinor).toBe(998n);
  });
});

describe('CP-D6 sale items', () => {
  const onSale = [line('l1', TEE.productId, 1000n, 3, { onSale: true })];
  it('sale units do not count when the flag is off', () => {
    expect(evaluateDeals(onSale, [deal()]).applied).toEqual([]);
  });
  it('sale units count when the flag is on', () => {
    expect(evaluateDeals(onSale, [deal({ appliesToSaleItems: true })]).totalMinor).toBe(1000n);
  });
});

describe('BG5 several deals: greedy, one deal per unit', () => {
  it('two deals compete for the one tee: the bigger saving wins, the other gets nothing', () => {
    const lines = [
      line('l-tee', TEE.productId, 2000n, 1),
      line('l-cap', CAP.productId, 500n, 1),
      line('l-hat', HAT.productId, 1500n, 1),
    ];
    const teeCap = deal({ id: 'd-cap', buyQty: 1, getQty: 1, getProducts: [CAP] });
    const teeHat = deal({
      id: 'd-hat',
      buyQty: 1,
      getQty: 1,
      getProducts: [HAT],
      createdAt: new Date('2026-11-05T00:00:00Z'),
    });
    const res = evaluateDeals(lines, [teeCap, teeHat]);
    expect(res.applied.map((a) => a.deal.id)).toEqual(['d-hat']);
    expect(res.totalMinor).toBe(1500n);
    expect(res.perLine.has('l-cap')).toBe(false);
  });

  it('two tees let both deals apply, each on its own units', () => {
    const lines = [
      line('l-tee', TEE.productId, 2000n, 2),
      line('l-cap', CAP.productId, 500n, 1),
      line('l-hat', HAT.productId, 1500n, 1),
    ];
    const res = evaluateDeals(lines, [
      deal({ id: 'd-cap', buyQty: 1, getQty: 1, getProducts: [CAP] }),
      deal({ id: 'd-hat', buyQty: 1, getQty: 1, getProducts: [HAT] }),
    ]);
    expect(res.applied.map((a) => a.deal.id)).toEqual(['d-hat', 'd-cap']);
    expect(res.totalMinor).toBe(2000n);
  });

  it('equal savings: the older deal wins', () => {
    const lines = [line('l1', TEE.productId, 1000n, 3)];
    const newer = deal({ id: 'd-a', createdAt: new Date('2026-11-09T00:00:00Z') });
    const older = deal({ id: 'd-b', createdAt: new Date('2026-11-01T00:00:00Z') });
    expect(evaluateDeals(lines, [newer, older]).applied[0]!.deal.id).toBe('d-b');
  });
});

describe('BG6 budget at view time', () => {
  const six = [line('l1', TEE.productId, 1000n, 6)];
  it('budget left for one set applies one set', () => {
    const res = evaluateDeals(six, [deal({ budgetMinor: 5000n, spentMinor: 3500n })]);
    expect(res.applied[0]!.sets).toBe(1);
    expect(res.totalMinor).toBe(1000n);
  });
  it('budget left below one set applies nothing', () => {
    expect(evaluateDeals(six, [deal({ budgetMinor: 5000n, spentMinor: 4500n })]).applied).toEqual(
      [],
    );
  });
});

describe('BG7 order: deals, then tiers (threshold after deals), then codes', () => {
  // $105 cart: 2 tees at $47.50 + 1 cap at $10; deal buy 2 tees get 1 cap free saves $10.
  const lines = [line('l-tee', TEE.productId, 4750n, 2), line('l-cap', CAP.productId, 1000n, 1)];
  const sellerDeal = deal({ buyQty: 2, getQty: 1, getProducts: [CAP] });
  const tier: SpendTierForEval = {
    id: 't-1',
    name: 'Spend $100',
    ownerType: 'platform',
    sellerId: null,
    sellerName: null,
    appliesToSaleItems: false,
    budgetMinor: null,
    spentMinor: 0n,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    steps: [{ thresholdMinor: 10_000n, saveMinor: 1500n }],
  };
  const welcome: SessionCouponInput = {
    id: 'c-welcome',
    ownerType: 'platform',
    sellerId: null,
    kind: 'percent',
    percentBps: 1000,
    maxDiscountMinor: null,
    amountMinor: null,
    appliesToSaleItems: false,
    platformSharePct: 100,
    minSpendMinor: 0n,
  };

  it('a $105 cart with a $10 deal does NOT reach a $100 tier; the code works on what is left', () => {
    const res = evaluateSessionCoupons(lines, [welcome], undefined, [tier], [sellerDeal]);
    expect(res.dealDiscountTotalMinor).toBe(1000n);
    expect(res.spendTierDiscountTotalMinor).toBe(0n);
    expect(res.appliedSpendTiers).toEqual([]);
    // Code: 10% of $95.00 left after the deal.
    expect(res.perCoupon[0]!.eligibleMinor).toBe(9500n);
    expect(res.couponDiscountTotalMinor).toBe(950n);
    expect(res.discountTotalMinor).toBe(1950n);
    // Seller deal: the saving sits on the cap line, paid by the seller (BG8).
    expect(res.perLineDeal.get('l-cap')).toBe(1000n);
    expect(res.perLine.get('l-cap')!.sellerDiscountMinor).toBe(1000n);
    expect(res.perSellerDeal.get(S)).toBe(1000n);
  });

  it('the tier nudge also measures after deals', () => {
    const dealEval = evaluateSessionCoupons(lines, [], undefined, [], [sellerDeal]);
    const nudges = computeSpendTierNudges(lines, [tier], dealEval.perLineDeal);
    expect(nudges[0]!.currentMinor).toBe(9500n);
    expect(nudges[0]!.missingMinor).toBe(500n);
  });

  it('a platform deal books the saving as platform discount', () => {
    const res = evaluateSessionCoupons(
      lines,
      [],
      undefined,
      [],
      [{ ...sellerDeal, ownerType: 'platform' }],
    );
    expect(res.perLine.get('l-cap')).toEqual({
      platformDiscountMinor: 1000n,
      sellerDiscountMinor: 0n,
    });
  });

  it('a bigger cart reaches the tier after the deal and all three stack', () => {
    const big = [line('l-tee', TEE.productId, 5500n, 2), line('l-cap', CAP.productId, 1000n, 1)];
    // $120 − $10 deal = $110 ≥ $100 → tier $15; code 10% of $95.00 = $9.50.
    const res = evaluateSessionCoupons(big, [welcome], undefined, [tier], [sellerDeal]);
    expect(res.dealDiscountTotalMinor).toBe(1000n);
    expect(res.spendTierDiscountTotalMinor).toBe(1500n);
    expect(res.couponDiscountTotalMinor).toBe(950n);
    expect(res.discountTotalMinor).toBe(3450n);
  });
});

describe('BG13 nudges', () => {
  it('missing buy unit on one list: add 1 more', () => {
    const n = computeDealNudges([line('l1', TEE.productId, 1000n, 2)], [deal()]);
    expect(n).toHaveLength(1);
    expect(n[0]!.missingBuyQty).toBe(1);
    expect(n[0]!.missingGetQty).toBe(0);
    expect(n[0]!.targetProduct).toEqual(TEE);
    expect(n[0]!.getProductTitle).toBeNull();
  });

  it('after one set, the next set needs 3 more', () => {
    const n = computeDealNudges([line('l1', TEE.productId, 1000n, 3)], [deal()]);
    expect(n[0]!.missingBuyQty).toBe(3);
  });

  it('buys present, get missing: add 1 cap', () => {
    const n = computeDealNudges(
      [line('l1', TEE.productId, 1000n, 2)],
      [deal({ getProducts: [CAP] })],
    );
    expect(n[0]!.missingBuyQty).toBe(0);
    expect(n[0]!.missingGetQty).toBe(1);
    expect(n[0]!.targetProduct).toEqual(CAP);
    expect(n[0]!.getProductTitle).toBe('Cap');
  });

  it('no nudge at max sets, none for an untouched deal, none with no budget left', () => {
    expect(
      computeDealNudges([line('l1', TEE.productId, 1000n, 3)], [deal({ maxSetsPerOrder: 1 })]),
    ).toEqual([]);
    expect(computeDealNudges([line('l1', HAT.productId, 1000n, 3)], [deal()])).toEqual([]);
    expect(
      computeDealNudges(
        [line('l1', TEE.productId, 1000n, 2)],
        [deal({ budgetMinor: 100n, spentMinor: 100n })],
      ),
    ).toEqual([]);
  });

  // Review 2026-12-01: 4 tees + 1 cap, "3 for 2" on tees and "tee + cap at 50% off" (budget $15).
  const PAIR = deal({
    id: 'd-pair',
    name: 'Tee + cap',
    ownerType: 'platform',
    buyQty: 1,
    getQty: 1,
    rewardKind: 'percent',
    percentBps: 5000,
    budgetMinor: 1500n,
    createdAt: new Date('2026-11-02T00:00:00Z'),
    buyProducts: [TEE],
    getProducts: [CAP],
  });
  const reviewCart = (caps: number) => [
    line('l-tee', TEE.productId, 3099n, 4),
    line('l-cap', CAP.productId, 2196n, caps),
  ];

  it('no nudge when the budget left after this cart cannot pay one more set', () => {
    const cart = reviewCart(1);
    const res = evaluateDeals(cart, [deal(), PAIR]);
    expect(res.totalMinor).toBe(3099n + 1098n);
    const n = computeDealNudges(cart, [deal(), PAIR], res.applied);
    expect(n.map((x) => x.deal.id)).toEqual(['d-1']);
  });

  it('no nudge when the budget cannot pay even the first set', () => {
    const cart = [line('l-tee', TEE.productId, 3099n, 1), line('l-cap', CAP.productId, 2196n, 1)];
    const low = { ...PAIR, budgetMinor: 1000n };
    const res = evaluateDeals(cart, [low]);
    expect(res.applied).toEqual([]);
    expect(computeDealNudges(cart, [low], res.applied)).toEqual([]);
  });

  it('counts only units the other deals left free: a set needs a new buy unit too', () => {
    const roomy = { ...PAIR, budgetMinor: null };
    const cart = reviewCart(1);
    const res = evaluateDeals(cart, [deal(), roomy]);
    const n = computeDealNudges(cart, [deal(), roomy], res.applied).find(
      (x) => x.deal.id === 'd-pair',
    );
    // The "3 for 2" deal holds 3 of the 4 tees, so one more set needs a tee and a cap.
    expect(n?.missingBuyQty).toBe(1);
    expect(n?.missingGetQty).toBe(1);
    // Following that nudge really adds the set.
    const after = evaluateDeals(
      [line('l-tee', TEE.productId, 3099n, 5), line('l-cap', CAP.productId, 2196n, 2)],
      [deal(), roomy],
    );
    expect(after.applied.find((a) => a.deal.id === 'd-pair')?.sets).toBe(2);
  });
});

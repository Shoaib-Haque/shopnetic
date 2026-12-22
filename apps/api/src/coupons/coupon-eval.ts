/**
 * Pure evaluation functions for coupon discount calculations (plan/34 T4–T7).
 * No database access; all logic is testable in isolation.
 */
import type {
  CouponOwnerType,
  CouponKind,
  CouponErrorCode,
  SpendTierOwnerType,
} from '@shopnetic/contracts';
import { evaluateDeals, type AppliedDealResult, type BogoDealForEval } from './bogo-eval.js';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface LineForEval {
  id: string;
  sellerId: string;
  /** Needed only for C4 deals (lines without it never match a deal). */
  productId?: string | undefined;
  unitPriceMinor: bigint;
  qty: number;
  onSale: boolean;
  /**
   * plan/51 DG-T9: a digital line has no shipping. It counts for item codes, tiers and deals like
   * any line, but not for free-shipping codes or the shipping fee. Missing means physical.
   */
  digital?: boolean;
}

/** Line value after C4 deals: what spend tiers measure (CP-D32). */
function valueAfterDeals(line: LineForEval, dealByLine?: ReadonlyMap<string, bigint>): bigint {
  const gross = line.unitPriceMinor * BigInt(line.qty);
  const deal = dealByLine?.get(line.id) ?? 0n;
  return gross > deal ? gross - deal : 0n;
}

export interface CouponForEval {
  ownerType: CouponOwnerType;
  sellerId: string | null;
  kind: CouponKind;
  percentBps: number | null;
  maxDiscountMinor: bigint | null;
  amountMinor: bigint | null;
  appliesToSaleItems: boolean;
  platformSharePct: number; // 0–100
}

export interface LineSplit {
  lineId: string;
  discountMinor: bigint;
  platformDiscountMinor: bigint;
  sellerDiscountMinor: bigint;
}

// ─── T4 Eligible amount ───────────────────────────────────────────────────────

/**
 * Returns the total eligible items minor units for the coupon.
 * Platform coupons cover all sellers; seller/co_funded coupons cover only their seller.
 * Sale items are excluded when appliesToSaleItems is false (T4).
 */
export function computeEligibleMinor(lines: LineForEval[], coupon: CouponForEval): bigint {
  let total = 0n;
  for (const line of lines) {
    if (!isLineEligible(line, coupon)) continue;
    total += line.unitPriceMinor * BigInt(line.qty);
  }
  return total;
}

export function isLineEligible(
  line: LineForEval,
  promo: {
    ownerType: CouponOwnerType;
    sellerId: string | null;
    appliesToSaleItems: boolean;
    kind?: string;
  },
): boolean {
  // plan/51 DG-T9: free-shipping codes look at the physical items only.
  if (promo.kind === 'free_shipping' && line.digital === true) return false;
  // Seller filter
  if (promo.ownerType !== 'platform' && line.sellerId !== promo.sellerId) return false;
  // Sale item filter
  if (!promo.appliesToSaleItems && line.onSale) return false;
  return true;
}

// ─── T5 Discount amount ───────────────────────────────────────────────────────

/**
 * Computes total discount in minor units from eligible amount (T5).
 * percent = floor(eligible × bps / 10000), capped by maxDiscountMinor.
 * fixed  = min(amount, eligible). Never exceeds eligible.
 */
export function computeDiscount(params: {
  kind: CouponKind;
  percentBps: number | null;
  maxDiscountMinor: bigint | null;
  amountMinor: bigint | null;
  eligibleMinor: bigint;
}): bigint {
  const { kind, eligibleMinor } = params;
  if (eligibleMinor <= 0n) return 0n;

  if (kind === 'percent') {
    const bps = params.percentBps ?? 0;
    let disc = (eligibleMinor * BigInt(bps)) / 10000n; // floor division
    if (params.maxDiscountMinor !== null && disc > params.maxDiscountMinor) {
      disc = params.maxDiscountMinor;
    }
    return disc > eligibleMinor ? eligibleMinor : disc;
  } else {
    const amount = params.amountMinor ?? 0n;
    return amount > eligibleMinor ? eligibleMinor : amount;
  }
}

// ─── T6 Split over lines (largest-remainder) ─────────────────────────────────

/**
 * Distributes discountMinor proportionally over eligible lines using the
 * largest-remainder method. Ties broken by line id (lexicographic asc).
 * Returns one entry per eligible line, plus funding split (T6).
 */
export function splitDiscountOverLines(
  lines: LineForEval[],
  discountMinor: bigint,
  coupon: CouponForEval,
): LineSplit[] {
  const eligibleLines = lines.filter((l) => isLineEligible(l, coupon));
  if (eligibleLines.length === 0 || discountMinor === 0n) return [];

  const totalEligible = eligibleLines.reduce(
    (acc, l) => acc + l.unitPriceMinor * BigInt(l.qty),
    0n,
  );

  if (totalEligible === 0n) return [];

  // Compute floor shares and remainders
  const SCALE = 1_000_000n; // precision for remainder computation
  const shares: { lineId: string; floor: bigint; remainder: bigint }[] = [];

  for (const line of eligibleLines) {
    const lineValue = line.unitPriceMinor * BigInt(line.qty);
    const exact = discountMinor * lineValue * SCALE; // scaled exact
    const floor = exact / (totalEligible * SCALE);
    const remainder = exact - floor * totalEligible * SCALE;
    shares.push({ lineId: line.id, floor, remainder });
  }

  const floorSum = shares.reduce((s, x) => s + x.floor, 0n);
  let leftover = discountMinor - floorSum;

  // Sort by remainder desc, ties by lineId asc
  shares.sort((a, b) => {
    if (b.remainder !== a.remainder) return b.remainder > a.remainder ? 1 : -1;
    return a.lineId < b.lineId ? -1 : 1;
  });

  // Distribute leftover 1 minor unit at a time
  const result: LineSplit[] = [];
  for (const share of shares) {
    const disc = leftover > 0n ? share.floor + 1n : share.floor;
    if (leftover > 0n) leftover -= 1n;

    const { platformDiscountMinor, sellerDiscountMinor } = splitFunding(disc, coupon);
    result.push({
      lineId: share.lineId,
      discountMinor: disc,
      platformDiscountMinor,
      sellerDiscountMinor,
    });
  }

  return result;
}

/** Funding split: platform part = floor(discount × platformSharePct / 100); seller = rest. */
export function splitFunding(
  discountMinor: bigint,
  coupon: CouponForEval,
): { platformDiscountMinor: bigint; sellerDiscountMinor: bigint } {
  const platformPartMinor = (discountMinor * BigInt(coupon.platformSharePct)) / 100n;
  return {
    platformDiscountMinor: platformPartMinor,
    sellerDiscountMinor: discountMinor - platformPartMinor,
  };
}

// ─── T7 Stacking / slot checks ───────────────────────────────────────────────

export interface AppliedCouponSlot {
  ownerType: CouponOwnerType;
  sellerId: string | null;
  couponId: string;
  kind: CouponKind;
}

/**
 * Returns COUPON_SLOT_TAKEN if the new coupon conflicts with an existing applied coupon,
 * otherwise null.
 * Rules (T7, S2, CP-D17):
 * - Item slots (percent/fixed): at most one platform code and one seller/co_funded per seller.
 * - Free-shipping slots (free_shipping): at most one platform code and one seller code per seller.
 */
export function checkSlot(
  existing: AppliedCouponSlot[],
  newCoupon: {
    ownerType: CouponOwnerType;
    sellerId: string | null;
    couponId: string;
    kind: CouponKind;
  },
): CouponErrorCode | null {
  const newIsShipping = newCoupon.kind === 'free_shipping';
  for (const slot of existing) {
    const slotIsShipping = slot.kind === 'free_shipping';
    if (slotIsShipping !== newIsShipping) continue;
    if (newCoupon.ownerType === 'platform' && slot.ownerType === 'platform') {
      return 'COUPON_SLOT_TAKEN';
    }
    if (
      newCoupon.ownerType !== 'platform' &&
      slot.ownerType !== 'platform' &&
      newCoupon.sellerId === slot.sellerId
    ) {
      return 'COUPON_SLOT_TAKEN';
    }
  }
  return null;
}

// ─── Limit checks ────────────────────────────────────────────────────────────

export interface LimitCheckParams {
  maxRedemptions: number | null;
  maxPerBuyer: number;
  budgetMinor: bigint | null;
  /** Current redemption_count + active claims count. */
  totalClaimsAndRedemptions: number;
  /** This buyer's active claims + redemptions for this coupon. */
  buyerCount: number;
  /** Current spent_minor + active claims discount_minor sum. */
  totalSpentAndClaimedMinor: bigint;
  /** New discount amount being claimed. */
  newDiscountMinor: bigint;
}

/**
 * Returns an error code if any limit would be exceeded, or null if OK.
 */
export function checkLimits(params: LimitCheckParams): CouponErrorCode | null {
  if (params.maxRedemptions !== null && params.totalClaimsAndRedemptions >= params.maxRedemptions) {
    return 'COUPON_LIMIT_REACHED';
  }
  if (params.buyerCount >= params.maxPerBuyer) {
    return 'COUPON_BUYER_LIMIT_REACHED';
  }
  if (
    params.budgetMinor !== null &&
    params.totalSpentAndClaimedMinor + params.newDiscountMinor > params.budgetMinor
  ) {
    return 'COUPON_BUDGET_SPENT';
  }
  return null;
}

// ─── T4–T7 Full session evaluation (shop codes first, then platform) ─────────

export interface SessionCouponInput extends CouponForEval {
  id: string;
  minSpendMinor: bigint;
}

export interface EvaluatedCouponBreakdown {
  couponId: string;
  eligibleMinor: bigint;
  discountMinor: bigint;
  platformPartMinor: bigint;
  sellerPartMinor: bigint;
}

export interface SpendTierStepForEval {
  thresholdMinor: bigint;
  saveMinor: bigint;
}

export interface SpendTierForEval {
  id: string;
  name: string;
  ownerType: SpendTierOwnerType;
  sellerId: string | null;
  sellerName: string | null;
  appliesToSaleItems: boolean;
  budgetMinor: bigint | null;
  spentMinor: bigint;
  createdAt: Date;
  steps: SpendTierStepForEval[];
}

export interface AppliedSpendTierResult {
  tierId: string;
  name: string;
  ownerType: SpendTierOwnerType;
  sellerId: string | null;
  sellerName: string | null;
  thresholdMinor: bigint;
  saveMinor: bigint;
  discountMinor: bigint;
  perSellerMinor: Map<string, bigint>;
  /** plan/51 DG-T2: the same discount per line, so each part takes its own lines' share. */
  perLineMinor: Map<string, bigint>;
}

export interface SpendTierNudgeResult {
  tierId: string;
  name: string;
  ownerType: SpendTierOwnerType;
  sellerId: string | null;
  sellerName: string | null;
  thresholdMinor: bigint;
  currentMinor: bigint;
  missingMinor: bigint;
  saveMinor: bigint;
}

export interface SessionCouponEvaluation {
  discountTotalMinor: bigint;
  couponDiscountTotalMinor: bigint;
  spendTierDiscountTotalMinor: bigint;
  dealDiscountTotalMinor: bigint;
  shippingDiscountTotalMinor: bigint;
  appliedSpendTiers: AppliedSpendTierResult[];
  appliedDeals: AppliedDealResult[];
  /** C4 deal saving per line (part of perLine's platform/seller amounts). */
  perLineDeal: Map<string, bigint>;
  perSellerDeal: Map<string, bigint>;
  perCoupon: EvaluatedCouponBreakdown[];
  perLine: Map<string, { platformDiscountMinor: bigint; sellerDiscountMinor: bigint }>;
  perSeller: Map<string, { platformDiscountMinor: bigint; sellerDiscountMinor: bigint }>;
  perSellerSpendTier: Map<string, bigint>;
  /** plan/51 DG-T2: spend tier saving per line (part of perLine's amounts). */
  perLineSpendTier: Map<string, bigint>;
  perSellerShipping: Map<
    string,
    { platformShippingDiscountMinor: bigint; sellerShippingDiscountMinor: bigint }
  >;
}

/**
 * Largest-remainder allocation of `totalMinor` across items with `weight` (ties by `id` asc).
 * Guarantees sum of returned amounts === totalMinor and each amount <= weight (when totalMinor <= sum(weight)).
 */
function allocateLargestRemainder(
  items: { id: string; weight: bigint }[],
  totalMinor: bigint,
): Map<string, bigint> {
  const out = new Map<string, bigint>();
  if (items.length === 0 || totalMinor <= 0n) {
    for (const item of items) out.set(item.id, 0n);
    return out;
  }
  const totalWeight = items.reduce((s, i) => s + i.weight, 0n);
  if (totalWeight <= 0n) {
    for (const item of items) out.set(item.id, 0n);
    return out;
  }

  const shares = items.map((item) => {
    const prod = totalMinor * item.weight;
    const floor = prod / totalWeight;
    const remainder = prod - floor * totalWeight;
    return { id: item.id, floor, remainder };
  });

  const floorSum = shares.reduce((s, x) => s + x.floor, 0n);
  let leftover = totalMinor - floorSum;

  shares.sort((a, b) => {
    if (b.remainder !== a.remainder) return b.remainder > a.remainder ? 1 : -1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  for (const s of shares) {
    const extra = leftover > 0n ? 1n : 0n;
    if (leftover > 0n) leftover -= 1n;
    out.set(s.id, s.floor + extra);
  }
  return out;
}

function tierBudgetLeft(tier: SpendTierForEval): bigint | null {
  if (tier.budgetMinor === null) return null;
  return tier.budgetMinor > tier.spentMinor ? tier.budgetMinor - tier.spentMinor : 0n;
}

function highestFittingStep(
  tier: SpendTierForEval,
  eligibleBaseMinor: bigint,
): SpendTierStepForEval | null {
  const budgetLeft = tierBudgetLeft(tier);
  const sorted = [...tier.steps].sort((a, b) =>
    b.thresholdMinor > a.thresholdMinor ? 1 : b.thresholdMinor < a.thresholdMinor ? -1 : 0,
  );
  for (const step of sorted) {
    if (eligibleBaseMinor < step.thresholdMinor) continue;
    if (budgetLeft !== null && step.saveMinor > budgetLeft) continue;
    return step;
  }
  return null;
}

function nextUnreachedStep(
  tier: SpendTierForEval,
  eligibleBaseMinor: bigint,
): SpendTierStepForEval | null {
  const budgetLeft = tierBudgetLeft(tier);
  const sorted = [...tier.steps].sort((a, b) =>
    a.thresholdMinor < b.thresholdMinor ? -1 : a.thresholdMinor > b.thresholdMinor ? 1 : 0,
  );
  for (const step of sorted) {
    if (step.thresholdMinor <= eligibleBaseMinor) continue;
    if (budgetLeft !== null && step.saveMinor > budgetLeft) continue;
    return step;
  }
  return null;
}

function compareTierTie(a: SpendTierForEval, b: SpendTierForEval): number {
  const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();
  if (timeDiff !== 0) return timeDiff;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function selectWinningTiers(
  lines: LineForEval[],
  spendTiers: SpendTierForEval[],
  dealByLine?: ReadonlyMap<string, bigint>,
): { tier: SpendTierForEval; step: SpendTierStepForEval }[] {
  const winnersByOwner = new Map<string, { tier: SpendTierForEval; step: SpendTierStepForEval }>();
  for (const tier of spendTiers) {
    const eligibleLines = lines.filter((l) => isLineEligible(l, tier));
    if (eligibleLines.length === 0) continue;
    // CP-D32: the threshold counts covered items after C4 deals.
    const baseMinor = eligibleLines.reduce((s, l) => s + valueAfterDeals(l, dealByLine), 0n);
    const step = highestFittingStep(tier, baseMinor);
    if (!step) continue;

    const ownerKey = tier.ownerType === 'platform' ? 'platform' : `seller:${tier.sellerId ?? ''}`;
    const current = winnersByOwner.get(ownerKey);
    if (!current) {
      winnersByOwner.set(ownerKey, { tier, step });
    } else if (
      step.saveMinor > current.step.saveMinor ||
      (step.saveMinor === current.step.saveMinor && compareTierTie(tier, current.tier) < 0)
    ) {
      winnersByOwner.set(ownerKey, { tier, step });
    }
  }
  const sellerWinners = Array.from(winnersByOwner.values()).filter(
    (w) => w.tier.ownerType === 'seller',
  );
  const platformWinners = Array.from(winnersByOwner.values()).filter(
    (w) => w.tier.ownerType === 'platform',
  );
  return [...sellerWinners, ...platformWinners];
}

/**
 * Pure spend-tier nudge calculation shared by Cart and Checkout (ST4, ST11, CP-D26).
 * Uses covered items at their current unit price after C4 deals (CP-D32), before tiers and codes.
 */
export function computeSpendTierNudges(
  lines: LineForEval[],
  spendTiers: SpendTierForEval[],
  dealByLine?: ReadonlyMap<string, bigint>,
): SpendTierNudgeResult[] {
  if (lines.length === 0 || spendTiers.length === 0) return [];
  const sellerIds = [...new Set(lines.map((l) => l.sellerId))];
  const ownerKeys: ('platform' | `seller:${string}`)[] = [
    ...sellerIds.map((sid): `seller:${string}` => `seller:${sid}`),
    'platform',
  ];

  const nudges: SpendTierNudgeResult[] = [];
  for (const ownerKey of ownerKeys) {
    const isPlatform = ownerKey === 'platform';
    const sellerId = isPlatform ? null : ownerKey.slice('seller:'.length);
    const ownerTiers = spendTiers.filter((t) =>
      isPlatform ? t.ownerType === 'platform' : t.ownerType === 'seller' && t.sellerId === sellerId,
    );
    if (ownerTiers.length === 0) continue;

    // Check if any tier of this owner already matched a step (ST5 winner)
    let matchedWinner: {
      tier: SpendTierForEval;
      step: SpendTierStepForEval;
      baseMinor: bigint;
    } | null = null;

    for (const tier of ownerTiers) {
      const eligibleLines = lines.filter((l) => isLineEligible(l, tier));
      if (eligibleLines.length === 0) continue;
      const baseMinor = eligibleLines.reduce((s, l) => s + valueAfterDeals(l, dealByLine), 0n);
      const step = highestFittingStep(tier, baseMinor);
      if (!step) continue;
      if (
        !matchedWinner ||
        step.saveMinor > matchedWinner.step.saveMinor ||
        (step.saveMinor === matchedWinner.step.saveMinor &&
          compareTierTie(tier, matchedWinner.tier) < 0)
      ) {
        matchedWinner = { tier, step, baseMinor };
      }
    }

    if (matchedWinner) {
      const nextStep = nextUnreachedStep(matchedWinner.tier, matchedWinner.baseMinor);
      if (nextStep) {
        nudges.push({
          tierId: matchedWinner.tier.id,
          name: matchedWinner.tier.name,
          ownerType: matchedWinner.tier.ownerType,
          sellerId: matchedWinner.tier.sellerId,
          sellerName: matchedWinner.tier.sellerName,
          thresholdMinor: nextStep.thresholdMinor,
          currentMinor: matchedWinner.baseMinor,
          missingMinor: nextStep.thresholdMinor - matchedWinner.baseMinor,
          saveMinor: nextStep.saveMinor,
        });
      }
      continue;
    }

    // No step reached yet: pick the tier with smallest missingMinor to its next step
    let bestNudge: {
      tier: SpendTierForEval;
      missing: bigint;
      next: SpendTierStepForEval;
      base: bigint;
    } | null = null;
    for (const tier of ownerTiers) {
      const eligibleLines = lines.filter((l) => isLineEligible(l, tier));
      if (eligibleLines.length === 0) continue;
      const baseMinor = eligibleLines.reduce((s, l) => s + valueAfterDeals(l, dealByLine), 0n);
      const next = nextUnreachedStep(tier, baseMinor);
      if (!next) continue;
      const missing = next.thresholdMinor - baseMinor;
      if (
        !bestNudge ||
        missing < bestNudge.missing ||
        (missing === bestNudge.missing && next.saveMinor > bestNudge.next.saveMinor) ||
        (missing === bestNudge.missing &&
          next.saveMinor === bestNudge.next.saveMinor &&
          compareTierTie(tier, bestNudge.tier) < 0)
      ) {
        bestNudge = { tier, missing, next, base: baseMinor };
      }
    }
    if (bestNudge) {
      nudges.push({
        tierId: bestNudge.tier.id,
        name: bestNudge.tier.name,
        ownerType: bestNudge.tier.ownerType,
        sellerId: bestNudge.tier.sellerId,
        sellerName: bestNudge.tier.sellerName,
        thresholdMinor: bestNudge.next.thresholdMinor,
        currentMinor: bestNudge.base,
        missingMinor: bestNudge.missing,
        saveMinor: bestNudge.next.saveMinor,
      });
    }
  }
  return nudges;
}

/**
 * Evaluates C4 deals (step −1), automatic spend tiers (step 0) and applied coupons in the
 * deterministic BG7 / ST6 / T7 / S3–S5 order:
 * −1. Deals on units (BG3–BG5); the saving sits on the get lines.
 * 0a. Winning seller spend tiers on each seller's covered lines (threshold after deals, CP-D32).
 * 0b. Winning platform spend tier on remaining covered lines.
 * 1. Seller / co_funded item coupons, then platform item coupon on remaining eligible lines.
 * 2. Items after all item discounts -> resolve per-parcel shipping (CP-D19).
 * 3. Seller free-shipping coupons, then platform free-shipping coupon.
 */
export function evaluateSessionCoupons(
  lines: LineForEval[],
  coupons: SessionCouponInput[],
  shippingForItems?:
    | ReadonlyMap<string, bigint>
    | ((discountedItemsBySeller: Map<string, bigint>) => Map<string, bigint>),
  spendTiers: SpendTierForEval[] = [],
  deals: BogoDealForEval[] = [],
): SessionCouponEvaluation {
  const remainingByLine = new Map<string, bigint>();
  const perLine = new Map<string, { platformDiscountMinor: bigint; sellerDiscountMinor: bigint }>();
  const perSeller = new Map<
    string,
    { platformDiscountMinor: bigint; sellerDiscountMinor: bigint }
  >();
  const perSellerSpendTier = new Map<string, bigint>();
  const perSellerShipping = new Map<
    string,
    { platformShippingDiscountMinor: bigint; sellerShippingDiscountMinor: bigint }
  >();

  for (const l of lines) {
    remainingByLine.set(l.id, l.unitPriceMinor * BigInt(l.qty));
    perLine.set(l.id, { platformDiscountMinor: 0n, sellerDiscountMinor: 0n });
    if (!perSeller.has(l.sellerId)) {
      perSeller.set(l.sellerId, { platformDiscountMinor: 0n, sellerDiscountMinor: 0n });
    }
    if (!perSellerSpendTier.has(l.sellerId)) {
      perSellerSpendTier.set(l.sellerId, 0n);
    }
    if (!perSellerShipping.has(l.sellerId)) {
      perSellerShipping.set(l.sellerId, {
        platformShippingDiscountMinor: 0n,
        sellerShippingDiscountMinor: 0n,
      });
    }
  }

  // Step −1: C4 deals (BG7). The deal saving sits on the get lines, in the column of the payer (BG8).
  const dealEval = evaluateDeals(lines, deals);
  const perLineDeal = new Map<string, bigint>();
  const perSellerDeal = new Map<string, bigint>();
  for (const l of lines) perSellerDeal.set(l.sellerId, 0n);
  for (const applied of dealEval.applied) {
    for (const [lineId, lineDisc] of applied.perLine) {
      const line = lines.find((l) => l.id === lineId);
      if (!line || lineDisc <= 0n) continue;
      remainingByLine.set(lineId, (remainingByLine.get(lineId) ?? 0n) - lineDisc);
      perLineDeal.set(lineId, (perLineDeal.get(lineId) ?? 0n) + lineDisc);
      perSellerDeal.set(line.sellerId, (perSellerDeal.get(line.sellerId) ?? 0n) + lineDisc);
      const curLine = perLine.get(lineId)!;
      const curSeller = perSeller.get(line.sellerId)!;
      if (applied.deal.ownerType === 'platform') {
        curLine.platformDiscountMinor += lineDisc;
        curSeller.platformDiscountMinor += lineDisc;
      } else {
        curLine.sellerDiscountMinor += lineDisc;
        curSeller.sellerDiscountMinor += lineDisc;
      }
    }
  }
  const dealDiscountTotalMinor = dealEval.totalMinor;

  // Step 0: Automatic spend tiers (seller tiers first, then platform tier)
  const winningTiers = selectWinningTiers(lines, spendTiers, perLineDeal);
  const appliedSpendTiers: AppliedSpendTierResult[] = [];
  const perLineSpendTier = new Map<string, bigint>();
  let spendTierDiscountTotalMinor = 0n;

  for (const { tier, step } of winningTiers) {
    const eligibleLines = lines.filter((l) => isLineEligible(l, tier));
    const remainingSum = eligibleLines.reduce(
      (sum, l) => sum + (remainingByLine.get(l.id) ?? 0n),
      0n,
    );
    const discountMinor = step.saveMinor > remainingSum ? remainingSum : step.saveMinor;
    if (discountMinor <= 0n) continue;

    const lineDiscounts = allocateLargestRemainder(
      eligibleLines.map((l) => ({ id: l.id, weight: remainingByLine.get(l.id) ?? 0n })),
      discountMinor,
    );
    const perSellerMinor = new Map<string, bigint>();
    const perLineMinor = new Map<string, bigint>();
    for (const l of eligibleLines) {
      const lineDisc = lineDiscounts.get(l.id) ?? 0n;
      if (lineDisc <= 0n) continue;
      perLineMinor.set(l.id, lineDisc);
      perLineSpendTier.set(l.id, (perLineSpendTier.get(l.id) ?? 0n) + lineDisc);
      remainingByLine.set(l.id, (remainingByLine.get(l.id) ?? 0n) - lineDisc);

      const curLine = perLine.get(l.id)!;
      const curSeller = perSeller.get(l.sellerId)!;
      if (tier.ownerType === 'platform') {
        curLine.platformDiscountMinor += lineDisc;
        curSeller.platformDiscountMinor += lineDisc;
      } else {
        curLine.sellerDiscountMinor += lineDisc;
        curSeller.sellerDiscountMinor += lineDisc;
      }
      perSellerSpendTier.set(l.sellerId, (perSellerSpendTier.get(l.sellerId) ?? 0n) + lineDisc);
      perSellerMinor.set(l.sellerId, (perSellerMinor.get(l.sellerId) ?? 0n) + lineDisc);
    }

    spendTierDiscountTotalMinor += discountMinor;
    appliedSpendTiers.push({
      tierId: tier.id,
      name: tier.name,
      ownerType: tier.ownerType,
      sellerId: tier.sellerId,
      sellerName: tier.sellerName,
      thresholdMinor: step.thresholdMinor,
      saveMinor: step.saveMinor,
      discountMinor,
      perSellerMinor,
      perLineMinor,
    });
  }

  const itemCoupons = coupons.filter((c) => c.kind !== 'free_shipping');
  const shopItemCoupons = itemCoupons.filter((c) => c.ownerType !== 'platform');
  const platformItemCoupons = itemCoupons.filter((c) => c.ownerType === 'platform');
  const orderedItemCoupons = [...shopItemCoupons, ...platformItemCoupons];

  const perCoupon: EvaluatedCouponBreakdown[] = [];
  let couponDiscountTotalMinor = 0n;

  for (const coupon of orderedItemCoupons) {
    const eligibleLines = lines.filter((l) => isLineEligible(l, coupon));
    const eligibleMinor = eligibleLines.reduce(
      (sum, l) => sum + (remainingByLine.get(l.id) ?? 0n),
      0n,
    );

    const discountMinor = computeDiscount({
      kind: coupon.kind,
      percentBps: coupon.percentBps,
      maxDiscountMinor: coupon.maxDiscountMinor,
      amountMinor: coupon.amountMinor,
      eligibleMinor,
    });

    const { platformDiscountMinor: platformPartMinor, sellerDiscountMinor: sellerPartMinor } =
      splitFunding(discountMinor, coupon);

    const lineDiscounts = allocateLargestRemainder(
      eligibleLines.map((l) => ({ id: l.id, weight: remainingByLine.get(l.id) ?? 0n })),
      discountMinor,
    );

    // Split platformPartMinor over the lines' discount amounts so line sums equal coupon parts exactly
    const linePlatformDiscounts = allocateLargestRemainder(
      eligibleLines.map((l) => ({ id: l.id, weight: lineDiscounts.get(l.id) ?? 0n })),
      platformPartMinor,
    );

    for (const l of eligibleLines) {
      const lineDisc = lineDiscounts.get(l.id) ?? 0n;
      const linePlat = linePlatformDiscounts.get(l.id) ?? 0n;
      const lineSeller = lineDisc - linePlat;

      remainingByLine.set(l.id, (remainingByLine.get(l.id) ?? 0n) - lineDisc);

      const curLine = perLine.get(l.id)!;
      curLine.platformDiscountMinor += linePlat;
      curLine.sellerDiscountMinor += lineSeller;

      const curSeller = perSeller.get(l.sellerId)!;
      curSeller.platformDiscountMinor += linePlat;
      curSeller.sellerDiscountMinor += lineSeller;
    }

    couponDiscountTotalMinor += discountMinor;
    perCoupon.push({
      couponId: coupon.id,
      eligibleMinor,
      discountMinor,
      platformPartMinor,
      sellerPartMinor,
    });
  }

  const discountTotalMinor =
    dealDiscountTotalMinor + spendTierDiscountTotalMinor + couponDiscountTotalMinor;

  // Step 2 & 3: items after item discounts per seller -> shipping per seller. Physical items only
  // (plan/51 DG-T9): a seller with only digital items has no parcel to price.
  const discountedItemsBySeller = new Map<string, bigint>();
  for (const l of lines) {
    if (l.digital === true) continue;
    discountedItemsBySeller.set(
      l.sellerId,
      (discountedItemsBySeller.get(l.sellerId) ?? 0n) + (remainingByLine.get(l.id) ?? 0n),
    );
  }

  const remainingShippingBySeller = new Map<string, bigint>();
  const resolvedShipping =
    typeof shippingForItems === 'function'
      ? shippingForItems(discountedItemsBySeller)
      : shippingForItems;
  if (resolvedShipping) {
    for (const [sellerId, ship] of resolvedShipping.entries()) {
      remainingShippingBySeller.set(sellerId, ship > 0n ? ship : 0n);
    }
  }

  // Step 5: Free-shipping codes (seller codes first, then platform code)
  const shipCoupons = coupons.filter((c) => c.kind === 'free_shipping');
  const sellerShipCoupons = shipCoupons.filter((c) => c.ownerType !== 'platform');
  const platformShipCoupons = shipCoupons.filter((c) => c.ownerType === 'platform');
  const orderedShipCoupons = [...sellerShipCoupons, ...platformShipCoupons];

  let shippingDiscountTotalMinor = 0n;
  const allSellers = Array.from(perSellerShipping.keys());

  for (const coupon of orderedShipCoupons) {
    const eligibleLines = lines.filter((l) => isLineEligible(l, coupon));
    const eligibleMinor = eligibleLines.reduce(
      (sum, l) => sum + (remainingByLine.get(l.id) ?? 0n),
      0n,
    );

    const coveredSellers =
      coupon.ownerType === 'platform'
        ? allSellers
        : coupon.sellerId && perSellerShipping.has(coupon.sellerId)
          ? [coupon.sellerId]
          : [];

    let couponDiscountMinor = 0n;
    for (const sellerId of coveredSellers) {
      const shipLeft = remainingShippingBySeller.get(sellerId) ?? 0n;
      const parcelDisc =
        coupon.maxDiscountMinor !== null && shipLeft > coupon.maxDiscountMinor
          ? coupon.maxDiscountMinor
          : shipLeft;
      if (parcelDisc <= 0n) continue;
      remainingShippingBySeller.set(sellerId, shipLeft - parcelDisc);
      couponDiscountMinor += parcelDisc;
      const curShip = perSellerShipping.get(sellerId)!;
      if (coupon.ownerType === 'platform') {
        curShip.platformShippingDiscountMinor += parcelDisc;
      } else {
        curShip.sellerShippingDiscountMinor += parcelDisc;
      }
    }

    const platformPartMinor = coupon.ownerType === 'platform' ? couponDiscountMinor : 0n;
    const sellerPartMinor = coupon.ownerType === 'platform' ? 0n : couponDiscountMinor;
    shippingDiscountTotalMinor += couponDiscountMinor;
    perCoupon.push({
      couponId: coupon.id,
      eligibleMinor,
      discountMinor: couponDiscountMinor,
      platformPartMinor,
      sellerPartMinor,
    });
  }

  return {
    discountTotalMinor,
    couponDiscountTotalMinor,
    spendTierDiscountTotalMinor,
    dealDiscountTotalMinor,
    shippingDiscountTotalMinor,
    appliedSpendTiers,
    appliedDeals: dealEval.applied,
    perLineDeal,
    perSellerDeal,
    perCoupon,
    perLine,
    perSeller,
    perSellerSpendTier,
    perLineSpendTier,
    perSellerShipping,
  };
}

/**
 * Pure evaluation functions for coupon discount calculations (plan/34 T4–T7).
 * No database access; all logic is testable in isolation.
 */
import type { CouponOwnerType, CouponKind, CouponErrorCode } from '@shopnetic/contracts';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface LineForEval {
  id: string;
  sellerId: string;
  unitPriceMinor: bigint;
  qty: number;
  onSale: boolean;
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

export function isLineEligible(line: LineForEval, coupon: CouponForEval): boolean {
  // Seller filter
  if (coupon.ownerType !== 'platform' && line.sellerId !== coupon.sellerId) return false;
  // Sale item filter
  if (!coupon.appliesToSaleItems && line.onSale) return false;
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

export interface SessionCouponEvaluation {
  discountTotalMinor: bigint;
  shippingDiscountTotalMinor: bigint;
  perCoupon: EvaluatedCouponBreakdown[];
  perLine: Map<string, { platformDiscountMinor: bigint; sellerDiscountMinor: bigint }>;
  perSeller: Map<string, { platformDiscountMinor: bigint; sellerDiscountMinor: bigint }>;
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

/**
 * Evaluates all applied coupons on a session in deterministic T7 / S3–S5 order:
 * 1. Seller / co_funded item coupons first (each on that seller's eligible lines).
 * 2. Platform item coupon next on what remains of eligible lines.
 * 3. Resolve per-parcel shipping from discounted items per seller (CP-D19).
 * 4. Seller free-shipping coupons on their own parcel, then platform free-shipping coupon on all parcels.
 */
export function evaluateSessionCoupons(
  lines: LineForEval[],
  coupons: SessionCouponInput[],
  shippingForItems?:
    | ReadonlyMap<string, bigint>
    | ((discountedItemsBySeller: Map<string, bigint>) => Map<string, bigint>),
): SessionCouponEvaluation {
  const remainingByLine = new Map<string, bigint>();
  const perLine = new Map<string, { platformDiscountMinor: bigint; sellerDiscountMinor: bigint }>();
  const perSeller = new Map<
    string,
    { platformDiscountMinor: bigint; sellerDiscountMinor: bigint }
  >();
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
    if (!perSellerShipping.has(l.sellerId)) {
      perSellerShipping.set(l.sellerId, {
        platformShippingDiscountMinor: 0n,
        sellerShippingDiscountMinor: 0n,
      });
    }
  }

  const itemCoupons = coupons.filter((c) => c.kind !== 'free_shipping');
  const shopItemCoupons = itemCoupons.filter((c) => c.ownerType !== 'platform');
  const platformItemCoupons = itemCoupons.filter((c) => c.ownerType === 'platform');
  const orderedItemCoupons = [...shopItemCoupons, ...platformItemCoupons];

  const perCoupon: EvaluatedCouponBreakdown[] = [];
  let discountTotalMinor = 0n;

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

    discountTotalMinor += discountMinor;
    perCoupon.push({
      couponId: coupon.id,
      eligibleMinor,
      discountMinor,
      platformPartMinor,
      sellerPartMinor,
    });
  }

  // Step 2 & 3: items after item discounts per seller -> shipping per seller
  const discountedItemsBySeller = new Map<string, bigint>();
  for (const l of lines) {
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
    shippingDiscountTotalMinor,
    perCoupon,
    perLine,
    perSeller,
    perSellerShipping,
  };
}

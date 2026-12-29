import { Injectable, Optional } from '@nestjs/common';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import {
  addressViewSchema,
  COUPON_CODE_REGEX,
  POINTS_EXPIRING_WARN_DAYS,
  normalizeCode,
  type AdminCreateCouponInput,
  type AppliedCouponView,
  type ApplyCouponInput,
  type CouponErrorCode,
  type CouponListQuery,
  type CouponStatus,
  type CouponView,
  type PauseResumeCouponInput,
  type PublicCouponView,
  type SellerCreateCouponInput,
  type AcceptCoFundedCouponInput,
  type UpdateCouponInput,
} from '@shopnetic/contracts';
import type { CheckoutLine, Coupon, Prisma } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import {
  checkLimits,
  checkSlot,
  evaluateSessionCoupons,
  isLineEligible,
  type AppliedCouponSlot,
  type CouponForEval,
  type LineForEval,
  type SessionCouponEvaluation,
  type SessionCouponInput,
  type SpendTierForEval,
} from './coupon-eval.js';
import { loadLiveSpendTiers } from './spend-tier-loader.js';
import { loadLiveDeals } from './bogo-deal-loader.js';
import type { BogoDealForEval } from './bogo-eval.js';
import { applyPoints } from './points-eval.js';
import { pointsExpiringSoon, usablePoints } from '@shopnetic/payments';
import { ownSellerWhere } from '../seller/acting-seller.js';

/** Points part of a session evaluation (plan/34 LP4). */
export interface SessionPoints {
  balance: number;
  requested: number;
  applied: number;
  maxUsable: number;
  perSeller: Map<string, bigint>;
  /** plan/51 DG-T2: points per line, so each seller part takes its own lines' points. */
  perLine: Map<string, bigint>;
  /** EX2: points expiring within 30 days. */
  expiring: { points: number; expiresAt: string } | null;
}

export type SessionEvaluation = SessionCouponEvaluation & { points: SessionPoints | null };

/**
 * LP4: points after codes, deals and tiers. They are a Shopnetic-paid item discount, so they are
 * added to the platform part of each line and seller (shipping was already priced).
 */
function withPoints(
  evaluation: SessionCouponEvaluation,
  lines: readonly CheckoutLine[],
  requested: number,
  balance: number,
  expiring: SessionPoints['expiring'] = null,
): SessionEvaluation {
  const result = applyPoints(
    lines.map((l) => {
      const d = evaluation.perLine.get(l.id);
      const off = (d?.platformDiscountMinor ?? 0n) + (d?.sellerDiscountMinor ?? 0n);
      return { id: l.id, sellerId: l.sellerId, paidMinor: l.unitPriceMinor * BigInt(l.qty) - off };
    }),
    requested,
    balance,
  );
  for (const [lineId, pts] of result.perLine) {
    const d = evaluation.perLine.get(lineId);
    evaluation.perLine.set(lineId, {
      platformDiscountMinor: (d?.platformDiscountMinor ?? 0n) + pts,
      sellerDiscountMinor: d?.sellerDiscountMinor ?? 0n,
    });
  }
  for (const [sellerId, pts] of result.perSeller) {
    const d = evaluation.perSeller.get(sellerId);
    evaluation.perSeller.set(sellerId, {
      platformDiscountMinor: (d?.platformDiscountMinor ?? 0n) + pts,
      sellerDiscountMinor: d?.sellerDiscountMinor ?? 0n,
    });
  }
  evaluation.discountTotalMinor += BigInt(result.applied);
  return {
    ...evaluation,
    points: {
      balance,
      requested,
      applied: result.applied,
      maxUsable: result.maxUsable,
      perSeller: result.perSeller,
      perLine: result.perLine,
      expiring,
    },
  };
}

/** Thrown inside placeOrder tx when a coupon fails re-validation (T11). */
export class CouponInvalidError extends Error {
  constructor(
    readonly couponId: string,
    readonly code: string,
    readonly reason: CouponErrorCode,
  ) {
    super(`Coupon ${code} invalid at placement: ${reason}`);
    this.name = 'CouponInvalidError';
  }
}

function toCouponForEval(c: Coupon): CouponForEval {
  return {
    ownerType: c.ownerType,
    sellerId: c.sellerId,
    kind: c.kind,
    percentBps: c.percentBps,
    maxDiscountMinor: c.maxDiscountMinor,
    amountMinor: c.amountMinor,
    appliesToSaleItems: c.appliesToSaleItems,
    platformSharePct: c.platformSharePct,
  };
}

function toSessionCouponInput(c: Coupon): SessionCouponInput {
  return {
    ...toCouponForEval(c),
    id: c.id,
    minSpendMinor: c.minSpendMinor,
  };
}

function toLineForEval(line: CheckoutLine): LineForEval {
  return {
    id: line.id,
    sellerId: line.sellerId,
    productId: line.productId,
    unitPriceMinor: line.unitPriceMinor,
    qty: line.qty,
    onSale: line.onSale,
    digital: line.kind === 'digital',
  };
}

function effectiveStatus(c: Coupon, now: Date): CouponStatus {
  if (c.status === 'ended' || c.endsAt <= now || c.sellerStoppedAt !== null) {
    return 'ended';
  }
  return c.status;
}

function toCouponView(
  c: Coupon,
  sellerName: string | null = null,
  now: Date = new Date(),
): CouponView {
  return {
    id: c.id,
    ownerType: c.ownerType,
    sellerId: c.sellerId,
    sellerName,
    name: c.name,
    kind: c.kind,
    code: c.code,
    codeNormalized: c.codeNormalized,
    percentBps: c.percentBps,
    maxDiscountMinor: c.maxDiscountMinor !== null ? Number(c.maxDiscountMinor) : null,
    amountMinor: c.amountMinor !== null ? Number(c.amountMinor) : null,
    minSpendMinor: Number(c.minSpendMinor),
    platformSharePct: c.platformSharePct,
    appliesToSaleItems: c.appliesToSaleItems,
    isPublic: c.isPublic,
    status: effectiveStatus(c, now),
    pausedBy: c.pausedBy === 'admin' || c.pausedBy === 'seller' ? c.pausedBy : null,
    maxRedemptions: c.maxRedemptions,
    maxPerBuyer: c.maxPerBuyer,
    budgetMinor: c.budgetMinor !== null ? Number(c.budgetMinor) : null,
    redemptionCount: c.redemptionCount,
    spentMinor: Number(c.spentMinor),
    startsAt: c.startsAt.toISOString(),
    endsAt: c.endsAt.toISOString(),
    sellerAcceptedAt: c.sellerAcceptedAt?.toISOString() ?? null,
    sellerStoppedAt: c.sellerStoppedAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

function validateStatusAndDates(
  coupon: Pick<
    Coupon,
    'status' | 'startsAt' | 'endsAt' | 'ownerType' | 'sellerAcceptedAt' | 'sellerStoppedAt'
  >,
  now: Date,
): CouponErrorCode | null {
  if (coupon.status === 'paused') return 'COUPON_PAUSED';
  if (coupon.status === 'ended') return 'COUPON_ENDED';
  if (coupon.ownerType === 'co_funded') {
    if (coupon.sellerStoppedAt !== null) return 'COUPON_ENDED';
    if (coupon.sellerAcceptedAt === null) return 'COUPON_NOT_ACCEPTED';
  }
  if (now < coupon.startsAt) return 'COUPON_NOT_STARTED';
  if (now >= coupon.endsAt) return 'COUPON_EXPIRED';
  return null;
}

@Injectable()
export class CouponService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly shippingPrices?: ShippingPriceService,
  ) {}

  async sellerOf(
    actor: Actor,
    permission: Permission = Permission.COUPON_SELLER_MANAGE,
  ): Promise<{ id: string; shopName: string }> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: {
        id: true,
        status: true,
        deletedAt: true,
        shop: { select: { displayName: true } },
      },
    });
    if (!seller || seller.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'Seller not found' });
    }
    if (seller.status !== 'approved') {
      throw new AppError('SELLER_NOT_APPROVED', 403, { detail: 'Seller is not approved' });
    }
    assertCan(actor, permission, { sellerId: seller.id });
    return { id: seller.id, shopName: seller.shop?.displayName ?? seller.id };
  }

  async sellerNamesOf(
    sellerIds: readonly (string | null)[],
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Map<string, string>> {
    const ids = [...new Set(sellerIds.filter((x): x is string => x !== null))];
    if (ids.length === 0) return new Map();
    const shops = await db.shop.findMany({
      where: { sellerId: { in: ids } },
      select: { sellerId: true, displayName: true },
    });
    return new Map(shops.map((s) => [s.sellerId, s.displayName]));
  }

  async sellerNameOf(
    sellerId: string | null,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<string | null> {
    if (!sellerId) return null;
    const map = await this.sellerNamesOf([sellerId], db);
    return map.get(sellerId) ?? null;
  }

  // ─── Checkout integration ────────────────────────────────────────────────

  async getActiveClaims(
    sessionId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<AppliedCouponView[]> {
    const db = tx ?? this.prisma;
    const now = new Date();
    const claims = await db.couponClaim.findMany({
      where: { sessionId, expiresAt: { gt: now } },
      include: { coupon: true },
      orderBy: { createdAt: 'asc' },
    });
    return claims.map((claim) => ({
      couponId: claim.couponId,
      code: claim.coupon.code,
      kind: claim.coupon.kind,
      ownerType: claim.coupon.ownerType,
      sellerId: claim.coupon.sellerId,
      discountMinor: Number(claim.discountMinor),
      platformPartMinor: Number(claim.platformPartMinor),
      sellerPartMinor: Number(claim.sellerPartMinor),
    }));
  }

  /**
   * Re-evaluates all active claims on a session against `lines` (in T7 / S3 order).
   * Updates stored claim discount amounts if re-pricing changed them.
   */
  async evaluateForSession(
    lines: CheckoutLine[],
    sessionId: string,
    shippingForItems?:
      | ReadonlyMap<string, bigint>
      | ((discountedItemsBySeller: Map<string, bigint>) => Map<string, bigint>),
    spendTiers?: SpendTierForEval[],
    tx?: Prisma.TransactionClient,
    /** C4 live deals; loaded here when the caller does not pass them (BG7). */
    deals?: BogoDealForEval[],
  ): Promise<SessionEvaluation> {
    const coupons = await this.evaluateCouponsForSession(
      lines,
      sessionId,
      shippingForItems,
      spendTiers,
      tx,
      deals,
    );
    const db = tx ?? this.prisma;
    const session = await db.checkoutSession.findUnique({
      where: { id: sessionId },
      select: { accountId: true, pointsRequested: true },
    });
    if (!session) return { ...coupons, points: null };
    const [balance, soon] = await Promise.all([
      usablePoints(db, session.accountId),
      pointsExpiringSoon(db, session.accountId, POINTS_EXPIRING_WARN_DAYS),
    ]);
    return withPoints(
      coupons,
      lines,
      session.pointsRequested,
      balance,
      soon ? { points: soon.points, expiresAt: soon.expiresAt.toISOString() } : null,
    );
  }

  private async evaluateCouponsForSession(
    lines: CheckoutLine[],
    sessionId: string,
    shippingForItems?:
      | ReadonlyMap<string, bigint>
      | ((discountedItemsBySeller: Map<string, bigint>) => Map<string, bigint>),
    spendTiers?: SpendTierForEval[],
    tx?: Prisma.TransactionClient,
    deals?: BogoDealForEval[],
  ): Promise<SessionCouponEvaluation> {
    const db = tx ?? this.prisma;
    const now = new Date();
    const tiers =
      spendTiers ??
      (await loadLiveSpendTiers(
        this.prisma,
        lines.map((l) => l.sellerId),
        now,
      ));
    const liveDeals =
      deals ??
      (await loadLiveDeals(
        this.prisma,
        lines.map((l) => l.sellerId),
        now,
      ));
    const claims = await db.couponClaim.findMany({
      where: { sessionId, expiresAt: { gt: now } },
      include: { coupon: true },
      orderBy: { createdAt: 'asc' },
    });
    if (claims.length === 0) {
      return evaluateSessionCoupons(
        lines.map(toLineForEval),
        [],
        shippingForItems,
        tiers,
        liveDeals,
      );
    }
    const evalResult = evaluateSessionCoupons(
      lines.map(toLineForEval),
      claims.map((c) => toSessionCouponInput(c.coupon)),
      shippingForItems,
      tiers,
      liveDeals,
    );
    for (const claim of claims) {
      const breakdown = evalResult.perCoupon.find((p) => p.couponId === claim.couponId);
      if (
        breakdown &&
        (breakdown.discountMinor !== claim.discountMinor ||
          breakdown.platformPartMinor !== claim.platformPartMinor ||
          breakdown.sellerPartMinor !== claim.sellerPartMinor)
      ) {
        await db.couponClaim.update({
          where: { id: claim.id },
          data: {
            discountMinor: breakdown.discountMinor,
            platformPartMinor: breakdown.platformPartMinor,
            sellerPartMinor: breakdown.sellerPartMinor,
          },
        });
      }
    }
    return evalResult;
  }

  /**
   * Apply a coupon code to an open checkout session (T10).
   */
  async applyCoupon(accountId: string, sessionId: string, input: ApplyCouponInput): Promise<void> {
    const normalized = normalizeCode(input.code);
    if (!COUPON_CODE_REGEX.test(normalized)) {
      throw new AppError('COUPON_NOT_FOUND', 404, { detail: 'Coupon not found' });
    }

    await this.prisma.$transaction(async (tx) => {
      const session = await tx.checkoutSession.findFirst({
        where: { id: sessionId, accountId, status: 'open' },
        include: { lines: { orderBy: { id: 'asc' } } },
      });
      if (!session) {
        throw new AppError('CHECKOUT_SESSION_NOT_FOUND', 404, {
          detail: 'Open checkout session not found',
        });
      }

      const couponLookup = await tx.coupon.findUnique({
        where: { codeNormalized: normalized },
        select: { id: true },
      });
      if (!couponLookup) {
        throw new AppError('COUPON_NOT_FOUND', 404, { detail: 'Coupon not found' });
      }

      // Lock coupon row so concurrent claims serialize on limits/budget
      await tx.$queryRaw`
        SELECT "id" FROM "promotion"."coupon" WHERE "id" = ${couponLookup.id}::uuid FOR UPDATE
      `;
      const coupon = await tx.coupon.findUniqueOrThrow({ where: { id: couponLookup.id } });
      const now = new Date();

      const statusErr = validateStatusAndDates(coupon, now);
      if (statusErr) {
        throw new AppError(statusErr, 422, { detail: `Coupon unavailable: ${statusErr}` });
      }

      const activeClaims = await tx.couponClaim.findMany({
        where: { sessionId, expiresAt: { gt: now } },
        include: { coupon: true },
        orderBy: { createdAt: 'asc' },
      });

      const slots: AppliedCouponSlot[] = activeClaims.map((c) => ({
        ownerType: c.coupon.ownerType,
        sellerId: c.coupon.sellerId,
        couponId: c.couponId,
        kind: c.coupon.kind,
      }));
      const slotErr = checkSlot(slots, {
        ownerType: coupon.ownerType,
        sellerId: coupon.sellerId,
        couponId: coupon.id,
        kind: coupon.kind,
      });
      if (slotErr) {
        throw new AppError('COUPON_SLOT_TAKEN', 409, {
          detail: 'A coupon for this slot is already applied',
        });
      }

      // Evaluate in T7 / S3 order (item codes first, then shipping, then free-shipping codes)
      const linesForEval = session.lines.map(toLineForEval);
      const allCoupons = [...activeClaims.map((c) => c.coupon), coupon];
      const address = addressViewSchema.safeParse(session.addressSnapshot);
      const shipQuote =
        address.success && this.shippingPrices
          ? await this.shippingPrices.quote(address.data, session.lines)
          : undefined;
      const shippingForItems = shipQuote
        ? (discountedItemsBySeller: Map<string, bigint>): Map<string, bigint> => {
            const out = new Map<string, bigint>();
            for (const [sid, amt] of discountedItemsBySeller.entries()) {
              out.set(sid, shipQuote.price(sid, amt).feeMinor);
            }
            return out;
          }
        : undefined;
      const sellerIds = linesForEval.map((l) => l.sellerId);
      const [liveTiers, liveDeals] = await Promise.all([
        loadLiveSpendTiers(this.prisma, sellerIds, now),
        loadLiveDeals(this.prisma, sellerIds, now),
      ]);
      // Minimum spend counts the items after deals and tiers (BG7).
      const evaluation = evaluateSessionCoupons(
        linesForEval,
        allCoupons.map(toSessionCouponInput),
        shippingForItems,
        liveTiers,
        liveDeals,
      );
      const thisBreakdown = evaluation.perCoupon.find((p) => p.couponId === coupon.id);
      const eligibleLinesCount = linesForEval.filter((l) =>
        isLineEligible(l, toCouponForEval(coupon)),
      ).length;
      const eligibleMinor = thisBreakdown?.eligibleMinor ?? 0n;

      if (eligibleLinesCount === 0 || (eligibleMinor <= 0n && coupon.minSpendMinor === 0n)) {
        throw new AppError('COUPON_NO_ELIGIBLE_ITEMS', 422, {
          detail: 'No eligible items for this coupon',
        });
      }
      if (eligibleMinor < coupon.minSpendMinor) {
        throw new AppError('COUPON_MIN_SPEND', 422, {
          detail: `Minimum spend not met`,
          extra: {
            missingMinor: Number(coupon.minSpendMinor - eligibleMinor),
            minSpendMinor: Number(coupon.minSpendMinor),
          },
        });
      }

      const discountMinor = thisBreakdown?.discountMinor ?? 0n;
      const platformPartMinor = thisBreakdown?.platformPartMinor ?? 0n;
      const sellerPartMinor = thisBreakdown?.sellerPartMinor ?? 0n;

      // Count active claims + non-reversed redemptions
      const [
        claimCount,
        redemptionCount,
        buyerClaimCount,
        buyerRedemptionCount,
        claimedSpent,
        redeemedSpent,
      ] = await Promise.all([
        tx.couponClaim.count({ where: { couponId: coupon.id, expiresAt: { gt: now } } }),
        tx.couponRedemption.count({ where: { couponId: coupon.id, reversedAt: null } }),
        tx.couponClaim.count({
          where: { couponId: coupon.id, accountId, expiresAt: { gt: now } },
        }),
        tx.couponRedemption.count({
          where: { couponId: coupon.id, accountId, reversedAt: null },
        }),
        tx.couponClaim.aggregate({
          where: { couponId: coupon.id, expiresAt: { gt: now } },
          _sum: { discountMinor: true },
        }),
        tx.couponRedemption.aggregate({
          where: { couponId: coupon.id, reversedAt: null },
          _sum: { discountMinor: true },
        }),
      ]);

      const limitError = checkLimits({
        maxRedemptions: coupon.maxRedemptions,
        maxPerBuyer: coupon.maxPerBuyer,
        budgetMinor: coupon.budgetMinor,
        totalClaimsAndRedemptions: claimCount + redemptionCount,
        buyerCount: buyerClaimCount + buyerRedemptionCount,
        totalSpentAndClaimedMinor:
          (claimedSpent._sum.discountMinor ?? 0n) + (redeemedSpent._sum.discountMinor ?? 0n),
        newDiscountMinor: discountMinor,
      });
      if (limitError) {
        throw new AppError(limitError, 422, { detail: `Coupon limit reached: ${limitError}` });
      }

      // If a shop coupon was added after a platform coupon, update the platform claim's amounts too
      for (const existingClaim of activeClaims) {
        const updatedBreakdown = evaluation.perCoupon.find(
          (p) => p.couponId === existingClaim.couponId,
        );
        if (updatedBreakdown) {
          await tx.couponClaim.update({
            where: { id: existingClaim.id },
            data: {
              discountMinor: updatedBreakdown.discountMinor,
              platformPartMinor: updatedBreakdown.platformPartMinor,
              sellerPartMinor: updatedBreakdown.sellerPartMinor,
            },
          });
        }
      }

      const claimExpiresAt = session.holdExpiresAt ?? session.expiresAt;
      await tx.couponClaim.create({
        data: {
          couponId: coupon.id,
          sessionId,
          accountId,
          discountMinor,
          platformPartMinor,
          sellerPartMinor,
          expiresAt: claimExpiresAt,
        },
      });
    });
  }

  async removeCoupon(accountId: string, sessionId: string, codeRaw: string): Promise<void> {
    const normalized = normalizeCode(codeRaw);
    const session = await this.prisma.checkoutSession.findFirst({
      where: { id: sessionId, accountId, status: 'open' },
      include: { lines: { orderBy: { id: 'asc' } } },
    });
    if (!session) {
      throw new AppError('CHECKOUT_SESSION_NOT_FOUND', 404, {
        detail: 'Open checkout session not found',
      });
    }

    const coupon = await this.prisma.coupon.findUnique({ where: { codeNormalized: normalized } });
    if (!coupon) {
      throw new AppError('COUPON_NOT_FOUND', 404, { detail: 'Coupon not found' });
    }

    await this.prisma.couponClaim.deleteMany({
      where: { couponId: coupon.id, sessionId },
    });
  }

  async dropInvalidClaim(sessionId: string, couponId: string): Promise<void> {
    await this.prisma.couponClaim.deleteMany({
      where: { sessionId, couponId },
    });
  }

  async releaseClaims(tx: Prisma.TransactionClient, sessionId: string): Promise<void> {
    await tx.couponClaim.deleteMany({ where: { sessionId } });
  }

  /**
   * Updates only still-active claims on re-hold so expired claims are never resurrected (L6).
   */
  async updateClaimExpiries(
    tx: Prisma.TransactionClient,
    sessionId: string,
    newExpiresAt: Date,
  ): Promise<void> {
    await tx.couponClaim.updateMany({
      where: { sessionId, expiresAt: { gt: new Date() } },
      data: { expiresAt: newExpiresAt },
    });
  }

  /**
   * T11: Inside the placeOrder transaction, lock each used coupon row in deterministic order,
   * re-check status/dates/acceptance/limits/budget, insert coupon_redemption, and update counters.
   */
  async redeemAtPlacement(
    tx: Prisma.TransactionClient,
    sessionId: string,
    orderId: string,
    accountId: string,
    evaluation: SessionCouponEvaluation,
  ): Promise<void> {
    const now = new Date();
    const claims = await tx.couponClaim.findMany({
      where: { sessionId, expiresAt: { gt: now } },
      include: { coupon: true },
      orderBy: { couponId: 'asc' },
    });

    for (const claim of claims) {
      // Idempotent replay: already redeemed for this order
      const existing = await tx.couponRedemption.findUnique({
        where: { couponId_orderId: { couponId: claim.couponId, orderId } },
      });
      if (existing) continue;

      await tx.$queryRaw`
        SELECT "id" FROM "promotion"."coupon" WHERE "id" = ${claim.couponId}::uuid FOR UPDATE
      `;
      const coupon = await tx.coupon.findUniqueOrThrow({ where: { id: claim.couponId } });

      const statusErr = validateStatusAndDates(coupon, now);
      if (statusErr) {
        throw new CouponInvalidError(coupon.id, coupon.code, statusErr);
      }

      const breakdown = evaluation.perCoupon.find((p) => p.couponId === coupon.id);
      const discountMinor = breakdown?.discountMinor ?? claim.discountMinor;
      const platformPartMinor = breakdown?.platformPartMinor ?? claim.platformPartMinor;
      const sellerPartMinor = breakdown?.sellerPartMinor ?? claim.sellerPartMinor;
      const eligibleMinor = breakdown?.eligibleMinor ?? 0n;

      if (eligibleMinor <= 0n && coupon.minSpendMinor === 0n) {
        throw new CouponInvalidError(coupon.id, coupon.code, 'COUPON_NO_ELIGIBLE_ITEMS');
      }
      if (eligibleMinor < coupon.minSpendMinor) {
        throw new CouponInvalidError(coupon.id, coupon.code, 'COUPON_MIN_SPEND');
      }

      // Count other active claims (excluding this session!) + non-reversed redemptions
      const [
        otherClaims,
        totalRedemptions,
        buyerOtherClaims,
        buyerRedemptions,
        otherClaimedSpent,
        redeemedSpent,
      ] = await Promise.all([
        tx.couponClaim.count({
          where: { couponId: coupon.id, expiresAt: { gt: now }, sessionId: { not: sessionId } },
        }),
        tx.couponRedemption.count({ where: { couponId: coupon.id, reversedAt: null } }),
        tx.couponClaim.count({
          where: {
            couponId: coupon.id,
            accountId,
            expiresAt: { gt: now },
            sessionId: { not: sessionId },
          },
        }),
        tx.couponRedemption.count({
          where: { couponId: coupon.id, accountId, reversedAt: null },
        }),
        tx.couponClaim.aggregate({
          where: { couponId: coupon.id, expiresAt: { gt: now }, sessionId: { not: sessionId } },
          _sum: { discountMinor: true },
        }),
        tx.couponRedemption.aggregate({
          where: { couponId: coupon.id, reversedAt: null },
          _sum: { discountMinor: true },
        }),
      ]);

      const limitError = checkLimits({
        maxRedemptions: coupon.maxRedemptions,
        maxPerBuyer: coupon.maxPerBuyer,
        budgetMinor: coupon.budgetMinor,
        totalClaimsAndRedemptions: otherClaims + totalRedemptions,
        buyerCount: buyerOtherClaims + buyerRedemptions,
        totalSpentAndClaimedMinor:
          (otherClaimedSpent._sum.discountMinor ?? 0n) + (redeemedSpent._sum.discountMinor ?? 0n),
        newDiscountMinor: discountMinor,
      });
      if (limitError) {
        throw new CouponInvalidError(coupon.id, coupon.code, limitError);
      }

      await tx.couponRedemption.create({
        data: {
          couponId: coupon.id,
          orderId,
          accountId,
          discountMinor,
          platformPartMinor,
          sellerPartMinor,
        },
      });

      await tx.$executeRaw`
        UPDATE "promotion"."coupon"
        SET "redemption_count" = "redemption_count" + 1,
            "spent_minor"      = "spent_minor" + ${discountMinor}
        WHERE "id" = ${coupon.id}::uuid
      `;
    }

    await tx.couponClaim.deleteMany({ where: { sessionId } });
  }

  // ─── Admin CRUD ──────────────────────────────────────────────────────────

  async createAdminCoupon(
    actor: Actor,
    input: AdminCreateCouponInput,
    meta: RequestMeta = {},
  ): Promise<CouponView> {
    assertCan(actor, Permission.COUPON_MANAGE);

    const normalized = normalizeCode(input.code);
    if (!COUPON_CODE_REGEX.test(normalized)) {
      throw new AppError('VALIDATION_ERROR', 422, {
        detail: 'Code must match ^[A-Z0-9-]{4,32}$ after upper-casing',
        extra: { field: 'code' },
      });
    }

    const existing = await this.prisma.coupon.findUnique({ where: { codeNormalized: normalized } });
    if (existing) {
      throw new AppError('COUPON_CODE_CONFLICT', 409, { detail: 'Coupon code already exists' });
    }

    let sellerName: string | null = null;
    if (input.sellerId) {
      const seller = await this.prisma.seller.findUnique({
        where: { id: input.sellerId },
        select: {
          id: true,
          status: true,
          deletedAt: true,
          shop: { select: { displayName: true } },
        },
      });
      if (!seller || seller.deletedAt !== null) {
        throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'Seller not found' });
      }
      if (seller.status !== 'approved') {
        throw new AppError('SELLER_NOT_APPROVED', 422, { detail: 'Seller is not approved' });
      }
      sellerName = seller.shop?.displayName ?? null;
    }

    if (input.kind === 'free_shipping' && input.ownerType === 'co_funded') {
      throw new AppError('VALIDATION_ERROR', 422, {
        detail: 'co_funded coupons cannot have free_shipping kind',
        extra: { field: 'ownerType' },
      });
    }

    const platformSharePct =
      input.ownerType === 'platform'
        ? 100
        : input.ownerType === 'seller'
          ? 0
          : (input.platformSharePct ?? 50);

    return this.prisma.$transaction(async (tx) => {
      const coupon = await tx.coupon.create({
        data: {
          ownerType: input.ownerType,
          sellerId: input.sellerId ?? null,
          name: input.name,
          kind: input.kind,
          code: input.code.trim(),
          codeNormalized: normalized,
          percentBps: input.kind === 'percent' ? (input.percentBps ?? null) : null,
          maxDiscountMinor:
            (input.kind === 'percent' || input.kind === 'free_shipping') &&
            input.maxDiscountMinor !== undefined
              ? BigInt(input.maxDiscountMinor)
              : null,
          amountMinor:
            input.kind === 'fixed' && input.amountMinor !== undefined
              ? BigInt(input.amountMinor)
              : null,
          minSpendMinor: BigInt(input.minSpendMinor),
          platformSharePct,
          appliesToSaleItems: input.appliesToSaleItems,
          isPublic: input.isPublic,
          maxRedemptions: input.maxRedemptions ?? null,
          maxPerBuyer: input.maxPerBuyer,
          budgetMinor: input.budgetMinor !== undefined ? BigInt(input.budgetMinor) : null,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
        },
      });

      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'coupons.coupon_created',
          targetType: 'coupon',
          targetId: coupon.id,
          after: {
            name: coupon.name,
            code: coupon.codeNormalized,
            ownerType: coupon.ownerType,
            ...(sellerName ? { sellerName } : {}),
            status: coupon.status,
          },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );

      return toCouponView(coupon, sellerName);
    });
  }

  async updateAdminCoupon(
    actor: Actor,
    couponId: string,
    input: UpdateCouponInput,
    meta: RequestMeta = {},
  ): Promise<CouponView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.updateCouponInternal(actor.accountId, null, couponId, input, meta);
  }

  async pauseAdminCoupon(
    actor: Actor,
    couponId: string,
    input: PauseResumeCouponInput = {},
    meta: RequestMeta = {},
  ): Promise<CouponView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.setPausedInternal(actor.accountId, null, couponId, true, input.note, meta);
  }

  async resumeAdminCoupon(
    actor: Actor,
    couponId: string,
    input: PauseResumeCouponInput = {},
    meta: RequestMeta = {},
  ): Promise<CouponView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.setPausedInternal(actor.accountId, null, couponId, false, input.note, meta);
  }

  async listAdminCoupons(
    actor: Actor,
    query: CouponListQuery,
  ): Promise<{
    data: CouponView[];
    meta: { nextCursor: string | null; count: number };
  }> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.listCouponsInternal(query);
  }

  async getAdminCoupon(actor: Actor, couponId: string): Promise<CouponView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    const coupon = await this.prisma.coupon.findUnique({ where: { id: couponId } });
    if (!coupon) throw new AppError('COUPON_NOT_FOUND', 404, { detail: 'Coupon not found' });
    const sellerName = await this.sellerNameOf(coupon.sellerId);
    return toCouponView(coupon, sellerName);
  }

  // ─── Seller CRUD ─────────────────────────────────────────────────────────

  async listSellerCoupons(
    actor: Actor,
    query: CouponListQuery,
  ): Promise<{
    data: CouponView[];
    meta: { nextCursor: string | null; count: number };
  }> {
    const seller = await this.sellerOf(actor);
    // M4: own coupons list returns ownerType = 'seller' only
    return this.listCouponsInternal({ ...query, ownerType: 'seller' }, seller.id);
  }

  async listSellerCoFundedOffers(
    actor: Actor,
    query: CouponListQuery,
  ): Promise<{
    data: CouponView[];
    meta: { nextCursor: string | null; count: number };
  }> {
    const seller = await this.sellerOf(actor);
    return this.listCouponsInternal({ ...query, ownerType: 'co_funded' }, seller.id);
  }

  async createSellerCoupon(
    actor: Actor,
    input: SellerCreateCouponInput,
    meta: RequestMeta = {},
  ): Promise<CouponView> {
    const seller = await this.sellerOf(actor);

    const normalized = normalizeCode(input.code);
    if (!COUPON_CODE_REGEX.test(normalized)) {
      throw new AppError('VALIDATION_ERROR', 422, {
        detail: 'Code must match ^[A-Z0-9-]{4,32}$ after upper-casing',
        extra: { field: 'code' },
      });
    }
    const existing = await this.prisma.coupon.findUnique({ where: { codeNormalized: normalized } });
    if (existing)
      throw new AppError('COUPON_CODE_CONFLICT', 409, { detail: 'Code already exists' });

    return this.prisma.$transaction(async (tx) => {
      const coupon = await tx.coupon.create({
        data: {
          ownerType: 'seller',
          sellerId: seller.id,
          name: input.name,
          kind: input.kind,
          code: input.code.trim(),
          codeNormalized: normalized,
          percentBps: input.kind === 'percent' ? (input.percentBps ?? null) : null,
          maxDiscountMinor:
            (input.kind === 'percent' || input.kind === 'free_shipping') &&
            input.maxDiscountMinor !== undefined
              ? BigInt(input.maxDiscountMinor)
              : null,
          amountMinor:
            input.kind === 'fixed' && input.amountMinor !== undefined
              ? BigInt(input.amountMinor)
              : null,
          minSpendMinor: BigInt(input.minSpendMinor),
          platformSharePct: 0,
          appliesToSaleItems: input.appliesToSaleItems,
          isPublic: input.isPublic,
          maxRedemptions: input.maxRedemptions ?? null,
          maxPerBuyer: input.maxPerBuyer,
          budgetMinor: input.budgetMinor !== undefined ? BigInt(input.budgetMinor) : null,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
        },
      });

      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'coupons.coupon_created',
          targetType: 'coupon',
          targetId: coupon.id,
          after: {
            name: coupon.name,
            code: coupon.codeNormalized,
            ownerType: coupon.ownerType,
            sellerName: seller.shopName,
            status: coupon.status,
          },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );

      return toCouponView(coupon, seller.shopName);
    });
  }

  async updateSellerCoupon(
    actor: Actor,
    couponId: string,
    input: UpdateCouponInput,
    meta: RequestMeta = {},
  ): Promise<CouponView> {
    const seller = await this.sellerOf(actor);
    return this.updateCouponInternal(actor.accountId, seller.id, couponId, input, meta);
  }

  async pauseSellerCoupon(
    actor: Actor,
    couponId: string,
    input: PauseResumeCouponInput = {},
    meta: RequestMeta = {},
  ): Promise<CouponView> {
    const seller = await this.sellerOf(actor);
    return this.setPausedInternal(actor.accountId, seller.id, couponId, true, input.note, meta);
  }

  async resumeSellerCoupon(
    actor: Actor,
    couponId: string,
    input: PauseResumeCouponInput = {},
    meta: RequestMeta = {},
  ): Promise<CouponView> {
    const seller = await this.sellerOf(actor);
    return this.setPausedInternal(actor.accountId, seller.id, couponId, false, input.note, meta);
  }

  async acceptCoFundedCoupon(
    actor: Actor,
    couponId: string,
    input: AcceptCoFundedCouponInput,
    meta: RequestMeta = {},
  ): Promise<CouponView> {
    const seller = await this.sellerOf(actor);
    return this.prisma.$transaction(async (tx) => {
      // Orders count up on this row without changing its version: read it under the lock.
      await tx.$queryRaw`SELECT "id" FROM "promotion"."coupon" WHERE "id" = ${couponId}::uuid FOR UPDATE`;
      const coupon = await tx.coupon.findUnique({ where: { id: couponId } });
      if (!coupon) throw new AppError('COUPON_NOT_FOUND', 404, { detail: 'Coupon not found' });
      if (coupon.ownerType !== 'co_funded' || coupon.sellerId !== seller.id) {
        throw new AppError('FORBIDDEN', 403, { detail: 'Not a co-funded offer for this seller' });
      }
      if (coupon.sellerAcceptedAt) {
        throw new AppError('VALIDATION_ERROR', 422, { detail: 'Coupon already accepted' });
      }
      // The seller agrees to pay a share: only to the terms they read, not to a later edit.
      if (coupon.updatedAt.toISOString() !== input.expectedUpdatedAt) {
        throw AppError.conflict('CONFLICT', 'The offer changed, read the new terms first');
      }
      const updated = await tx.coupon.update({
        where: { id: couponId },
        data: { sellerAcceptedAt: new Date() },
      });
      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'coupons.coupon_accepted',
          targetType: 'coupon',
          targetId: couponId,
          before: {
            name: coupon.name,
            code: coupon.codeNormalized,
            sellerName: seller.shopName,
            accepted: false,
          },
          after: {
            name: updated.name,
            code: updated.codeNormalized,
            sellerName: seller.shopName,
            accepted: true,
          },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return toCouponView(updated, seller.shopName);
    });
  }

  async stopCoFundedCoupon(
    actor: Actor,
    couponId: string,
    meta: RequestMeta = {},
  ): Promise<CouponView> {
    const seller = await this.sellerOf(actor);
    return this.prisma.$transaction(async (tx) => {
      // Orders count up on this row without changing its version: read it under the lock.
      await tx.$queryRaw`SELECT "id" FROM "promotion"."coupon" WHERE "id" = ${couponId}::uuid FOR UPDATE`;
      const coupon = await tx.coupon.findUnique({ where: { id: couponId } });
      if (!coupon) throw new AppError('COUPON_NOT_FOUND', 404, { detail: 'Coupon not found' });
      if (coupon.ownerType !== 'co_funded' || coupon.sellerId !== seller.id) {
        throw new AppError('FORBIDDEN', 403, { detail: 'Not a co-funded offer for this seller' });
      }
      if (coupon.sellerStoppedAt) {
        throw new AppError('VALIDATION_ERROR', 422, { detail: 'Coupon already stopped' });
      }
      const updated = await tx.coupon.update({
        where: { id: couponId },
        data: { sellerStoppedAt: new Date() },
      });
      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'coupons.coupon_stopped',
          targetType: 'coupon',
          targetId: couponId,
          before: {
            name: coupon.name,
            code: coupon.codeNormalized,
            sellerName: seller.shopName,
            stopped: false,
          },
          after: {
            name: updated.name,
            code: updated.codeNormalized,
            sellerName: seller.shopName,
            stopped: true,
          },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return toCouponView(updated, seller.shopName);
    });
  }

  // ─── Shared helpers ──────────────────────────────────────────────────────

  private async setPausedInternal(
    actorAccountId: string,
    requiredSellerId: string | null,
    couponId: string,
    pause: boolean,
    note: string | undefined,
    meta: RequestMeta,
  ): Promise<CouponView> {
    return this.prisma.$transaction(async (tx) => {
      // Orders count up on this row without changing its version: read it under the lock.
      await tx.$queryRaw`SELECT "id" FROM "promotion"."coupon" WHERE "id" = ${couponId}::uuid FOR UPDATE`;
      const coupon = await tx.coupon.findUnique({ where: { id: couponId } });
      if (!coupon) throw new AppError('COUPON_NOT_FOUND', 404, { detail: 'Coupon not found' });
      if (requiredSellerId !== null) {
        if (coupon.sellerId !== requiredSellerId || coupon.ownerType !== 'seller') {
          throw new AppError('FORBIDDEN', 403, {
            detail: 'You can only manage your own seller coupons',
          });
        }
      }
      const expectedFrom = pause ? 'active' : 'paused';
      const nextStatus = pause ? 'paused' : 'active';
      const now = new Date();
      if (!pause) {
        if (coupon.endsAt <= now || coupon.sellerStoppedAt !== null) {
          throw new AppError('COUPON_ENDED', 422, { detail: 'Ended coupon cannot be resumed' });
        }
        if (requiredSellerId !== null && coupon.pausedBy === 'admin') {
          throw new AppError('COUPON_PAUSED_BY_ADMIN', 403, {
            detail: 'Coupon was paused by an admin and cannot be resumed by seller',
          });
        }
      }
      if (coupon.status !== expectedFrom) {
        throw new AppError('VALIDATION_ERROR', 422, {
          detail: `Coupon must be ${expectedFrom} to ${pause ? 'pause' : 'resume'}`,
        });
      }
      const nextPausedBy = pause ? (requiredSellerId === null ? 'admin' : 'seller') : null;
      const updated = await tx.coupon.update({
        where: { id: couponId },
        data: { status: nextStatus, pausedBy: nextPausedBy },
      });
      const sellerName = await this.sellerNameOf(coupon.sellerId, tx);
      await this.audit.record(
        {
          actorAccountId,
          action: pause ? 'coupons.coupon_paused' : 'coupons.coupon_resumed',
          targetType: 'coupon',
          targetId: couponId,
          before: {
            name: coupon.name,
            code: coupon.codeNormalized,
            ...(sellerName ? { sellerName } : {}),
            status: coupon.status,
          },
          after: {
            name: updated.name,
            code: updated.codeNormalized,
            ...(sellerName ? { sellerName } : {}),
            status: updated.status,
            ...(note ? { note } : {}),
          },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return toCouponView(updated, sellerName);
    });
  }

  private async listCouponsInternal(
    query: CouponListQuery,
    sellerId?: string,
  ): Promise<{ data: CouponView[]; meta: { nextCursor: string | null; count: number } }> {
    const now = new Date();
    const statusFilter: Prisma.CouponWhereInput =
      query.status === 'active'
        ? { status: 'active', endsAt: { gt: now }, sellerStoppedAt: null }
        : query.status === 'paused'
          ? { status: 'paused', endsAt: { gt: now }, sellerStoppedAt: null }
          : query.status === 'ended'
            ? {
                OR: [
                  { status: 'ended' },
                  { endsAt: { lte: now } },
                  { sellerStoppedAt: { not: null } },
                ],
              }
            : {};

    const searchFilter: Prisma.CouponWhereInput =
      query.q && query.q.length > 0
        ? {
            OR: [
              { codeNormalized: { contains: query.q.toUpperCase(), mode: 'insensitive' } },
              { name: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {};

    let cursorFilter: Prisma.CouponWhereInput = {};
    if (query.cursor) {
      const anchor = await this.prisma.coupon.findUnique({
        where: { id: query.cursor },
        select: { createdAt: true, id: true },
      });
      if (anchor) {
        cursorFilter = {
          OR: [
            { createdAt: { lt: anchor.createdAt } },
            { createdAt: anchor.createdAt, id: { lt: anchor.id } },
          ],
        };
      }
    }

    const baseWhere: Prisma.CouponWhereInput = {
      ...(query.ownerType ? { ownerType: query.ownerType } : {}),
      ...(sellerId ? { sellerId } : {}),
      AND: [statusFilter, searchFilter],
    };

    const pageWhere: Prisma.CouponWhereInput = {
      ...baseWhere,
      AND: [statusFilter, searchFilter, cursorFilter],
    };

    const [coupons, count] = await Promise.all([
      this.prisma.coupon.findMany({
        where: pageWhere,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      }),
      this.prisma.coupon.count({ where: baseWhere }),
    ]);

    const hasMore = coupons.length > query.limit;
    const data = hasMore ? coupons.slice(0, query.limit) : coupons;
    const nextCursor = hasMore ? (data[data.length - 1]?.id ?? null) : null;
    const sellerNames = await this.sellerNamesOf(data.map((c) => c.sellerId));

    return {
      data: data.map((c) =>
        toCouponView(c, c.sellerId ? (sellerNames.get(c.sellerId) ?? null) : null, now),
      ),
      meta: { nextCursor, count },
    };
  }

  private async updateCouponInternal(
    actorAccountId: string,
    requiredSellerId: string | null,
    couponId: string,
    input: UpdateCouponInput,
    meta: RequestMeta,
  ): Promise<CouponView> {
    return this.prisma.$transaction(async (tx) => {
      // Orders count up on this row without changing its version: read it under the lock.
      await tx.$queryRaw`SELECT "id" FROM "promotion"."coupon" WHERE "id" = ${couponId}::uuid FOR UPDATE`;
      const coupon = await tx.coupon.findUnique({ where: { id: couponId } });
      if (!coupon) throw new AppError('COUPON_NOT_FOUND', 404, { detail: 'Coupon not found' });

      if (requiredSellerId !== null) {
        if (coupon.sellerId !== requiredSellerId || coupon.ownerType !== 'seller') {
          throw new AppError('FORBIDDEN', 403, {
            detail: 'You can only update your own seller coupons',
          });
        }
      }

      if (coupon.updatedAt.toISOString() !== input.expectedUpdatedAt) {
        throw AppError.conflict('CONFLICT', 'Coupon was modified by another request');
      }

      const hasActivity =
        coupon.redemptionCount > 0 ||
        (await tx.couponClaim.count({ where: { couponId: coupon.id } })) > 0 ||
        (await tx.couponRedemption.count({ where: { couponId: coupon.id } })) > 0;
      const isAcceptedCoFunded =
        coupon.ownerType === 'co_funded' && coupon.sellerAcceptedAt !== null;

      if (hasActivity || isAcceptedCoFunded) {
        const restrictedFields: (keyof UpdateCouponInput)[] = [
          'code',
          'kind',
          'percentBps',
          'maxDiscountMinor',
          'amountMinor',
          'minSpendMinor',
          'appliesToSaleItems',
          'startsAt',
          'platformSharePct',
        ];
        for (const field of restrictedFields) {
          if (input[field] !== undefined) {
            throw new AppError('VALIDATION_ERROR', 422, {
              detail: `Field '${field}' cannot be changed after coupon is used or accepted`,
              extra: { field },
            });
          }
        }
        if (input.endsAt !== undefined && new Date(input.endsAt) < coupon.endsAt) {
          throw new AppError('VALIDATION_ERROR', 422, {
            detail: 'endsAt can only be moved later',
            extra: { field: 'endsAt' },
          });
        }
        if (input.maxPerBuyer !== undefined && input.maxPerBuyer < coupon.maxPerBuyer) {
          throw new AppError('VALIDATION_ERROR', 422, {
            detail: 'maxPerBuyer can only be raised',
            extra: { field: 'maxPerBuyer' },
          });
        }
        if (
          input.maxRedemptions !== undefined &&
          input.maxRedemptions !== null &&
          (coupon.maxRedemptions === null || input.maxRedemptions < coupon.maxRedemptions)
        ) {
          throw new AppError('VALIDATION_ERROR', 422, {
            detail: 'maxRedemptions can only be raised',
            extra: { field: 'maxRedemptions' },
          });
        }
        if (
          input.budgetMinor !== undefined &&
          input.budgetMinor !== null &&
          (coupon.budgetMinor === null || BigInt(input.budgetMinor) < coupon.budgetMinor)
        ) {
          throw new AppError('VALIDATION_ERROR', 422, {
            detail: 'budgetMinor can only be raised',
            extra: { field: 'budgetMinor' },
          });
        }
      }

      if (input.platformSharePct !== undefined && coupon.ownerType !== 'co_funded') {
        throw new AppError('VALIDATION_ERROR', 422, {
          detail: 'platformSharePct only applies to co_funded coupons',
          extra: { field: 'platformSharePct' },
        });
      }

      const nextKind = input.kind ?? coupon.kind;
      if (nextKind === 'free_shipping' && coupon.ownerType === 'co_funded') {
        throw new AppError('VALIDATION_ERROR', 422, {
          detail: 'co_funded coupons cannot have free_shipping kind',
          extra: { field: 'kind' },
        });
      }
      const nextPercentBps =
        nextKind === 'percent'
          ? input.percentBps !== undefined
            ? input.percentBps
            : coupon.percentBps
          : null;
      const nextMaxDiscountMinor =
        nextKind === 'fixed'
          ? null
          : input.maxDiscountMinor !== undefined
            ? input.maxDiscountMinor === null
              ? null
              : BigInt(input.maxDiscountMinor)
            : coupon.maxDiscountMinor;
      const nextAmountMinor =
        nextKind === 'fixed'
          ? input.amountMinor !== undefined
            ? input.amountMinor === null
              ? null
              : BigInt(input.amountMinor)
            : coupon.amountMinor
          : null;

      if (nextKind === 'percent') {
        if (input.amountMinor !== undefined && input.amountMinor !== null) {
          throw new AppError('VALIDATION_ERROR', 422, {
            detail: 'amountMinor cannot be set on a percent coupon',
            extra: { field: 'amountMinor' },
          });
        }
        if (nextPercentBps === null) {
          throw new AppError('VALIDATION_ERROR', 422, {
            detail: 'percentBps is required for percent coupon',
            extra: { field: 'percentBps' },
          });
        }
      } else if (nextKind === 'fixed') {
        if (input.percentBps !== undefined && input.percentBps !== null) {
          throw new AppError('VALIDATION_ERROR', 422, {
            detail: 'percentBps cannot be set on a fixed coupon',
            extra: { field: 'percentBps' },
          });
        }
        if (input.maxDiscountMinor !== undefined && input.maxDiscountMinor !== null) {
          throw new AppError('VALIDATION_ERROR', 422, {
            detail: 'maxDiscountMinor cannot be set on a fixed coupon',
            extra: { field: 'maxDiscountMinor' },
          });
        }
        if (nextAmountMinor === null) {
          throw new AppError('VALIDATION_ERROR', 422, {
            detail: 'amountMinor is required for fixed coupon',
            extra: { field: 'amountMinor' },
          });
        }
      } else {
        if (input.percentBps !== undefined && input.percentBps !== null) {
          throw new AppError('VALIDATION_ERROR', 422, {
            detail: 'percentBps cannot be set on a free_shipping coupon',
            extra: { field: 'percentBps' },
          });
        }
        if (input.amountMinor !== undefined && input.amountMinor !== null) {
          throw new AppError('VALIDATION_ERROR', 422, {
            detail: 'amountMinor cannot be set on a free_shipping coupon',
            extra: { field: 'amountMinor' },
          });
        }
      }

      let codeUpdate: { code: string; codeNormalized: string } | undefined;
      if (input.code !== undefined) {
        const normalized = normalizeCode(input.code);
        if (!COUPON_CODE_REGEX.test(normalized)) {
          throw new AppError('VALIDATION_ERROR', 422, {
            detail: 'Code must match ^[A-Z0-9-]{4,32}$ after upper-casing',
            extra: { field: 'code' },
          });
        }
        if (normalized !== coupon.codeNormalized) {
          const conflict = await tx.coupon.findUnique({
            where: { codeNormalized: normalized },
          });
          if (conflict) {
            throw new AppError('COUPON_CODE_CONFLICT', 409, {
              detail: 'Coupon code already exists',
            });
          }
        }
        codeUpdate = { code: input.code.trim(), codeNormalized: normalized };
      }

      const nextStartsAt = input.startsAt ? new Date(input.startsAt) : coupon.startsAt;
      const nextEndsAt = input.endsAt ? new Date(input.endsAt) : coupon.endsAt;
      if (nextEndsAt <= nextStartsAt) {
        throw new AppError('VALIDATION_ERROR', 422, {
          detail: 'endsAt must be after startsAt',
          extra: { field: 'endsAt' },
        });
      }

      const unlocked = !(hasActivity || isAcceptedCoFunded);
      const updatedCount = await tx.coupon.updateMany({
        where: { id: couponId, updatedAt: coupon.updatedAt },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.endsAt !== undefined ? { endsAt: nextEndsAt } : {}),
          ...(input.maxRedemptions !== undefined ? { maxRedemptions: input.maxRedemptions } : {}),
          ...(input.maxPerBuyer !== undefined ? { maxPerBuyer: input.maxPerBuyer } : {}),
          ...(input.budgetMinor !== undefined
            ? { budgetMinor: input.budgetMinor === null ? null : BigInt(input.budgetMinor) }
            : {}),
          ...(input.isPublic !== undefined ? { isPublic: input.isPublic } : {}),
          ...(unlocked
            ? {
                ...(codeUpdate ?? {}),
                ...(input.kind !== undefined ? { kind: input.kind } : {}),
                percentBps: nextPercentBps,
                maxDiscountMinor: nextMaxDiscountMinor,
                amountMinor: nextAmountMinor,
                ...(input.minSpendMinor !== undefined
                  ? { minSpendMinor: BigInt(input.minSpendMinor) }
                  : {}),
                ...(input.appliesToSaleItems !== undefined
                  ? { appliesToSaleItems: input.appliesToSaleItems }
                  : {}),
                ...(input.startsAt !== undefined ? { startsAt: nextStartsAt } : {}),
                ...(input.platformSharePct !== undefined
                  ? { platformSharePct: input.platformSharePct }
                  : {}),
              }
            : {}),
        },
      });
      if (updatedCount.count === 0) {
        throw AppError.conflict('CONFLICT', 'Coupon was modified by another request');
      }
      const updated = await tx.coupon.findUniqueOrThrow({ where: { id: couponId } });

      const sellerName = await this.sellerNameOf(coupon.sellerId, tx);
      await this.audit.record(
        {
          actorAccountId,
          action: 'coupons.coupon_updated',
          targetType: 'coupon',
          targetId: couponId,
          before: {
            name: coupon.name,
            code: coupon.codeNormalized,
            ...(sellerName ? { sellerName } : {}),
            endsAt: coupon.endsAt.toISOString(),
            isPublic: coupon.isPublic,
          },
          after: {
            name: updated.name,
            code: updated.codeNormalized,
            ...(sellerName ? { sellerName } : {}),
            endsAt: updated.endsAt.toISOString(),
            isPublic: updated.isPublic,
          },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );

      return toCouponView(updated, sellerName);
    });
  }

  /**
   * Public active coupons for PDP / shop badges (CP-D11).
   * Strictly excludes private codes (`isPublic: false`), paused/ended, unaccepted/stopped co-funded,
   * and exhausted coupons.
   */
  async listPublicCoupons(sellerId?: string): Promise<PublicCouponView[]> {
    const now = new Date();
    const rows = await this.prisma.coupon.findMany({
      where: {
        isPublic: true,
        status: 'active',
        startsAt: { lte: now },
        endsAt: { gt: now },
        sellerStoppedAt: null,
        OR: [{ ownerType: 'platform' }, ...(sellerId ? [{ sellerId }] : [])],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });

    return rows
      .filter((c) => {
        if (c.ownerType === 'co_funded' && c.sellerAcceptedAt === null) return false;
        if (c.maxRedemptions !== null && c.redemptionCount >= c.maxRedemptions) return false;
        if (c.budgetMinor !== null && c.spentMinor >= c.budgetMinor) return false;
        return true;
      })
      .map((c) => ({
        id: c.id,
        code: c.code,
        ownerType: c.ownerType,
        sellerId: c.sellerId,
        kind: c.kind,
        percentBps: c.percentBps,
        amountMinor: c.amountMinor !== null ? Number(c.amountMinor) : null,
        maxDiscountMinor: c.maxDiscountMinor !== null ? Number(c.maxDiscountMinor) : null,
        minSpendMinor: Number(c.minSpendMinor),
        appliesToSaleItems: c.appliesToSaleItems,
        endsAt: c.endsAt.toISOString(),
      }));
  }
}

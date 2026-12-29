import { z } from 'zod';

// ─── Enums ──────────────────────────────────────────────────────────────────

export const couponOwnerTypeSchema = z.enum(['platform', 'seller', 'co_funded']);
export type CouponOwnerType = z.infer<typeof couponOwnerTypeSchema>;

export const couponKindSchema = z.enum(['percent', 'fixed', 'free_shipping']);
export type CouponKind = z.infer<typeof couponKindSchema>;

export const couponStatusSchema = z.enum(['active', 'paused', 'ended']);
export type CouponStatus = z.infer<typeof couponStatusSchema>;

// ─── Code validation ─────────────────────────────────────────────────────────

/** After upper-casing, the code must match this pattern (T3, CP-D12). */
export const COUPON_CODE_REGEX = /^[A-Z0-9-]{4,32}$/;

export function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase();
}

// ─── Error codes ─────────────────────────────────────────────────────────────

export const couponErrorCodes = [
  'COUPON_NOT_FOUND',
  'COUPON_NOT_STARTED',
  'COUPON_EXPIRED',
  'COUPON_PAUSED',
  'COUPON_PAUSED_BY_ADMIN',
  'COUPON_ENDED',
  'COUPON_NOT_ACCEPTED',
  'COUPON_MIN_SPEND',
  'COUPON_LIMIT_REACHED',
  'COUPON_BUYER_LIMIT_REACHED',
  'COUPON_BUDGET_SPENT',
  'COUPON_NO_ELIGIBLE_ITEMS',
  'COUPON_SLOT_TAKEN',
  'COUPON_INVALID',
] as const;

export const couponErrorCodeSchema = z.enum(couponErrorCodes);
export type CouponErrorCode = z.infer<typeof couponErrorCodeSchema>;

// ─── View schemas ─────────────────────────────────────────────────────────────

export const couponViewSchema = z.object({
  id: z.string().uuid(),
  ownerType: couponOwnerTypeSchema,
  sellerId: z.string().uuid().nullable(),
  sellerName: z.string().nullable().default(null),
  name: z.string(),
  kind: couponKindSchema,
  code: z.string(),
  codeNormalized: z.string(),
  percentBps: z.number().int().nullable(),
  maxDiscountMinor: z.number().int().nullable(),
  amountMinor: z.number().int().nullable(),
  minSpendMinor: z.number().int(),
  platformSharePct: z.number().int(),
  appliesToSaleItems: z.boolean(),
  isPublic: z.boolean(),
  status: couponStatusSchema,
  pausedBy: z.enum(['admin', 'seller']).nullable().default(null),
  maxRedemptions: z.number().int().nullable(),
  maxPerBuyer: z.number().int(),
  budgetMinor: z.number().int().nullable(),
  redemptionCount: z.number().int(),
  spentMinor: z.number().int(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  sellerAcceptedAt: z.string().datetime().nullable(),
  sellerStoppedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type CouponView = z.infer<typeof couponViewSchema>;

// ─── Create / update inputs ───────────────────────────────────────────────────

const couponBaseCreateSchema = z.object({
  name: z.string().trim().min(1).max(128),
  kind: couponKindSchema,
  code: z.string().trim().min(4).max(32),
  percentBps: z.number().int().min(1).max(10000).optional(),
  maxDiscountMinor: z.number().int().positive().optional(),
  amountMinor: z.number().int().positive().optional(),
  minSpendMinor: z.number().int().min(0).default(0),
  appliesToSaleItems: z.boolean().default(false),
  isPublic: z.boolean().default(false),
  maxRedemptions: z.number().int().positive().optional(),
  maxPerBuyer: z.number().int().min(1).default(1),
  budgetMinor: z.number().int().positive().optional(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
});

export const adminCreateCouponInputSchema = couponBaseCreateSchema
  .extend({
    ownerType: couponOwnerTypeSchema,
    sellerId: z.string().uuid().optional(),
    platformSharePct: z.number().int().min(1).max(99).optional(),
  })
  .refine((v) => new Date(v.endsAt) > new Date(v.startsAt), {
    path: ['endsAt'],
    message: 'endsAt must be after startsAt',
  })
  .refine((v) => v.kind !== 'percent' || v.percentBps !== undefined, {
    path: ['percentBps'],
    message: 'percentBps is required for percent kind',
  })
  .refine((v) => v.kind !== 'fixed' || v.amountMinor !== undefined, {
    path: ['amountMinor'],
    message: 'amountMinor is required for fixed kind',
  })
  .refine((v) => v.ownerType !== 'platform' || v.sellerId === undefined, {
    path: ['sellerId'],
    message: 'platform coupons have no seller',
  })
  .refine((v) => v.ownerType === 'platform' || v.sellerId !== undefined, {
    path: ['sellerId'],
    message: 'seller/co_funded coupons require a sellerId',
  })
  .refine((v) => v.ownerType !== 'co_funded' || v.platformSharePct !== undefined, {
    path: ['platformSharePct'],
    message: 'platformSharePct is required for co_funded coupons',
  })
  .refine((v) => v.kind !== 'free_shipping' || v.ownerType !== 'co_funded', {
    path: ['ownerType'],
    message: 'co_funded coupons cannot have free_shipping kind',
  })
  .refine((v) => v.kind !== 'free_shipping' || v.percentBps === undefined, {
    path: ['percentBps'],
    message: 'free_shipping coupons cannot have percentBps',
  })
  .refine((v) => v.kind !== 'free_shipping' || v.amountMinor === undefined, {
    path: ['amountMinor'],
    message: 'free_shipping coupons cannot have amountMinor',
  });

export type AdminCreateCouponInput = z.infer<typeof adminCreateCouponInputSchema>;

export const sellerCreateCouponInputSchema = couponBaseCreateSchema
  .extend({
    ownerType: z.enum(['seller']),
  })
  .refine((v) => new Date(v.endsAt) > new Date(v.startsAt), {
    path: ['endsAt'],
    message: 'endsAt must be after startsAt',
  })
  .refine((v) => v.kind !== 'percent' || v.percentBps !== undefined, {
    path: ['percentBps'],
    message: 'percentBps is required for percent kind',
  })
  .refine((v) => v.kind !== 'fixed' || v.amountMinor !== undefined, {
    path: ['amountMinor'],
    message: 'amountMinor is required for fixed kind',
  })
  .refine((v) => v.kind !== 'free_shipping' || v.percentBps === undefined, {
    path: ['percentBps'],
    message: 'free_shipping coupons cannot have percentBps',
  })
  .refine((v) => v.kind !== 'free_shipping' || v.amountMinor === undefined, {
    path: ['amountMinor'],
    message: 'free_shipping coupons cannot have amountMinor',
  });
export type SellerCreateCouponInput = z.infer<typeof sellerCreateCouponInputSchema>;

export const updateCouponInputSchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
  name: z.string().trim().min(1).max(128).optional(),
  endsAt: z.string().datetime().optional(),
  maxRedemptions: z.number().int().positive().nullable().optional(),
  budgetMinor: z.number().int().positive().nullable().optional(),
  isPublic: z.boolean().optional(),
  maxPerBuyer: z.number().int().min(1).optional(),
  // Fields only allowed before first claim/redemption (and before accept for co_funded):
  code: z.string().trim().min(4).max(32).optional(),
  kind: couponKindSchema.optional(),
  percentBps: z.number().int().min(1).max(10000).nullable().optional(),
  maxDiscountMinor: z.number().int().positive().nullable().optional(),
  amountMinor: z.number().int().positive().nullable().optional(),
  minSpendMinor: z.number().int().min(0).optional(),
  appliesToSaleItems: z.boolean().optional(),
  startsAt: z.string().datetime().optional(),
  platformSharePct: z.number().int().min(1).max(99).optional(),
});
export type UpdateCouponInput = z.infer<typeof updateCouponInputSchema>;

/** A seller accepts exactly the terms on the screen: `updatedAt` of the offer they read (RV-29). */
export const acceptCoFundedCouponInputSchema = z
  .object({ expectedUpdatedAt: z.string().datetime() })
  .strict();
export type AcceptCoFundedCouponInput = z.infer<typeof acceptCoFundedCouponInputSchema>;

export const pauseResumeCouponInputSchema = z
  .object({
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type PauseResumeCouponInput = z.infer<typeof pauseResumeCouponInputSchema>;

// ─── Apply / remove coupon inputs ────────────────────────────────────────────

export const applyCouponInputSchema = z.object({
  code: z.string().trim().min(1),
});
export type ApplyCouponInput = z.infer<typeof applyCouponInputSchema>;

// ─── Coupon list query ────────────────────────────────────────────────────────

export const couponListQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: couponStatusSchema.optional(),
  ownerType: couponOwnerTypeSchema.optional(),
  q: z.string().trim().max(64).optional(),
});
export type CouponListQuery = z.infer<typeof couponListQuerySchema>;

export const couponListResponseSchema = z.object({
  data: z.array(couponViewSchema),
  meta: z.object({
    nextCursor: z.string().nullable(),
    count: z.number().int(),
  }),
});
export type CouponListResponse = z.infer<typeof couponListResponseSchema>;

// ─── Applied coupon view (on checkout session and seller group) ───────────────

export const appliedCouponViewSchema = z.object({
  couponId: z.string().uuid(),
  code: z.string(),
  kind: couponKindSchema,
  ownerType: couponOwnerTypeSchema,
  sellerId: z.string().uuid().nullable(),
  discountMinor: z.number().int().min(0),
  platformPartMinor: z.number().int().min(0),
  sellerPartMinor: z.number().int().min(0),
});
export type AppliedCouponView = z.infer<typeof appliedCouponViewSchema>;

// ─── Public coupon view (PDP / shop badges; never includes private codes) ────

export const publicCouponViewSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  ownerType: couponOwnerTypeSchema,
  sellerId: z.string().uuid().nullable(),
  kind: couponKindSchema,
  percentBps: z.number().int().nullable(),
  amountMinor: z.number().int().nullable(),
  maxDiscountMinor: z.number().int().nullable(),
  minSpendMinor: z.number().int().min(0),
  appliesToSaleItems: z.boolean(),
  endsAt: z.string().datetime(),
});
export type PublicCouponView = z.infer<typeof publicCouponViewSchema>;

export const publicCouponQuerySchema = z.object({
  sellerId: z.string().uuid().optional(),
});
export type PublicCouponQuery = z.infer<typeof publicCouponQuerySchema>;

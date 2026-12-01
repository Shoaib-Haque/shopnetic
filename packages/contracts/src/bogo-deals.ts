import { z } from 'zod';
import { couponStatusSchema, pauseResumeCouponInputSchema } from './coupons.js';

/**
 * C4 automatic "buy X, get Y" deals (plan/34 section 10, BG1–BG15).
 * A deal belongs to one seller's products (CP-D29); admin deals are paid by Shopnetic,
 * seller deals by the seller (CP-D27).
 */

export const BOGO_MAX_QTY = 10;
export const BOGO_MAX_SETS_PER_ORDER = 50;
export const BOGO_MAX_PRODUCTS_PER_LIST = 50;
export const BOGO_MAX_AMOUNT_MINOR = 10_000_000; // $100,000.00

export const bogoOwnerTypeSchema = z.enum(['platform', 'seller']);
export type BogoOwnerType = z.infer<typeof bogoOwnerTypeSchema>;

export const bogoRewardKindSchema = z.enum(['free', 'percent', 'fixed']);
export type BogoRewardKind = z.infer<typeof bogoRewardKindSchema>;

/** The reward fields every view carries so a client can say "Buy 2, get 1 free". */
export const bogoRewardSchema = z.object({
  buyQty: z.number().int().min(1).max(BOGO_MAX_QTY),
  getQty: z.number().int().min(1).max(BOGO_MAX_QTY),
  rewardKind: bogoRewardKindSchema,
  percentBps: z.number().int().min(1).max(10_000).nullable(),
  amountMinor: z.number().int().positive().nullable(),
});
export type BogoReward = z.infer<typeof bogoRewardSchema>;

export const bogoDealProductViewSchema = z.object({
  productId: z.string().uuid(),
  title: z.string(),
  slug: z.string(),
  /** Variant of the deal seller's offer, for links to the PDP (`?v=`). Nudges only. */
  variantId: z.string().uuid().nullable().optional(),
});
export type BogoDealProductView = z.infer<typeof bogoDealProductViewSchema>;

export const bogoDealViewSchema = bogoRewardSchema.extend({
  id: z.string().uuid(),
  ownerType: bogoOwnerTypeSchema,
  sellerId: z.string().uuid(),
  sellerName: z.string().nullable().default(null),
  name: z.string(),
  maxSetsPerOrder: z.number().int().nullable(),
  appliesToSaleItems: z.boolean(),
  status: couponStatusSchema,
  pausedBy: z.enum(['admin', 'seller']).nullable().default(null),
  budgetMinor: z.number().int().nullable(),
  spentMinor: z.number().int(),
  /** True while the deal has a use that is not reversed; locks the BG10 fields. */
  hasUses: z.boolean().default(false),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  buyProducts: z.array(bogoDealProductViewSchema),
  getProducts: z.array(bogoDealProductViewSchema),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type BogoDealView = z.infer<typeof bogoDealViewSchema>;

const productIdListSchema = z
  .array(z.string().uuid())
  .min(1)
  .max(BOGO_MAX_PRODUCTS_PER_LIST)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'Products must be unique' });

/** Reward rules (BG1/BG4): percent needs percentBps only, fixed needs amountMinor only, free needs neither. */
function addRewardIssues(
  v: {
    rewardKind?: BogoRewardKind | undefined;
    percentBps?: number | null | undefined;
    amountMinor?: number | null | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  if (v.rewardKind === undefined) return;
  const hasPercent = v.percentBps !== undefined && v.percentBps !== null;
  const hasAmount = v.amountMinor !== undefined && v.amountMinor !== null;
  if (v.rewardKind === 'percent' && !hasPercent) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['percentBps'], message: 'Required' });
  }
  if (v.rewardKind === 'fixed' && !hasAmount) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['amountMinor'], message: 'Required' });
  }
  if (v.rewardKind !== 'percent' && hasPercent) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['percentBps'],
      message: 'Only for a percent reward',
    });
  }
  if (v.rewardKind !== 'fixed' && hasAmount) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['amountMinor'],
      message: 'Only for a fixed reward',
    });
  }
}

function addDateIssue(v: { startsAt: string; endsAt: string }, ctx: z.RefinementCtx): void {
  if (new Date(v.endsAt) <= new Date(v.startsAt)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['endsAt'],
      message: 'endsAt must be after startsAt',
    });
  }
}

const baseCreateBogoDealSchema = z.object({
  name: z.string().trim().min(1).max(128),
  buyQty: z.number().int().min(1).max(BOGO_MAX_QTY),
  getQty: z.number().int().min(1).max(BOGO_MAX_QTY),
  rewardKind: bogoRewardKindSchema,
  percentBps: z.number().int().min(1).max(10_000).nullable().optional(),
  amountMinor: z.number().int().positive().max(BOGO_MAX_AMOUNT_MINOR).nullable().optional(),
  maxSetsPerOrder: z.number().int().min(1).max(BOGO_MAX_SETS_PER_ORDER).nullable().optional(),
  appliesToSaleItems: z.boolean().default(false),
  budgetMinor: z.number().int().positive().optional(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  buyProductIds: productIdListSchema,
  getProductIds: productIdListSchema,
});

export const adminCreateBogoDealInputSchema = baseCreateBogoDealSchema
  .extend({
    ownerType: z.enum(['platform']),
    /** CP-D29: an admin deal names the seller whose products it covers. */
    sellerId: z.string().uuid(),
  })
  .superRefine((v, ctx) => {
    addDateIssue(v, ctx);
    addRewardIssues(v, ctx);
  });
export type AdminCreateBogoDealInput = z.infer<typeof adminCreateBogoDealInputSchema>;

export const sellerCreateBogoDealInputSchema = baseCreateBogoDealSchema
  .extend({ ownerType: z.enum(['seller']) })
  .superRefine((v, ctx) => {
    addDateIssue(v, ctx);
    addRewardIssues(v, ctx);
  });
export type SellerCreateBogoDealInput = z.infer<typeof sellerCreateBogoDealInputSchema>;

export const updateBogoDealInputSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime(),
    // Always editable (BG10):
    name: z.string().trim().min(1).max(128).optional(),
    endsAt: z.string().datetime().optional(),
    budgetMinor: z.number().int().positive().nullable().optional(),
    maxSetsPerOrder: z.number().int().min(1).max(BOGO_MAX_SETS_PER_ORDER).nullable().optional(),
    // Locked while the deal has an active (non-reversed) use:
    sellerId: z.string().uuid().optional(),
    buyQty: z.number().int().min(1).max(BOGO_MAX_QTY).optional(),
    getQty: z.number().int().min(1).max(BOGO_MAX_QTY).optional(),
    rewardKind: bogoRewardKindSchema.optional(),
    percentBps: z.number().int().min(1).max(10_000).nullable().optional(),
    amountMinor: z.number().int().positive().max(BOGO_MAX_AMOUNT_MINOR).nullable().optional(),
    appliesToSaleItems: z.boolean().optional(),
    startsAt: z.string().datetime().optional(),
    buyProductIds: productIdListSchema.optional(),
    getProductIds: productIdListSchema.optional(),
  })
  .superRefine((v, ctx) => addRewardIssues(v, ctx));
export type UpdateBogoDealInput = z.infer<typeof updateBogoDealInputSchema>;

/** Fields that cannot change while the deal has an active use (BG10). */
export const BOGO_LOCKED_FIELDS = [
  'sellerId',
  'buyQty',
  'getQty',
  'rewardKind',
  'percentBps',
  'amountMinor',
  'appliesToSaleItems',
  'startsAt',
  'buyProductIds',
  'getProductIds',
] as const satisfies readonly (keyof UpdateBogoDealInput)[];

export const pauseResumeBogoDealInputSchema = pauseResumeCouponInputSchema;
export type PauseResumeBogoDealInput = z.infer<typeof pauseResumeBogoDealInputSchema>;

export const bogoDealListQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: couponStatusSchema.optional(),
  ownerType: bogoOwnerTypeSchema.optional(),
  q: z.string().trim().max(64).optional(),
});
export type BogoDealListQuery = z.infer<typeof bogoDealListQuerySchema>;

export const bogoDealListResponseSchema = z.object({
  data: z.array(bogoDealViewSchema),
  meta: z.object({
    nextCursor: z.string().nullable(),
    count: z.number().int(),
  }),
});
export type BogoDealListResponse = z.infer<typeof bogoDealListResponseSchema>;

/** Product picker rows: the seller's products with an active offer (BG10, BG12). */
export const bogoProductOptionQuerySchema = z.object({
  sellerId: z.string().uuid().optional(),
  q: z.string().trim().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type BogoProductOptionQuery = z.infer<typeof bogoProductOptionQuerySchema>;

export const bogoProductOptionSchema = bogoDealProductViewSchema;
export type BogoProductOption = z.infer<typeof bogoProductOptionSchema>;

// ─── Buyer-facing (cart, checkout, orders, badges) ───────────────────────────

export const appliedDealViewSchema = bogoRewardSchema.extend({
  dealId: z.string().uuid(),
  name: z.string(),
  ownerType: bogoOwnerTypeSchema,
  sellerId: z.string().uuid(),
  sellerName: z.string().nullable(),
  sets: z.number().int().min(1),
  discountMinor: z.number().int().min(0),
  /** Lines that received the reward (cart item ids in the cart, checkout line ids in checkout). */
  getLineIds: z.array(z.string().uuid()),
});
export type AppliedDealView = z.infer<typeof appliedDealViewSchema>;

export const dealNudgeViewSchema = bogoRewardSchema.extend({
  dealId: z.string().uuid(),
  name: z.string(),
  ownerType: bogoOwnerTypeSchema,
  sellerId: z.string().uuid(),
  sellerName: z.string().nullable(),
  /** Units still missing from the buy list / get list for the next set. */
  missingBuyQty: z.number().int().min(0),
  missingGetQty: z.number().int().min(0),
  getProductIds: z.array(z.string().uuid()),
  /** The product to link to: the first product of the list that is short. */
  targetProduct: bogoDealProductViewSchema.nullable(),
  /** Title of the first get product when the buy and get lists differ (for "get 1 cap free"). */
  getProductTitle: z.string().nullable(),
});
export type DealNudgeView = z.infer<typeof dealNudgeViewSchema>;

export const publicDealViewSchema = bogoRewardSchema.extend({
  id: z.string().uuid(),
  ownerType: bogoOwnerTypeSchema,
  sellerId: z.string().uuid(),
  name: z.string(),
  appliesToSaleItems: z.boolean(),
  buyProductIds: z.array(z.string().uuid()),
  getProductIds: z.array(z.string().uuid()),
  getProductTitle: z.string().nullable(),
  endsAt: z.string().datetime(),
});
export type PublicDealView = z.infer<typeof publicDealViewSchema>;

export const publicDealQuerySchema = z.object({
  sellerId: z.string().uuid().optional(),
  productId: z.string().uuid().optional(),
});
export type PublicDealQuery = z.infer<typeof publicDealQuerySchema>;

export const orderDealUseViewSchema = bogoRewardSchema.extend({
  dealId: z.string().uuid(),
  name: z.string(),
  ownerType: bogoOwnerTypeSchema,
  sellerId: z.string().uuid(),
  sellerName: z.string().nullable(),
  sets: z.number().int().min(1),
  discountMinor: z.number().int().min(0),
});
export type OrderDealUseView = z.infer<typeof orderDealUseViewSchema>;

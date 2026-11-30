import { z } from 'zod';
import { couponStatusSchema, pauseResumeCouponInputSchema } from './coupons.js';

export const SPEND_TIER_MIN_THRESHOLD_MINOR = 100; // $1.00
export const SPEND_TIER_MAX_THRESHOLD_MINOR = 10_000_000; // $100,000.00
export const SPEND_TIER_MAX_STEPS = 5;

export const spendTierOwnerTypeSchema = z.enum(['platform', 'seller']);
export type SpendTierOwnerType = z.infer<typeof spendTierOwnerTypeSchema>;

export const spendTierStepInputSchema = z.object({
  thresholdMinor: z
    .number()
    .int()
    .min(SPEND_TIER_MIN_THRESHOLD_MINOR)
    .max(SPEND_TIER_MAX_THRESHOLD_MINOR),
  saveMinor: z.number().int().positive(),
});
export type SpendTierStepInput = z.infer<typeof spendTierStepInputSchema>;

function addStepIssues(steps: readonly SpendTierStepInput[], ctx: z.RefinementCtx): void {
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    if (step.saveMinor >= step.thresholdMinor) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['steps', i, 'saveMinor'],
        message: 'Saving must be less than threshold',
      });
    }
    if (i > 0) {
      const prev = steps[i - 1]!;
      if (step.thresholdMinor <= prev.thresholdMinor) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['steps', i, 'thresholdMinor'],
          message: 'Threshold must be higher than previous step',
        });
      }
      if (step.saveMinor <= prev.saveMinor) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['steps', i, 'saveMinor'],
          message: 'Saving must be higher than previous step',
        });
      }
    }
  }
}

export const spendTierStepsArraySchema = z
  .array(spendTierStepInputSchema)
  .min(1)
  .max(SPEND_TIER_MAX_STEPS);

export const spendTierStepViewSchema = z.object({
  id: z.string().uuid(),
  thresholdMinor: z.number().int().positive(),
  saveMinor: z.number().int().positive(),
});
export type SpendTierStepView = z.infer<typeof spendTierStepViewSchema>;

export const spendTierViewSchema = z.object({
  id: z.string().uuid(),
  ownerType: spendTierOwnerTypeSchema,
  sellerId: z.string().uuid().nullable(),
  sellerName: z.string().nullable().default(null),
  name: z.string(),
  appliesToSaleItems: z.boolean(),
  status: couponStatusSchema,
  pausedBy: z.enum(['admin', 'seller']).nullable().default(null),
  budgetMinor: z.number().int().nullable(),
  spentMinor: z.number().int(),
  hasUses: z.boolean().default(false),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  steps: z.array(spendTierStepViewSchema),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type SpendTierView = z.infer<typeof spendTierViewSchema>;

const baseCreateSpendTierSchema = z.object({
  name: z.string().trim().min(1).max(128),
  appliesToSaleItems: z.boolean().default(false),
  budgetMinor: z.number().int().positive().optional(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  steps: spendTierStepsArraySchema,
});

export const adminCreateSpendTierInputSchema = baseCreateSpendTierSchema
  .extend({
    ownerType: z.enum(['platform']),
  })
  .superRefine((v, ctx) => {
    if (new Date(v.endsAt) <= new Date(v.startsAt)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsAt'],
        message: 'endsAt must be after startsAt',
      });
    }
    addStepIssues(v.steps, ctx);
  });
export type AdminCreateSpendTierInput = z.infer<typeof adminCreateSpendTierInputSchema>;

export const sellerCreateSpendTierInputSchema = baseCreateSpendTierSchema
  .extend({
    ownerType: z.enum(['seller']),
  })
  .superRefine((v, ctx) => {
    if (new Date(v.endsAt) <= new Date(v.startsAt)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsAt'],
        message: 'endsAt must be after startsAt',
      });
    }
    addStepIssues(v.steps, ctx);
  });
export type SellerCreateSpendTierInput = z.infer<typeof sellerCreateSpendTierInputSchema>;

export const updateSpendTierInputSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime(),
    name: z.string().trim().min(1).max(128).optional(),
    endsAt: z.string().datetime().optional(),
    budgetMinor: z.number().int().positive().nullable().optional(),
    // Locked once the tier has any use:
    appliesToSaleItems: z.boolean().optional(),
    startsAt: z.string().datetime().optional(),
    steps: spendTierStepsArraySchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.steps) addStepIssues(v.steps, ctx);
  });
export type UpdateSpendTierInput = z.infer<typeof updateSpendTierInputSchema>;

export const pauseResumeSpendTierInputSchema = pauseResumeCouponInputSchema;
export type PauseResumeSpendTierInput = z.infer<typeof pauseResumeSpendTierInputSchema>;

export const spendTierListQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: couponStatusSchema.optional(),
  ownerType: spendTierOwnerTypeSchema.optional(),
  q: z.string().trim().max(64).optional(),
});
export type SpendTierListQuery = z.infer<typeof spendTierListQuerySchema>;

export const spendTierListResponseSchema = z.object({
  data: z.array(spendTierViewSchema),
  meta: z.object({
    nextCursor: z.string().nullable(),
    count: z.number().int(),
  }),
});
export type SpendTierListResponse = z.infer<typeof spendTierListResponseSchema>;

export const appliedSpendTierViewSchema = z.object({
  tierId: z.string().uuid(),
  name: z.string(),
  ownerType: spendTierOwnerTypeSchema,
  sellerId: z.string().uuid().nullable(),
  sellerName: z.string().nullable(),
  thresholdMinor: z.number().int().positive(),
  saveMinor: z.number().int().positive(),
  discountMinor: z.number().int().min(0),
});
export type AppliedSpendTierView = z.infer<typeof appliedSpendTierViewSchema>;

export const spendTierNudgeViewSchema = z.object({
  tierId: z.string().uuid(),
  name: z.string(),
  ownerType: spendTierOwnerTypeSchema,
  sellerId: z.string().uuid().nullable(),
  sellerName: z.string().nullable(),
  thresholdMinor: z.number().int().positive(),
  currentMinor: z.number().int().min(0),
  missingMinor: z.number().int().positive(),
  saveMinor: z.number().int().positive(),
});
export type SpendTierNudgeView = z.infer<typeof spendTierNudgeViewSchema>;

export const publicSpendTierViewSchema = z.object({
  id: z.string().uuid(),
  ownerType: spendTierOwnerTypeSchema,
  sellerId: z.string().uuid().nullable(),
  name: z.string(),
  appliesToSaleItems: z.boolean(),
  steps: z.array(spendTierStepViewSchema),
  endsAt: z.string().datetime(),
});
export type PublicSpendTierView = z.infer<typeof publicSpendTierViewSchema>;

export const publicSpendTierQuerySchema = z.object({
  sellerId: z.string().uuid().optional(),
});
export type PublicSpendTierQuery = z.infer<typeof publicSpendTierQuerySchema>;

export const orderSpendTierUseViewSchema = z.object({
  tierId: z.string().uuid(),
  name: z.string(),
  ownerType: spendTierOwnerTypeSchema,
  sellerId: z.string().uuid().nullable(),
  sellerName: z.string().nullable(),
  discountMinor: z.number().int().min(0),
});
export type OrderSpendTierUseView = z.infer<typeof orderSpendTierUseViewSchema>;

import { z } from 'zod';
import { couponStatusSchema, pauseResumeCouponInputSchema } from './coupons.js';

/**
 * C5 seller volume prices (plan/34 section 11, VP1–VP11). A volume price is the item's price,
 * not a discount (CP-D38): from a quantity of one product (all variants counted, CP-D35), a %
 * comes off the list price (CP-D36), unless the sale price is lower (CP-D37).
 */

export const VOLUME_MAX_STEPS = 4;
export const VOLUME_MIN_QTY = 2;
export const VOLUME_MAX_QTY = 999;
export const VOLUME_MAX_BPS = 5000; // 50 %

export const volumePriceStepSchema = z.object({
  minQty: z.number().int().min(VOLUME_MIN_QTY).max(VOLUME_MAX_QTY),
  percentBps: z.number().int().min(1).max(VOLUME_MAX_BPS),
});
export type VolumePriceStep = z.infer<typeof volumePriceStepSchema>;

/** VP2: 1–4 steps, quantity and % both strictly rising. */
export const volumePriceStepsSchema = z
  .array(volumePriceStepSchema)
  .min(1)
  .max(VOLUME_MAX_STEPS)
  .superRefine((steps, ctx) => {
    for (let i = 1; i < steps.length; i++) {
      const prev = steps[i - 1]!;
      const cur = steps[i]!;
      if (cur.minQty <= prev.minQty) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [i, 'minQty'],
          message: 'Each break needs a higher quantity than the one before',
        });
      }
      if (cur.percentBps <= prev.percentBps) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [i, 'percentBps'],
          message: 'Each break needs a bigger % than the one before',
        });
      }
    }
  });

export const volumePriceViewSchema = z.object({
  id: z.string().uuid(),
  sellerId: z.string().uuid(),
  sellerName: z.string().nullable().default(null),
  productId: z.string().uuid(),
  productTitle: z.string(),
  productSlug: z.string(),
  /** `ended` once `endsAt` has passed; `active` before `startsAt` too (see `scheduled`). */
  status: couponStatusSchema,
  /** Active but `startsAt` is still ahead. */
  scheduled: z.boolean().default(false),
  pausedBy: z.enum(['admin', 'seller']).nullable().default(null),
  startsAt: z.string().datetime().nullable(),
  endsAt: z.string().datetime().nullable(),
  steps: z.array(volumePriceStepSchema),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type VolumePriceView = z.infer<typeof volumePriceViewSchema>;

function addDateIssue(
  v: { startsAt?: string | null | undefined; endsAt?: string | null | undefined },
  ctx: z.RefinementCtx,
): void {
  if (v.startsAt && v.endsAt && new Date(v.endsAt) <= new Date(v.startsAt)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['endsAt'],
      message: 'endsAt must be after startsAt',
    });
  }
}

export const createVolumePriceInputSchema = z
  .object({
    productId: z.string().uuid(),
    steps: volumePriceStepsSchema,
    startsAt: z.string().datetime().nullable().optional(),
    endsAt: z.string().datetime().nullable().optional(),
  })
  .strict()
  .superRefine(addDateIssue);
export type CreateVolumePriceInput = z.infer<typeof createVolumePriceInputSchema>;

export const updateVolumePriceInputSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime(),
    steps: volumePriceStepsSchema.optional(),
    /** null clears the date (always on from now / no end). */
    startsAt: z.string().datetime().nullable().optional(),
    endsAt: z.string().datetime().nullable().optional(),
  })
  .strict()
  .superRefine(addDateIssue);
export type UpdateVolumePriceInput = z.infer<typeof updateVolumePriceInputSchema>;

export const pauseResumeVolumePriceInputSchema = pauseResumeCouponInputSchema;
export type PauseResumeVolumePriceInput = z.infer<typeof pauseResumeVolumePriceInputSchema>;

export const volumePriceListQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: couponStatusSchema.optional(),
  /** Admin only: one seller's rules. */
  sellerId: z.string().uuid().optional(),
  /** Product title or slug. */
  q: z.string().trim().max(64).optional(),
});
export type VolumePriceListQuery = z.infer<typeof volumePriceListQuerySchema>;

export const volumePriceListResponseSchema = z.object({
  data: z.array(volumePriceViewSchema),
  meta: z.object({
    nextCursor: z.string().nullable(),
    count: z.number().int(),
  }),
});
export type VolumePriceListResponse = z.infer<typeof volumePriceListResponseSchema>;

/** Product picker rows: the seller's products with an active offer and no live rule yet. */
export const volumeProductOptionQuerySchema = z.object({
  q: z.string().trim().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type VolumeProductOptionQuery = z.infer<typeof volumeProductOptionQuerySchema>;

export const volumeProductOptionSchema = z.object({
  productId: z.string().uuid(),
  title: z.string(),
  slug: z.string(),
});
export type VolumeProductOption = z.infer<typeof volumeProductOptionSchema>;

// ─── Buyer-facing (PDP, cart) ────────────────────────────────────────────────

export const publicVolumePriceQuerySchema = z.object({
  sellerId: z.string().uuid(),
  productId: z.string().uuid(),
});
export type PublicVolumePriceQuery = z.infer<typeof publicVolumePriceQuerySchema>;

/** The live rule of one seller on one product, for the PDP table (VP9); null when none. */
export const publicVolumePriceSchema = z.object({
  sellerId: z.string().uuid(),
  productId: z.string().uuid(),
  steps: z.array(volumePriceStepSchema),
  endsAt: z.string().datetime().nullable(),
});
export type PublicVolumePrice = z.infer<typeof publicVolumePriceSchema>;

/** "Add 2 more to save 10 % on this item" (VP9): one per seller and product below its top break. */
export const volumeNudgeViewSchema = z.object({
  sellerId: z.string().uuid(),
  productId: z.string().uuid(),
  /** The first cart line of this product; the nudge shows under it. */
  lineId: z.string(),
  missingQty: z.number().int().min(1),
  nextBps: z.number().int().min(1).max(VOLUME_MAX_BPS),
  currentBps: z.number().int().min(0).max(VOLUME_MAX_BPS),
});
export type VolumeNudgeView = z.infer<typeof volumeNudgeViewSchema>;

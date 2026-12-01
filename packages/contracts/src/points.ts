import { z } from 'zod';

/**
 * Loyalty points (plan/34 section 12, C6a). 100 points = $1, so one point is one minor unit.
 * Shopnetic pays for every point (CP-D13).
 */

/** CP-D44: spend in steps of 100, from a balance of 500, up to 50 % of the items. */
export const POINTS_STEP = 100;
export const POINTS_MIN_BALANCE = 500;
export const POINTS_MAX_SHARE_BPS = 5000;
/** CP-D45: a batch expires 12 months after it was given. */
export const POINTS_EXPIRY_MONTHS = 12;
/** One manual adjustment, either way (LP8). */
export const POINTS_ADJUST_MAX = 1_000_000;
export const POINTS_REASON_MAX = 500;
/** Highest value a buyer can ask to use at checkout; the server lowers it to what fits. */
export const POINTS_REQUEST_MAX = 100_000_000;
/** CP-D46: 5 points a day, 50 more on the 7th day in a row, then the streak starts again. */
export const CHECKIN_POINTS = 5;
export const CHECKIN_BONUS_POINTS = 50;
export const CHECKIN_STREAK_DAYS = 7;
/** EX2: "X points expire on <date>" from 30 days before; the email 14 days before. */
export const POINTS_EXPIRING_WARN_DAYS = 30;
export const POINTS_EXPIRY_EMAIL_DAYS = 14;

/** Points that expire next: the earliest date and how many points expire by then. */
export const pointsExpiringViewSchema = z.object({
  points: z.number().int().min(1),
  expiresAt: z.string().datetime(),
});
export type PointsExpiringView = z.infer<typeof pointsExpiringViewSchema>;

/** The buyer's check-in state for today (their own date, CP-D52). */
export const pointsCheckinStateSchema = z.object({
  checkedInToday: z.boolean(),
  /** Streak day reached so far (today's when checked in, else yesterday's or 0). */
  streakDay: z.number().int().min(0).max(7),
  /** Points the next check-in gives. */
  nextPoints: z.number().int().min(1),
  /** The buyer's date, `YYYY-MM-DD`. */
  today: z.string(),
});
export type PointsCheckinState = z.infer<typeof pointsCheckinStateSchema>;

export const pointsCheckinResultSchema = z.object({
  points: z.number().int().min(1),
  streakDay: z.number().int().min(1).max(7),
  balance: z.number().int().min(0),
});
export type PointsCheckinResult = z.infer<typeof pointsCheckinResultSchema>;

export const pointsEntryKindSchema = z.enum([
  'earn',
  'earn_reversed',
  'spend',
  'spend_reversed',
  'adjust',
  'checkin',
  'expire',
]);
export type PointsEntryKind = z.infer<typeof pointsEntryKindSchema>;

/** One line of a buyer's points history. */
export const pointsEntryViewSchema = z.object({
  id: z.string().uuid(),
  kind: pointsEntryKindSchema,
  /** Signed. */
  points: z.number().int(),
  orderId: z.string().uuid().nullable(),
  orderNumber: z.string().nullable(),
  /** Staff reason of a manual adjustment. */
  reason: z.string().nullable(),
  /** Batches only (earn, adjust +, check-in). */
  expiresAt: z.string().datetime().nullable(),
  remaining: z.number().int().min(0).nullable(),
  createdAt: z.string().datetime(),
});
export type PointsEntryView = z.infer<typeof pointsEntryViewSchema>;

export const pointsSummaryViewSchema = z.object({
  balance: z.number().int().min(0),
  /** What the balance is worth: one point is one minor unit. */
  valueMinor: z.number().int().min(0),
  minBalance: z.number().int(),
  step: z.number().int(),
  checkin: pointsCheckinStateSchema.nullable().default(null),
  expiring: pointsExpiringViewSchema.nullable().default(null),
});
export type PointsSummaryView = z.infer<typeof pointsSummaryViewSchema>;

export const pointsEntriesQuerySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type PointsEntriesQuery = z.infer<typeof pointsEntriesQuerySchema>;

export const pointsEntriesResponseSchema = z.object({
  data: z.array(pointsEntryViewSchema),
  meta: z.object({ nextCursor: z.string().uuid().nullable() }),
});
export type PointsEntriesResponse = z.infer<typeof pointsEntriesResponseSchema>;

/** Checkout "Use points" (LP4): 0 removes them. */
export const setCheckoutPointsInputSchema = z
  .object({
    points: z
      .number()
      .int()
      .min(0)
      .max(POINTS_REQUEST_MAX)
      .refine((n) => n % POINTS_STEP === 0, { message: 'validation.points_step' }),
  })
  .strict();
export type SetCheckoutPointsInput = z.infer<typeof setCheckoutPointsInputSchema>;

/** The points part of a checkout session. */
export const checkoutPointsViewSchema = z.object({
  balance: z.number().int().min(0),
  /** What the buyer chose. */
  requested: z.number().int().min(0),
  /** What is applied now; can be lower than `requested` when the cart or balance changed. */
  applied: z.number().int().min(0),
  /** The most that can be used on this cart now (0 when below the minimum balance). */
  maxUsable: z.number().int().min(0),
  minBalance: z.number().int(),
  step: z.number().int(),
  /** EX2: points that expire within 30 days. */
  expiring: pointsExpiringViewSchema.nullable().default(null),
});
export type CheckoutPointsView = z.infer<typeof checkoutPointsViewSchema>;

/** Admin "Buyer points" (LP8). */
export const adminPointsBuyerQuerySchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
});
export type AdminPointsBuyerQuery = z.infer<typeof adminPointsBuyerQuerySchema>;

export const adminPointsBuyerViewSchema = z.object({
  accountId: z.string().uuid(),
  email: z.string(),
  balance: z.number().int().min(0),
});
export type AdminPointsBuyerView = z.infer<typeof adminPointsBuyerViewSchema>;

export const adjustPointsInputSchema = z
  .object({
    points: z
      .number()
      .int()
      .min(-POINTS_ADJUST_MAX)
      .max(POINTS_ADJUST_MAX)
      .refine((n) => n !== 0, { message: 'validation.points_not_zero' }),
    reason: z.string().trim().min(3).max(POINTS_REASON_MAX),
  })
  .strict();
export type AdjustPointsInput = z.infer<typeof adjustPointsInputSchema>;

/** Total points owed to buyers, for the ledger page. */
export const pointsLiabilityViewSchema = z.object({
  /** Sum of all balances. */
  owedPoints: z.number().int().min(0),
  /** The `points_liability` ledger account (excludes points held in parcels not yet paid). */
  ledgerMinor: z.number().int(),
});
export type PointsLiabilityView = z.infer<typeof pointsLiabilityViewSchema>;

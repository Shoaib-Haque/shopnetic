import { z } from 'zod';

/**
 * Seller account health (plan/53 SD0). Limits SD-D1, minimum orders SD-D5, levels SD-P2.
 * Counts come from the nightly `seller-health` job; levels are worked out here so the job, the
 * API and the portals share one rule.
 */

/** SD-D5: a metric counts only once its window has this many parcels (or labels for VTR). */
export const SELLER_HEALTH_MIN_ORDERS = 10;

/** SD-P2: "At risk" starts above this share of the allowed rate. */
export const SELLER_HEALTH_AT_RISK_SHARE = 0.8;

/** Days of daily rows the seller page and the admin card show. */
export const SELLER_HEALTH_HISTORY_DAYS = 90;

export const sellerHealthMetricKeySchema = z.enum(['odr', 'lsr', 'cr', 'vtr']);
export type SellerHealthMetricKey = z.infer<typeof sellerHealthMetricKeySchema>;

export const SELLER_HEALTH_METRIC_KEYS: readonly SellerHealthMetricKey[] =
  sellerHealthMetricKeySchema.options;

/**
 * SD-D1. `max` metrics fail above the limit; VTR (`min`) fails below it.
 * `windowDays` is the look-back of each metric.
 */
export const SELLER_HEALTH_LIMITS: Record<
  SellerHealthMetricKey,
  { kind: 'max' | 'min'; limitPct: number; windowDays: number }
> = {
  odr: { kind: 'max', limitPct: 1, windowDays: 60 },
  lsr: { kind: 'max', limitPct: 4, windowDays: 30 },
  cr: { kind: 'max', limitPct: 2.5, windowDays: 7 },
  vtr: { kind: 'min', limitPct: 95, windowDays: 30 },
};

export const sellerHealthLevelSchema = z.enum(['good', 'at_risk', 'poor', 'not_enough']);
export type SellerHealthLevel = z.infer<typeof sellerHealthLevelSchema>;

/** Rate in percent with two decimals; null when there is nothing to count. */
export function healthRatePct(num: number, den: number): number | null {
  if (den <= 0) return null;
  return Math.round((num / den) * 10000) / 100;
}

/** SD-P2 level of one metric from its counts. */
export function sellerHealthMetricLevel(
  key: SellerHealthMetricKey,
  num: number,
  den: number,
): SellerHealthLevel {
  if (den < SELLER_HEALTH_MIN_ORDERS) return 'not_enough';
  const { kind, limitPct } = SELLER_HEALTH_LIMITS[key];
  const rate = (num / den) * 100;
  if (kind === 'max') {
    if (rate > limitPct) return 'poor';
    if (rate > limitPct * SELLER_HEALTH_AT_RISK_SHARE) return 'at_risk';
    return 'good';
  }
  // `min` metric: judge the miss share against the allowed miss (100 - limit).
  const miss = 100 - rate;
  const allowedMiss = 100 - limitPct;
  if (miss > allowedMiss) return 'poor';
  if (miss > allowedMiss * SELLER_HEALTH_AT_RISK_SHARE) return 'at_risk';
  return 'good';
}

const LEVEL_RANK: Record<SellerHealthLevel, number> = {
  not_enough: 0,
  good: 1,
  at_risk: 2,
  poor: 3,
};

/** SD-P2: the overall level is the worst metric; all `not_enough` stays `not_enough`. */
export function sellerHealthOverallLevel(levels: readonly SellerHealthLevel[]): SellerHealthLevel {
  let worst: SellerHealthLevel = 'not_enough';
  for (const l of levels) if (LEVEL_RANK[l] > LEVEL_RANK[worst]) worst = l;
  return worst;
}

const count = z.number().int().min(0);
const pct = z.number().min(0).max(100).nullable();

export const sellerHealthMetricSchema = z.object({
  key: sellerHealthMetricKeySchema,
  level: sellerHealthLevelSchema,
  /** Defects, late, cancelled, or scanned in time (VTR). */
  num: count,
  /** Parcels (labels for VTR) in the window. */
  den: count,
  ratePct: pct,
  limitPct: z.number(),
  kind: z.enum(['max', 'min']),
  windowDays: z.number().int().positive(),
});
export type SellerHealthMetric = z.infer<typeof sellerHealthMetricSchema>;

export const sellerHealthDaySchema = z.object({
  /** UTC day, YYYY-MM-DD. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  level: sellerHealthLevelSchema,
  odr: pct,
  lsr: pct,
  cr: pct,
  vtr: pct,
});
export type SellerHealthDay = z.infer<typeof sellerHealthDaySchema>;

export const sellerHealthSchema = z.object({
  /** Day of the latest nightly run; null before the first run. */
  asOf: z.string().nullable(),
  level: sellerHealthLevelSchema,
  minOrders: z.number().int().positive(),
  metrics: z.array(sellerHealthMetricSchema),
  /** Shown only, never enforced (SD-D1). */
  returnRate: z.object({ num: count, den: count, ratePct: pct, windowDays: z.number().int() }),
  rating: z.object({ avg: z.number().min(0).max(5), count }),
  replyBucket: z.string().nullable(),
  /** Oldest first. */
  history: z.array(sellerHealthDaySchema),
});
export type SellerHealth = z.infer<typeof sellerHealthSchema>;

export const sellerHealthEnvelopeSchema = z.object({ data: sellerHealthSchema });

// ---------------------------------------------------------------------------------------------
// Enforcement ladder and appeals (plan/53 SD1: SD-D2, SD-D9, SD-P3, SD-P4, SD-P10, SD-P12)
// ---------------------------------------------------------------------------------------------

/** SD-P3: days from warning to hidden offers, and from hidden to the staff queue. */
export const SELLER_HEALTH_STEP_DAYS = 14;
/** SD-P3: days in a row back to Good (or not enough orders) that close a case. */
export const SELLER_HEALTH_RECOVERY_DAYS = 7;

export const SELLER_APPEAL_TEXT_MIN = 20;
export const SELLER_APPEAL_TEXT_MAX = 2000;
export const SELLER_APPEAL_FILES_MAX = 5;
export const SELLER_APPEAL_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const SELLER_APPEAL_CONTENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export const SELLER_HEALTH_REASON_MIN = 5;
export const SELLER_HEALTH_REASON_MAX = 500;
export const SELLER_APPEAL_NOTE_MAX = 1000;

export const sellerHealthCaseStatusSchema = z.enum([
  'warning',
  'offers_hidden',
  'suggested',
  'suspended',
  'closed',
]);
export type SellerHealthCaseStatus = z.infer<typeof sellerHealthCaseStatusSchema>;

export const sellerAppealKindSchema = z.enum(['offers_hidden', 'suspension']);
export type SellerAppealKind = z.infer<typeof sellerAppealKindSchema>;
export const sellerAppealStatusSchema = z.enum(['open', 'accepted', 'rejected']);
export type SellerAppealStatus = z.infer<typeof sellerAppealStatusSchema>;

export const sellerAppealFileSchema = z.object({
  key: z.string().min(1).max(300),
  name: z.string().min(1).max(200),
  contentType: z.enum(SELLER_APPEAL_CONTENT_TYPES),
  size: z.number().int().positive(),
});
export type SellerAppealFile = z.infer<typeof sellerAppealFileSchema>;

/** What the seller sees about an open case. `suggested` shows as `offers_hidden` (SD-P12). */
export const sellerHealthCaseViewSchema = z.object({
  id: z.string().uuid(),
  step: z.enum(['warning', 'offers_hidden', 'suspended']),
  metrics: z.array(sellerHealthMetricKeySchema),
  openedAt: z.string(),
  hiddenAt: z.string().nullable(),
  /** When offers get hidden if still Poor (warning step only). */
  hideOn: z.string().nullable(),
  /** First day of the current Good run; null while Poor. */
  goodSince: z.string().nullable(),
  hiddenOfferCount: z.number().int().min(0),
});
export type SellerHealthCaseView = z.infer<typeof sellerHealthCaseViewSchema>;

export const sellerAppealViewSchema = z.object({
  id: z.string().uuid(),
  kind: sellerAppealKindSchema,
  status: sellerAppealStatusSchema,
  text: z.string(),
  files: z.array(sellerAppealFileSchema.pick({ name: true, contentType: true, size: true })),
  /** Only the note written for the seller. */
  staffNote: z.string().nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
});
export type SellerAppealView = z.infer<typeof sellerAppealViewSchema>;

/** Seller page: the case, the appeal of the current action, and whether one may be sent. */
export const sellerHealthStandingSchema = z.object({
  case: sellerHealthCaseViewSchema.nullable(),
  appeal: sellerAppealViewSchema.nullable(),
  /** The action an appeal would be about now; null when none can be sent. */
  appealable: sellerAppealKindSchema.nullable(),
});
export type SellerHealthStanding = z.infer<typeof sellerHealthStandingSchema>;

export const sellerHealthStandingEnvelopeSchema = z.object({ data: sellerHealthStandingSchema });

export const sellerAppealUploadUrlRequestSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  contentType: z.enum(SELLER_APPEAL_CONTENT_TYPES),
});
export type SellerAppealUploadUrlRequest = z.infer<typeof sellerAppealUploadUrlRequestSchema>;

export const sellerAppealUploadUrlResponseSchema = z.object({
  uploadUrl: z.string(),
  fileKey: z.string(),
});
export type SellerAppealUploadUrlResponse = z.infer<typeof sellerAppealUploadUrlResponseSchema>;

export const createSellerAppealRequestSchema = z.object({
  kind: sellerAppealKindSchema,
  text: z.string().trim().min(SELLER_APPEAL_TEXT_MIN).max(SELLER_APPEAL_TEXT_MAX),
  files: z
    .array(z.object({ key: z.string().min(1).max(300), name: z.string().trim().min(1).max(200) }))
    .max(SELLER_APPEAL_FILES_MAX)
    .default([]),
});
export type CreateSellerAppealRequest = z.infer<typeof createSellerAppealRequestSchema>;

// Admin -----------------------------------------------------------------------------------------

export const adminSellerHealthTabSchema = z.enum([
  'all',
  'poor',
  'at_risk',
  'warning',
  'offers_hidden',
  'suggested',
]);
export type AdminSellerHealthTab = z.infer<typeof adminSellerHealthTabSchema>;

export const adminSellerHealthSortSchema = z.enum(['odr', 'lsr', 'cr', 'vtr', 'name']);
export type AdminSellerHealthSort = z.infer<typeof adminSellerHealthSortSchema>;

export const adminSellerHealthListQuerySchema = z.object({
  tab: adminSellerHealthTabSchema.default('all'),
  sort: adminSellerHealthSortSchema.default('odr'),
  q: z.string().trim().max(100).optional(),
  cursor: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type AdminSellerHealthListQuery = z.infer<typeof adminSellerHealthListQuerySchema>;

export const adminSellerHealthCaseSchema = z.object({
  id: z.string().uuid(),
  status: sellerHealthCaseStatusSchema,
  metrics: z.array(sellerHealthMetricKeySchema),
  openedAt: z.string(),
  hiddenAt: z.string().nullable(),
  suggestedAt: z.string().nullable(),
  suspendedAt: z.string().nullable(),
  goodSince: z.string().nullable(),
  hiddenOfferCount: z.number().int().min(0),
  updatedAt: z.string(),
});
export type AdminSellerHealthCase = z.infer<typeof adminSellerHealthCaseSchema>;

export const adminSellerHealthRowSchema = z.object({
  sellerId: z.string().uuid(),
  name: z.string(),
  sellerStatus: z.string(),
  asOf: z.string().nullable(),
  level: sellerHealthLevelSchema,
  odr: pct,
  lsr: pct,
  cr: pct,
  vtr: pct,
  case: adminSellerHealthCaseSchema.nullable(),
  openAppealId: z.string().uuid().nullable(),
});
export type AdminSellerHealthRow = z.infer<typeof adminSellerHealthRowSchema>;

export const adminSellerHealthListSchema = z.object({
  rows: z.array(adminSellerHealthRowSchema),
  nextCursor: z.number().int().nullable(),
  counts: z.record(adminSellerHealthTabSchema, z.number().int().min(0)),
});
export type AdminSellerHealthList = z.infer<typeof adminSellerHealthListSchema>;

/** Admin seller window: health plus the case. */
export const adminSellerHealthDetailSchema = sellerHealthSchema.extend({
  case: adminSellerHealthCaseSchema.nullable(),
  canManage: z.boolean(),
});
export type AdminSellerHealthDetail = z.infer<typeof adminSellerHealthDetailSchema>;

const staffReason = z.string().trim().min(SELLER_HEALTH_REASON_MIN).max(SELLER_HEALTH_REASON_MAX);

/** Staff actions on a case (SD-D2, SD-P10). */
export const sellerHealthCaseActionSchema = z.discriminatedUnion('action', [
  /** Suspend the seller (from the suggested queue or any open case). */
  z.object({ action: z.literal('suspend'), reason: staffReason, expectedUpdatedAt: z.string() }),
  /** Not yet: back to hidden offers with a new 14-day clock. */
  z.object({
    action: z.literal('keep_watching'),
    reason: staffReason,
    expectedUpdatedAt: z.string(),
  }),
  /** Bring hidden offers back and close the case. */
  z.object({ action: z.literal('restore'), reason: staffReason, expectedUpdatedAt: z.string() }),
]);
export type SellerHealthCaseAction = z.infer<typeof sellerHealthCaseActionSchema>;

export const adminSellerAppealRowSchema = z.object({
  id: z.string().uuid(),
  sellerId: z.string().uuid(),
  sellerName: z.string(),
  kind: sellerAppealKindSchema,
  status: sellerAppealStatusSchema,
  text: z.string(),
  files: z.array(
    sellerAppealFileSchema.pick({ name: true, contentType: true, size: true }).extend({
      index: z.number().int().min(0),
    }),
  ),
  staffNote: z.string().nullable(),
  caseId: z.string().uuid().nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type AdminSellerAppealRow = z.infer<typeof adminSellerAppealRowSchema>;

export const adminSellerAppealListQuerySchema = z.object({
  status: sellerAppealStatusSchema.default('open'),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type AdminSellerAppealListQuery = z.infer<typeof adminSellerAppealListQuerySchema>;

export const decideSellerAppealRequestSchema = z.object({
  decision: z.enum(['accept', 'reject']),
  /** Sent to the seller. */
  note: z.string().trim().min(SELLER_HEALTH_REASON_MIN).max(SELLER_APPEAL_NOTE_MAX),
  expectedUpdatedAt: z.string(),
});
export type DecideSellerAppealRequest = z.infer<typeof decideSellerAppealRequestSchema>;

// Notices (SD-P12) --------------------------------------------------------------------------------

export const SELLER_HEALTH_NOTICE_KINDS = [
  'at_risk',
  'warning',
  'offers_hidden',
  'offers_restored',
  'appeal_accepted',
  'appeal_rejected',
] as const;
export type SellerHealthNoticeKind = (typeof SELLER_HEALTH_NOTICE_KINDS)[number];

/** Payload of the `seller.health_notice` domain event. */
export const sellerHealthNoticePayloadSchema = z.object({
  sellerId: z.string().uuid(),
  accountId: z.string().uuid(),
  kind: z.enum(SELLER_HEALTH_NOTICE_KINDS),
  metrics: z.array(sellerHealthMetricKeySchema).default([]),
  /** YYYY-MM-DD: when offers get hidden (warning). */
  hideOn: z.string().nullable().default(null),
  hiddenOfferCount: z.number().int().min(0).default(0),
  /** Staff note for the seller (appeal answers). */
  note: z.string().nullable().default(null),
  appealKind: sellerAppealKindSchema.nullable().default(null),
});
export type SellerHealthNoticePayload = z.infer<typeof sellerHealthNoticePayloadSchema>;

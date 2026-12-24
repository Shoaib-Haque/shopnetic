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

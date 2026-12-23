import { z } from 'zod';

/**
 * plan/52 Recommendations v1. RC0: the rails and surfaces, the browser's events and the buyer's
 * "Personalised suggestions" switch. The rails response comes in RC2.
 */

/** Every rail (RC-D1, RC-D2); also the rows of the staff switches (RC-T9). */
export const recoRailSchema = z.enum([
  'bought_together',
  'also_bought',
  'also_viewed',
  'more_from_seller',
  'best_in_category',
  'compare',
  'recently_viewed',
  'inspired_by_browsing',
  'buy_again',
  'deals_for_you',
  'new_in_categories',
  'popular_near_you',
  'cart_also_like',
  'confirmation_also_got',
  'popular_now',
  'searched_also_bought',
  'trending',
]);
export type RecoRail = z.infer<typeof recoRailSchema>;

/** Where a rail is shown (RC-T4). */
export const recoSurfaceSchema = z.enum([
  'pdp',
  'home',
  'cart',
  'confirmation',
  'category',
  'search',
  'empty',
  'orders',
]);
export type RecoSurface = z.infer<typeof recoSurfaceSchema>;

/** How the buyer reached a product page (RC-T2). */
export const recoViewSourceSchema = z.enum([
  'direct',
  'search',
  'rail',
  'category',
  'campaign',
  'other',
]);
export type RecoViewSource = z.infer<typeof recoViewSourceSchema>;

/** Most events in one batch (RC-T12). */
export const RECO_EVENT_BATCH_MAX = 20;
/** A rail never shows more than 12 cards (RC-P6). */
export const RECO_RAIL_MAX = 12;
/** A product page counts as viewed after this long, visible (RC-P3). */
export const RECO_VIEW_DWELL_MS = 2000;
/** Longest stored search term (RC-P13). */
export const RECO_TERM_MAX = 100;

export const recoPdpViewEventSchema = z.object({
  type: z.literal('pdp_view'),
  productId: z.string().uuid(),
  source: recoViewSourceSchema.default('direct'),
  /** Set when `source` is `rail`. */
  rail: recoRailSchema.optional(),
});

export const recoSearchEventSchema = z.object({
  type: z.literal('search'),
  /** Raw text; the API keeps only `normaliseSearchTerm` of it. */
  term: z.string().max(500),
  resultCount: z.number().int().min(0).max(1_000_000),
});

export const recoRailImpressionEventSchema = z.object({
  type: z.literal('rail_impression'),
  rail: recoRailSchema,
  surface: recoSurfaceSchema,
  productIds: z.array(z.string().uuid()).min(1).max(RECO_RAIL_MAX),
});

export const recoRailClickEventSchema = z.object({
  type: z.literal('rail_click'),
  rail: recoRailSchema,
  surface: recoSurfaceSchema,
  productId: z.string().uuid(),
});

export const recoEventSchema = z.discriminatedUnion('type', [
  recoPdpViewEventSchema,
  recoSearchEventSchema,
  recoRailImpressionEventSchema,
  recoRailClickEventSchema,
]);
export type RecoEvent = z.infer<typeof recoEventSchema>;
/** What the browser sends; defaults not applied yet. */
export type RecoEventInput = z.input<typeof recoEventSchema>;

export const recoEventBatchSchema = z.object({
  events: z.array(recoEventSchema).min(1).max(RECO_EVENT_BATCH_MAX),
});
export type RecoEventBatch = z.infer<typeof recoEventBatchSchema>;

/** The buyer's switch (RC-P4); for a guest it is kept on the visitor. */
export const recoSettingsSchema = z.object({
  personalised: z.boolean(),
});
export type RecoSettings = z.infer<typeof recoSettingsSchema>;

/** What "Clear my history" removed (RC-T14). */
export const recoClearHistoryResultSchema = z.object({
  views: z.number().int().nonnegative(),
  searches: z.number().int().nonnegative(),
});
export type RecoClearHistoryResult = z.infer<typeof recoClearHistoryResultSchema>;

const EMAIL_RE = /[^\s@]+@[^\s@]+/g;
/** Phone, card or order numbers: 6 or more digits, spaces and dashes allowed between. */
const LONG_DIGITS_RE = /\d[\d\s-]{4,}\d/g;

/**
 * RC-P13: the stored form of a search: lower case, emails and long digit runs taken out, spaces
 * collapsed, at most 100 characters. `null` when nothing is left.
 */
export function normaliseSearchTerm(raw: string): string | null {
  const cleaned = raw
    .toLowerCase()
    .replace(EMAIL_RE, ' ')
    .replace(LONG_DIGITS_RE, (run) => (run.replace(/\D/g, '').length >= 6 ? ' ' : run))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, RECO_TERM_MAX)
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

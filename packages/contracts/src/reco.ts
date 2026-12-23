import { z } from 'zod';
import { localizedTextSchema } from './catalog.js';
import { searchDocumentSchema } from './search.js';
import { deliveryEstimateSchema } from './shipping.js';

/**
 * plan/52 Recommendations v1. RC0: the rails and surfaces, the browser's events and the buyer's
 * "Personalised suggestions" switch. RC2: the rails and compare responses.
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

/** A query-string list: `?k=a&k=b` arrives as an array, `?k=a` as a string. */
const uuidList = (max: number) =>
  z.preprocess(
    (v) => (v === undefined || Array.isArray(v) ? v : [v]),
    z.array(z.string().uuid()).max(max),
  );

/** Fewest products a rail shows; with fewer it uses its fallback or is left out (RC-P6). */
export const RECO_RAIL_MIN = 4;
/** RC-P6: at most this many products of one seller in a rail. */
export const RECO_RAIL_PER_SELLER_MAX = 3;
/** Products the storefront can ask to leave out (cart lines, curated slot products). */
export const RECO_EXCLUDE_MAX = 60;
/**
 * Redis key the jobs bump after writing; the API's 10-minute rail cache keys carry it, so a new
 * run is seen at once (RC-T26).
 */
export const RECO_CACHE_VERSION_KEY = 'reco:cache:v';

/**
 * `GET /reco/v1/rails` (RC-T22). `productIds` (or `variantIds`) are the cart's products (cart
 * surface, also left out of every rail); `exclude` are products already on the page.
 */
export const recoRailsQuerySchema = z
  .object({
    surface: recoSurfaceSchema,
    productId: z.string().uuid().optional(),
    categoryId: z.string().uuid().optional(),
    q: z.string().trim().min(1).max(200).optional(),
    orderNumber: z.string().trim().min(1).max(32).optional(),
    productIds: uuidList(RECO_EXCLUDE_MAX).optional(),
    /** The cart's lines as variants (the cart knows variants); the API maps them to products. */
    variantIds: uuidList(RECO_EXCLUDE_MAX).optional(),
    exclude: uuidList(RECO_EXCLUDE_MAX).optional(),
    /**
     * RC3: only these rails of the surface. A server page streams the rails that are the same for
     * everyone; the personal ones (Recently viewed) come from the browser with the buyer's token.
     */
    rails: z
      .preprocess(
        (v) => (v === undefined || Array.isArray(v) ? v : [v]),
        z.array(recoRailSchema).max(recoRailSchema.options.length),
      )
      .optional(),
  })
  .superRefine((v, ctx) => {
    const need: Partial<Record<RecoSurface, keyof typeof v>> = {
      pdp: 'productId',
      category: 'categoryId',
      search: 'q',
      confirmation: 'orderNumber',
    };
    const field = need[v.surface];
    if (field && v[field] === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: 'required' });
    }
  });
export type RecoRailsQuery = z.infer<typeof recoRailsQuerySchema>;

/** Where a rail's products came from: the rail's own list or a step of its fallback chain. */
export const recoRailSourceSchema = z.enum([
  'bought_together',
  'also_bought',
  'also_viewed',
  'similar',
  'best_in_category',
  'best_in_parent_category',
  'more_from_seller',
  'recently_viewed',
  'top_categories',
  'bought_before',
  'state',
  'search_term',
  'popular_now',
  'trending',
]);
export type RecoRailSource = z.infer<typeof recoRailSourceSchema>;

export const recoRailItemSchema = z.object({
  rail: recoRailSchema,
  /** next-intl key under `common.reco.rails` (RC-T37). */
  titleKey: z.string(),
  /** Category name (localised), seller name, state code or search term. */
  titleParams: z.record(z.union([z.string(), localizedTextSchema])),
  reason: z.object({ source: recoRailSourceSchema, fallback: z.boolean() }),
  /** 4 to 12 cards in order, from the search index. */
  products: z.array(searchDocumentSchema),
});
export type RecoRailItem = z.infer<typeof recoRailItemSchema>;

export const recoRailsResponseSchema = z.object({ rails: z.array(recoRailItemSchema) });
export type RecoRailsResponse = z.infer<typeof recoRailsResponseSchema>;

/** `GET /reco/v1/compare` (RC-T27, RC-D8): this product and up to 3 similar ones. */
export const recoCompareQuerySchema = z.object({ productId: z.string().uuid() });

export const recoCompareAttributeSchema = z.object({
  optionTypeId: z.string().uuid(),
  name: localizedTextSchema,
});

export const recoCompareProductSchema = z.object({
  product: searchDocumentSchema,
  /** `instant` for downloads and keys; `null` = varies (no default address). */
  delivery: z.union([z.literal('instant'), deliveryEstimateSchema]),
  /** Option type id → this product's values (labels), in the order of `attributes`. */
  values: z.record(z.array(localizedTextSchema)),
});

export const recoCompareResponseSchema = z.object({
  /** Empty when there is nothing to compare with (the table is not shown). */
  products: z.array(recoCompareProductSchema).max(4),
  attributes: z.array(recoCompareAttributeSchema).max(6),
});
export type RecoCompareResponse = z.infer<typeof recoCompareResponseSchema>;

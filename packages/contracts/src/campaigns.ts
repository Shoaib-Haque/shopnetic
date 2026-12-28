import { z } from 'zod';
import { localizedTextSchema } from './catalog.js';
import { productDepartmentSchema } from './product-department.js';

// Platform campaigns and flash sales (plan/49). Slot contracts come with their screens in CM4.

export const campaignTypeSchema = z.enum(['event', 'flash']);
export type CampaignType = z.infer<typeof campaignTypeSchema>;

export const campaignStatusSchema = z.enum([
  'draft',
  'open',
  'scheduled',
  'live',
  'ended',
  'cancelled',
]);
export type CampaignStatus = z.infer<typeof campaignStatusSchema>;

export const campaignEntryOriginSchema = z.enum(['applied', 'invited']);
export type CampaignEntryOrigin = z.infer<typeof campaignEntryOriginSchema>;

export const campaignEntryStatusSchema = z.enum([
  'pending',
  'invited',
  'approved',
  'rejected',
  'withdrawn',
  'removed',
  'sold_out',
  'expired',
]);
export type CampaignEntryStatus = z.infer<typeof campaignEntryStatusSchema>;

const HOUR_MS = 60 * 60 * 1000;
/** CM-P1: a flash sale runs at most this long. */
export const FLASH_SALE_MAX_MS = 24 * HOUR_MS;
/** CM-P2: applications close this long before the start unless admin sets another time. */
export const APPLICATIONS_CLOSE_BEFORE_MS = 3 * 24 * HOUR_MS;
export const CAMPAIGN_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Highest campaign price allowed: the minimum discount below the reference price (CM-D6). */
export function maxCampaignPriceMinor(referencePriceMinor: bigint, minDiscountBps: number): bigint {
  return (referencePriceMinor * BigInt(10_000 - minDiscountBps)) / 10_000n;
}

const moneySchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const qtySchema = z.number().int().min(1).max(1_000_000);

const campaignFieldsSchema = z.object({
  type: campaignTypeSchema,
  slug: z.string().trim().min(3).max(80).regex(CAMPAIGN_SLUG_REGEX),
  name: localizedTextSchema,
  description: localizedTextSchema.nullable().default(null),
  bannerKey: z.string().min(1).max(512).nullable().default(null),
  bannerMobileKey: z.string().min(1).max(512).nullable().default(null),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  /** Left out: three days before the start. */
  applicationsCloseAt: z.string().datetime().optional(),
  minDiscountBps: z.number().int().min(1).max(9999),
  platformShareBps: z.number().int().min(0).max(10_000),
  budgetMinor: moneySchema.nullable().default(null),
  allowSellerContinue: z.boolean().default(true),
  /** Empty = every category. */
  categoryIds: z.array(z.string().uuid()).max(50).default([]),
});

function checkCampaign(v: z.output<typeof campaignFieldsSchema>, ctx: z.RefinementCtx): void {
  const issue = (path: string, message: string): void =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  const start = Date.parse(v.startsAt);
  const length = Date.parse(v.endsAt) - start;
  if (length <= 0) issue('endsAt', 'endsAt must be after startsAt');
  else if (v.type === 'flash' && length > FLASH_SALE_MAX_MS)
    issue('endsAt', 'a flash sale can run at most 24 hours');
  if (v.applicationsCloseAt && Date.parse(v.applicationsCloseAt) > start)
    issue('applicationsCloseAt', 'applicationsCloseAt must not be after startsAt');
  if (v.platformShareBps > 0 && v.budgetMinor === null)
    issue('budgetMinor', 'budgetMinor is required when the platform pays a part');
  if (v.platformShareBps === 0 && v.budgetMinor !== null)
    issue('budgetMinor', 'budgetMinor is only for campaigns the platform pays a part of');
}

export const campaignCreateBodySchema = campaignFieldsSchema.superRefine(checkCampaign);
export type CampaignCreateBody = z.infer<typeof campaignCreateBodySchema>;

export const campaignUpdateBodySchema = campaignFieldsSchema
  .extend({ expectedUpdatedAt: z.string().datetime() })
  .superRefine(checkCampaign);
export type CampaignUpdateBody = z.infer<typeof campaignUpdateBodySchema>;

export const campaignViewSchema = campaignFieldsSchema.extend({
  id: z.string().uuid(),
  status: campaignStatusSchema,
  applicationsCloseAt: z.string().datetime(),
  spentMinor: z.number().int().min(0),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type CampaignView = z.infer<typeof campaignViewSchema>;

/** One offer a seller applies with, or admin invites. A flash sale also needs `dealQty` (server). */
export const campaignEntryInputSchema = z
  .object({
    offerId: z.string().uuid(),
    campaignPriceMinor: moneySchema,
    dealQty: qtySchema.nullable().default(null),
    perBuyerLimit: qtySchema.nullable().default(null),
    sellerContinue: z.boolean().default(false),
  })
  .refine((v) => v.dealQty === null || v.perBuyerLimit === null || v.perBuyerLimit <= v.dealQty, {
    path: ['perBuyerLimit'],
    message: 'perBuyerLimit must not be above dealQty',
  });
export type CampaignEntryInput = z.infer<typeof campaignEntryInputSchema>;

export const campaignEntriesBodySchema = z.object({
  entries: z
    .array(campaignEntryInputSchema)
    .min(1)
    .max(100)
    .refine((list) => new Set(list.map((e) => e.offerId)).size === list.length, {
      message: 'each offer can be listed once',
    }),
});
export type CampaignEntriesBody = z.infer<typeof campaignEntriesBodySchema>;

export const campaignEntryViewSchema = z.object({
  id: z.string().uuid(),
  campaignId: z.string().uuid(),
  offerId: z.string().uuid(),
  sellerId: z.string().uuid(),
  campaignPriceMinor: z.number().int(),
  referencePriceMinor: z.number().int(),
  dealQty: z.number().int().nullable(),
  soldQty: z.number().int(),
  perBuyerLimit: z.number().int().nullable(),
  sellerContinue: z.boolean(),
  origin: campaignEntryOriginSchema,
  status: campaignEntryStatusSchema,
  rejectReason: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type CampaignEntryView = z.infer<typeof campaignEntryViewSchema>;

/** Why the server refused one line of an application; sent as the field issue's `rule`. */
export const CAMPAIGN_ENTRY_RULES = [
  'price_too_high',
  'deal_qty_required',
  'offer_not_available',
  'out_of_scope',
  'other_campaign',
  'already_in_campaign',
] as const;
export const campaignEntryRuleSchema = z.enum(CAMPAIGN_ENTRY_RULES);
export type CampaignEntryRule = z.infer<typeof campaignEntryRuleSchema>;

const reasonSchema = z.string().trim().min(3).max(500);
const limitSchema = z.coerce.number().int().min(1).max(50).default(20);
const searchSchema = z.string().trim().max(100).optional();

export const campaignVersionBodySchema = z.object({ expectedUpdatedAt: z.string().datetime() });
export type CampaignVersionBody = z.infer<typeof campaignVersionBodySchema>;
export const campaignReasonBodySchema = z.object({ reason: reasonSchema });
export type CampaignReasonBody = z.infer<typeof campaignReasonBodySchema>;

export const adminCampaignListQuerySchema = z.object({
  status: campaignStatusSchema.optional(),
  q: searchSchema,
  cursor: z.string().uuid().optional(),
  limit: limitSchema,
});
export type AdminCampaignListQuery = z.infer<typeof adminCampaignListQuerySchema>;

/** `open`: campaigns a seller can still apply to. `mine`: campaigns the shop has an entry in. */
export const sellerCampaignListQuerySchema = z.object({
  tab: z.enum(['open', 'mine']).default('open'),
  cursor: z.string().uuid().optional(),
  limit: limitSchema,
});
export type SellerCampaignListQuery = z.infer<typeof sellerCampaignListQuerySchema>;

const entryCountsSchema = z.object({
  pending: z.number().int(),
  invited: z.number().int(),
  approved: z.number().int(),
});

const campaignCategorySchema = z.object({ id: z.string().uuid(), name: localizedTextSchema });

export const adminCampaignSchema = campaignViewSchema.extend({
  bannerUrl: z.string().nullable().default(null),
  bannerMobileUrl: z.string().nullable().default(null),
  categories: z.array(campaignCategorySchema),
  counts: entryCountsSchema,
  /** A seller took part, so dates, discount, split and scope cannot change. */
  termsLocked: z.boolean(),
});
export type AdminCampaign = z.infer<typeof adminCampaignSchema>;

/** What a seller sees: the terms, never the budget. `counts` are the shop's own entries. */
export const sellerCampaignSchema = campaignViewSchema
  .pick({
    id: true,
    type: true,
    status: true,
    name: true,
    description: true,
    startsAt: true,
    endsAt: true,
    applicationsCloseAt: true,
    minDiscountBps: true,
    platformShareBps: true,
    allowSellerContinue: true,
  })
  .extend({ categories: z.array(campaignCategorySchema), counts: entryCountsSchema });
export type SellerCampaign = z.infer<typeof sellerCampaignSchema>;

const offerFactsSchema = z.object({
  productTitle: z.string(),
  /** "Blue / M"; empty when the product has no options. */
  variantLabel: z.string(),
  sku: z.string().nullable(),
  shopName: z.string(),
  currentPriceMinor: z.number().int(),
});

export const campaignEntryPriceStateSchema = z.enum(['on', 'budget_off', 'own_price_lower']);

export const campaignEntryBudgetShortfallSchema = z.object({
  unitPlatformPartMinor: z.number().int().positive(),
  budgetLeftMinor: z.number().int().nonnegative(),
});

export const campaignEntryDetailSchema = campaignEntryViewSchema.merge(offerFactsSchema).extend({
  priceState: campaignEntryPriceStateSchema.nullable().default(null),
  /** Admin only: set when one unit's platform part exceeds the remaining campaign budget. */
  budgetShortfall: campaignEntryBudgetShortfallSchema.nullable().default(null),
});
export type CampaignEntryDetail = z.infer<typeof campaignEntryDetailSchema>;

export const campaignEntryListQuerySchema = z.object({
  status: campaignEntryStatusSchema.optional(),
  q: searchSchema,
  cursor: z.string().uuid().optional(),
  limit: limitSchema,
});
export type CampaignEntryListQuery = z.infer<typeof campaignEntryListQuerySchema>;

/** Offers that may be added to a campaign, with the highest price allowed right now. */
export const campaignOfferOptionSchema = offerFactsSchema.extend({
  offerId: z.string().uuid(),
  referencePriceMinor: z.number().int(),
  maxCampaignPriceMinor: z.number().int(),
  availableQty: z.number().int(),
  /** Set when the offer cannot be added: in this campaign already, or in one at the same time. */
  blocked: z.enum(['already_in_campaign', 'other_campaign']).nullable(),
});
export type CampaignOfferOption = z.infer<typeof campaignOfferOptionSchema>;

export const campaignOfferQuerySchema = z.object({
  q: searchSchema,
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
  limit: limitSchema,
});
export type CampaignOfferQuery = z.infer<typeof campaignOfferQuerySchema>;

const decidedEntriesSchema = z
  .array(z.object({ id: z.string().uuid(), expectedUpdatedAt: z.string().datetime() }))
  .min(1)
  .max(100);
export const campaignDecideBodySchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve'), entries: decidedEntriesSchema }),
  z.object({
    decision: z.literal('reject'),
    reason: reasonSchema,
    entries: decidedEntriesSchema,
  }),
]);
export type CampaignDecideBody = z.infer<typeof campaignDecideBodySchema>;

/** `changed`: the seller edited or withdrew it meanwhile; the others: the line's rule broke. */
export const campaignDecideResultSchema = z.object({
  decidedIds: z.array(z.string().uuid()),
  skipped: z.array(
    z.object({
      id: z.string().uuid(),
      reason: z.union([z.literal('changed'), campaignEntryRuleSchema]),
    }),
  ),
});
export type CampaignDecideResult = z.infer<typeof campaignDecideResultSchema>;

export const campaignAcceptBodySchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
  sellerContinue: z.boolean().default(false),
});
export type CampaignAcceptBody = z.infer<typeof campaignAcceptBodySchema>;

export type CampaignPage<T> = { data: T[]; meta: { nextCursor: string | null } };
export type CampaignOfferPage = {
  data: CampaignOfferOption[];
  meta: { nextOffset: number | null };
};

/** What happened to a shop's entries; drives the seller bell text (CM-T12). */
export const CAMPAIGN_NOTICE_CHANGES = [
  'invited',
  'approved',
  'rejected',
  'removed',
  'started',
  'sold_out',
  'cancelled',
  'expired',
] as const;
export const campaignNoticeChangeSchema = z.enum(CAMPAIGN_NOTICE_CHANGES);
export type CampaignNoticeChange = z.infer<typeof campaignNoticeChangeSchema>;

/** Payload of `campaign.seller_notice`: one event per shop and change. */
export const campaignSellerNoticePayloadSchema = z.object({
  accountId: z.string().uuid(),
  campaignId: z.string().uuid(),
  campaignName: z.string(),
  change: campaignNoticeChangeSchema,
  count: z.number().int().positive(),
  reason: z.string().optional(),
});
export type CampaignSellerNoticePayload = z.infer<typeof campaignSellerNoticePayloadSchema>;

// ─── CM3a: Banner Upload & Public Campaign Landing API ────────────────────────

export const CAMPAIGN_BANNER_MAX_BYTES = 5 * 1024 * 1024;
export const CAMPAIGN_BANNER_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const CAMPAIGN_BANNER_DIMENSIONS = {
  desktop: { minWidth: 1200, minHeight: 375 },
  mobile: { minWidth: 750, minHeight: 500 },
} as const;

export const campaignBannerSlotSchema = z.enum(['desktop', 'mobile']);
export type CampaignBannerSlot = z.infer<typeof campaignBannerSlotSchema>;

export const campaignBannerUploadUrlRequestSchema = z.object({
  slot: campaignBannerSlotSchema,
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum(CAMPAIGN_BANNER_MIME_TYPES),
  fileSizeBytes: z.number().int().positive().max(CAMPAIGN_BANNER_MAX_BYTES),
  campaignId: z.string().uuid().optional(),
});
export type CampaignBannerUploadUrlRequest = z.infer<typeof campaignBannerUploadUrlRequestSchema>;

export const CAMPAIGN_PAGE_SIZE = 24;
export const publicCampaignSortSchema = z.enum(['discount_desc', 'price_asc', 'price_desc']);
export type PublicCampaignSort = z.infer<typeof publicCampaignSortSchema>;

export const publicCampaignSummarySchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  type: campaignTypeSchema,
  status: z.enum(['scheduled', 'live']),
  name: localizedTextSchema,
  description: localizedTextSchema.nullable().default(null),
  bannerUrl: z.string().nullable().default(null),
  bannerMobileUrl: z.string().nullable().default(null),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type PublicCampaignSummary = z.infer<typeof publicCampaignSummarySchema>;

export const publicCampaignDetailSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  type: campaignTypeSchema,
  status: z.enum(['scheduled', 'live', 'ended']),
  name: localizedTextSchema,
  description: localizedTextSchema.nullable().default(null),
  bannerUrl: z.string().nullable().default(null),
  bannerMobileUrl: z.string().nullable().default(null),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  runningCampaigns: z.array(publicCampaignSummarySchema).default([]),
});
export type PublicCampaignDetail = z.infer<typeof publicCampaignDetailSchema>;

export const publicCampaignProductsQuerySchema = z.object({
  category: z.string().trim().max(120).catch('').optional().default(''),
  sort: publicCampaignSortSchema.catch('discount_desc').default('discount_desc'),
  page: z.coerce.number().int().min(1).max(10_000).catch(1).default(1),
});
export type PublicCampaignProductsQuery = z.infer<typeof publicCampaignProductsQuerySchema>;

export const publicCampaignProductSchema = z.object({
  productId: z.string().uuid(),
  slug: z.string(),
  variantId: z.string().uuid(),
  titleI18n: localizedTextSchema,
  brandName: z.string().nullable().default(null),
  brandSlug: z.string().nullable().default(null),
  primaryImageUrl: z.string().nullable().default(null),
  /** plan/54 SR-T29: its small copies as a `srcset`. */
  primaryImageSrcSet: z.string().nullable().optional(),
  /** plan/54 SR-P2: false for a photo with its own background. */
  primaryImageIsCutout: z.boolean().nullable().optional(),
  /** Top-level department, for its colour. */
  department: productDepartmentSchema.nullable().optional(),
  priceMinor: z.number().int().nonnegative(),
  listPriceMinor: z.number().int().nonnegative().nullable().default(null),
  currency: z.string(),
  inStock: z.boolean(),
  ratingAvg: z.number().default(0),
  ratingCount: z.number().int().nonnegative().default(0),
  campaignName: z.string(),
  campaignSlug: z.string(),
  campaignType: campaignTypeSchema,
  campaignEndsAt: z.string().datetime(),
  campaignSoldOut: z.boolean(),
  dealClaimedPct: z.number().int().min(0).max(100).nullable().default(null),
});
export type PublicCampaignProduct = z.infer<typeof publicCampaignProductSchema>;

export const publicCampaignCategoryFilterSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  nameI18n: localizedTextSchema,
  count: z.number().int().positive(),
});
export type PublicCampaignCategoryFilter = z.infer<typeof publicCampaignCategoryFilterSchema>;

export const publicCampaignProductsResponseSchema = z.object({
  products: z.array(publicCampaignProductSchema),
  categories: z.array(publicCampaignCategoryFilterSchema),
  page: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
});
export type PublicCampaignProductsResponse = z.infer<typeof publicCampaignProductsResponseSchema>;

// ─── CM3b: Reminders & Results ────────────────────────────────────────────────

export const campaignReminderStateSchema = z.object({
  reminded: z.boolean(),
});
export type CampaignReminderState = z.infer<typeof campaignReminderStateSchema>;

export const campaignReminderDuePayloadSchema = z.object({
  accountId: z.string().uuid(),
  campaignId: z.string().uuid(),
  campaignSlug: z.string(),
  campaignName: z.string(),
  endsAt: z.string().datetime(),
});
export type CampaignReminderDuePayload = z.infer<typeof campaignReminderDuePayloadSchema>;

export const CAMPAIGN_RESULTS_PAGE_SIZE = 50;
export const campaignResultsViewSchema = z.enum(['entries', 'sellers']);
export type CampaignResultsView = z.infer<typeof campaignResultsViewSchema>;

export const adminCampaignResultsQuerySchema = z.object({
  view: campaignResultsViewSchema.default('entries'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type AdminCampaignResultsQuery = z.infer<typeof adminCampaignResultsQuerySchema>;

export const adminCampaignResultsExportQuerySchema = z.object({
  view: campaignResultsViewSchema.default('entries'),
});
export type AdminCampaignResultsExportQuery = z.infer<typeof adminCampaignResultsExportQuerySchema>;

export const sellerCampaignResultsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type SellerCampaignResultsQuery = z.infer<typeof sellerCampaignResultsQuerySchema>;

export const campaignResultsTotalsSchema = z.object({
  orders: z.number().int().nonnegative(),
  units: z.number().int().nonnegative(),
  salesMinor: z.number().int().nonnegative(),
  discountMinor: z.number().int().nonnegative(),
  platformPaidMinor: z.number().int().nonnegative(),
  sellerPaidMinor: z.number().int().nonnegative(),
  cancelledUnits: z.number().int().nonnegative(),
});
export type CampaignResultsTotals = z.infer<typeof campaignResultsTotalsSchema>;

export const campaignResultEntryRowSchema = z.object({
  entryId: z.string().uuid(),
  offerId: z.string().uuid(),
  sellerId: z.string().uuid(),
  shopName: z.string(),
  productTitle: z.string(),
  variantLabel: z.string(),
  sku: z.string().nullable(),
  entryStatus: campaignEntryStatusSchema,
  campaignPriceMinor: z.number().int().nonnegative(),
  currency: z.string(),
  orders: z.number().int().nonnegative(),
  units: z.number().int().nonnegative(),
  salesMinor: z.number().int().nonnegative(),
  discountMinor: z.number().int().nonnegative(),
  platformPaidMinor: z.number().int().nonnegative(),
  sellerPaidMinor: z.number().int().nonnegative(),
  cancelledUnits: z.number().int().nonnegative(),
});
export type CampaignResultEntryRow = z.infer<typeof campaignResultEntryRowSchema>;

export const campaignResultSellerRowSchema = z.object({
  sellerId: z.string().uuid(),
  shopName: z.string(),
  entryCount: z.number().int().nonnegative(),
  currency: z.string(),
  orders: z.number().int().nonnegative(),
  units: z.number().int().nonnegative(),
  salesMinor: z.number().int().nonnegative(),
  discountMinor: z.number().int().nonnegative(),
  platformPaidMinor: z.number().int().nonnegative(),
  sellerPaidMinor: z.number().int().nonnegative(),
  cancelledUnits: z.number().int().nonnegative(),
});
export type CampaignResultSellerRow = z.infer<typeof campaignResultSellerRowSchema>;

export const adminCampaignResultsResponseSchema = z.object({
  view: campaignResultsViewSchema,
  page: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
  asOf: z.string().datetime(),
  budgetMinor: z.number().int().nullable(),
  spentMinor: z.number().int().nonnegative(),
  totals: campaignResultsTotalsSchema,
  entries: z.array(campaignResultEntryRowSchema),
  sellers: z.array(campaignResultSellerRowSchema),
});
export type AdminCampaignResultsResponse = z.infer<typeof adminCampaignResultsResponseSchema>;

export const sellerCampaignResultsResponseSchema = z.object({
  page: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
  asOf: z.string().datetime(),
  totals: campaignResultsTotalsSchema,
  entries: z.array(campaignResultEntryRowSchema),
});
export type SellerCampaignResultsResponse = z.infer<typeof sellerCampaignResultsResponseSchema>;

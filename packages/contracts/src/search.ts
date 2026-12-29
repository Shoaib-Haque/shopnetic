import { z } from 'zod';
import { localizedTextSchema } from './catalog.js';
import { productKindSchema } from './digital.js';
import { productDepartmentSchema } from './product-department.js';

export const searchSortBySchema = z.enum([
  'relevance',
  'price_asc',
  'price_desc',
  'newest',
  'best_selling',
  'rating_desc',
]);
export type SearchSortBy = z.infer<typeof searchSortBySchema>;

/** "Only 3 left" shows from this many units down (product page and tiles). */
export const LOW_STOCK_LIMIT = 5;

export const searchSellerOfferSchema = z.object({
  sellerSlug: z.string(),
  /** What the shopper pays (sale price when on sale). */
  priceMinor: z.number().int().nonnegative(),
  /** Regular price when `priceMinor` is a sale price, else null. */
  listPriceMinor: z.number().int().nonnegative().nullable().default(null),
  /** Campaign of this offer: `priceMinor` is its price, or its deal units are gone (`campaignSoldOut`). */
  campaignName: z.string().nullable().default(null),
  campaignSlug: z.string().nullable().default(null),
  campaignType: z.enum(['event', 'flash']).nullable().default(null),
  campaignEndsAt: z.string().datetime().nullable().default(null),
  campaignSoldOut: z.boolean().default(false),
  currency: z.string(),
  inStock: z.boolean(),
  /** C5: largest % of this seller's live volume price on the product; null without one (VP10). */
  volumeMaxBps: z.number().int().min(1).max(5000).nullable().default(null),
});

export type SearchSellerOffer = z.infer<typeof searchSellerOfferSchema>;

/**
 * Denormalized variant-level Search Document stored in Meilisearch.
 * See plan/11-search-and-catalog.md section 3.
 */
export const searchDocumentSchema = z.object({
  id: z.string(), // Primary key in Meilisearch (uuid or var_<uuid>)
  variantId: z.string().uuid(),
  productId: z.string().uuid(),
  sku: z.string(),
  slug: z.string(),
  titleI18n: localizedTextSchema,
  title: z.string(),
  description: z.string().default(''),
  brandId: z.string().uuid().nullable().default(null),
  brandName: z.string().nullable().default(null),
  brandSlug: z.string().nullable().default(null),
  categoryId: z.string().uuid(),
  categoryPath: z.array(z.string()).default([]),
  categoryName: z.string().default(''),
  attributes: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
  priceRangeMinor: z.object({
    min: z.number().int().nonnegative(),
    max: z.number().int().nonnegative(),
  }),
  primaryImageUrl: z.string().nullable().default(null),
  /** plan/54 SR-T29: its small copies as a `srcset`; null or missing when it has none. */
  primaryImageSrcSet: z.string().nullable().optional(),
  /**
   * plan/54 SR-P2: false for a photo with its own background, which tiles show edge to edge.
   * Null or missing until the picture was looked at.
   */
  primaryImageIsCutout: z.boolean().nullable().optional(),
  /** plan/54 SR-T20: secondary photo URL loaded only on tile hover/swipe. */
  secondaryImageUrl: z.string().nullable().default(null),
  secondaryImageSrcSet: z.string().nullable().optional(),
  /** plan/54 SR-T20: deduplicated colour swatch hex values across variants (max 8). */
  swatchHexes: z.array(z.string()).default([]),
  /** plan/54 SR-T4: total active variant count so tiles know when to open Quick-Pick vs direct add. */
  variantCount: z.number().int().nonnegative().default(1),
  /** plan/54 SR-T3: explicit root department colour token ('kitchen' | 'home' | 'tech' | 'sport' | 'style'). */
  categoryColorToken: z.string().nullable().default(null),
  /** plan/54 SR-P4: the top-level department, for its written name on tiles. */
  department: productDepartmentSchema.nullable().optional(),
  sellerCount: z.number().int().nonnegative().default(0),
  buyBoxWinnerOfferId: z.string().uuid().nullable().default(null),
  buyBoxPriceMinor: z.number().int().nonnegative().nullable().default(null),
  /** plan/49: campaign of the winning offer; its price is the buy box price unless sold out. */
  buyBoxCampaignName: z.string().nullable().default(null),
  buyBoxCampaignSlug: z.string().nullable().default(null),
  buyBoxCampaignType: z.enum(['event', 'flash']).nullable().default(null),
  buyBoxCampaignEndsAt: z.string().datetime().nullable().default(null),
  buyBoxCampaignSoldOut: z.boolean().default(false),
  /** The winner's own price, struck through beside a campaign price. */
  buyBoxListPriceMinor: z.number().int().nonnegative().nullable().default(null),
  /**
   * plan/54 SR-D20: the best offer costs less than its regular price now (own sale or campaign).
   * This and the three fields below are missing in documents written before them.
   */
  onSale: z.boolean().optional(),
  /** The regular price to strike through beside the best offer's price; null without a sale. */
  buyBoxRegularPriceMinor: z.number().int().nonnegative().nullable().optional(),
  /** Shops whose own offer is on sale (the shop page's "On sale" filter). */
  onSaleSellerSlugs: z.array(z.string()).optional(),
  /** plan/54 SR-D21 M4: units of the best offer, only from 1 to `LOW_STOCK_LIMIT`; else null. */
  buyBoxLowStock: z.number().int().min(1).nullable().optional(),
  buyBoxCurrency: z.string().default('USD'),
  buyBoxWinningSellerName: z.string().nullable().default(null),
  /** C5: largest live volume % of the buy-box seller on this product (search card badge, VP10). */
  buyBoxVolumeMaxBps: z.number().int().min(1).max(5000).nullable().default(null),
  /**
   * plan/43 BM-D6: the buy box seller's rating, null under `SELLER_RATING_MIN_COUNT` ratings.
   * Kept for later sorting; refreshed when the document is reindexed.
   */
  buyBoxSellerRatingAvg: z.number().min(0).max(5).nullable().default(null),
  /** Shop slugs of approved sellers with an active offer (filter for the shop page). */
  sellerSlugs: z.array(z.string()).default([]),
  /** Subset of `sellerSlugs` that have stock (the shop page's "in stock" filter). */
  inStockSellerSlugs: z.array(z.string()).default([]),
  /**
   * Each seller's own offer, so a shop page shows *that* shop's price rather
   * than the buy-box winner's. Sorting/price filters still use the buy-box price.
   */
  sellerOffers: z.array(searchSellerOfferSchema).default([]),
  ratingAvg: z.number().min(0).max(5).default(0), // Reserved for plan/35
  ratingCount: z.number().int().nonnegative().default(0),
  /** Bayesian weighted rating for fair "Top rated" sort (plan/54 SR-T21, REPORT N2). */
  weightedRating: z.number().min(0).max(5).default(0),
  inStock: z.boolean().default(false),
  /** plan/51 DG-T57: the product's kind (card badge) and a flag for the "Digital only" filter. */
  productKind: productKindSchema.default('physical'),
  isDigital: z.boolean().default(false),
  isActive: z.boolean().default(true),
  createdAt: z.number().int(), // Unix timestamp (ms)
  updatedAt: z.number().int(), // Unix timestamp (ms)
});

export type SearchDocument = z.infer<typeof searchDocumentSchema>;

/**
 * A query-string list: `?k=a&k=b` arrives as `['a','b']`, `?k=a` as `'a'` —
 * accept both (the API's query parser does not expand `k[]`).
 */
const queryList = <T extends z.ZodTypeAny>(item: T) =>
  z.preprocess((v) => (v === undefined || Array.isArray(v) ? v : [v]), z.array(item).max(50));

/**
 * Search Query Request Schema.
 * Used by Storefront API (/api/search) and BFF routes.
 */
export const searchQueryRequestSchema = z.object({
  q: z.string().trim().optional(),
  categoryId: z.string().uuid().optional(),
  categoryPath: z.string().trim().optional(),
  brandIds: queryList(z.string().uuid()).optional(),
  /** Filter by brand slug — what the brand facet returns (`facets.brands[].slug`). */
  brandSlugs: queryList(z.string().trim().min(1).max(120)).optional(),
  attributes: z.record(z.array(z.string())).optional(),
  /** Only products this shop sells (shop page). With `inStockOnly`, this shop's stock. */
  sellerSlug: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{0,119}$/)
    .optional(),
  minPrice: z.coerce.number().int().nonnegative().optional(),
  maxPrice: z.coerce.number().int().nonnegative().optional(),
  /** plan/54 SR-T21: minimum product average rating (1–5). */
  minRating: z.coerce.number().min(1).max(5).optional(),
  inStockOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((val) => (val === undefined ? undefined : val === true || val === 'true')),
  /** plan/51 DG-T57: only downloads and licence keys. */
  digitalOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((val) => (val === undefined ? undefined : val === true || val === 'true')),
  /** plan/54 SR-D20: only products on sale; with `sellerSlug`, on sale in that shop. */
  onSaleOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((val) => (val === undefined ? undefined : val === true || val === 'true')),
  sortBy: searchSortBySchema.optional().default('relevance'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(24),
});

export type SearchQueryRequest = z.infer<typeof searchQueryRequestSchema>;

export const searchFacetBucketSchema = z.object({
  value: z.string(),
  label: z.string().optional(),
  count: z.number().int().nonnegative(),
});

export type SearchFacetBucket = z.infer<typeof searchFacetBucketSchema>;

export const searchCategoryFacetSchema = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string().optional(),
  count: z.number().int().nonnegative(),
});

export type SearchCategoryFacet = z.infer<typeof searchCategoryFacetSchema>;

export const searchBrandFacetSchema = z.object({
  /** Brand slug (stable filter value for `brandSlugs`). Kept as `id` for compatibility. */
  id: z.string(),
  slug: z.string(),
  /** Display name resolved from the catalog; falls back to the slug if the brand is gone. */
  name: z.string(),
  count: z.number().int().nonnegative(),
});

export type SearchBrandFacet = z.infer<typeof searchBrandFacetSchema>;

export const searchQueryResponseSchema = z.object({
  hits: z.array(searchDocumentSchema),
  totalHits: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  facets: z.object({
    categories: z.array(searchCategoryFacetSchema).default([]),
    brands: z.array(searchBrandFacetSchema).default([]),
    attributes: z.record(z.array(searchFacetBucketSchema)).default({}),
    priceStats: z
      .object({
        min: z.number().int().nonnegative(),
        max: z.number().int().nonnegative(),
      })
      .default({ min: 0, max: 0 }),
  }),
  zeroResults: z.boolean().default(false),
  suggestion: z.string().nullable().optional(),
});

export type SearchQueryResponse = z.infer<typeof searchQueryResponseSchema>;

/**
 * `GET /catalog/v1/search/suggest` — header autocomplete (plan/11 "Autocomplete").
 * Small, not per-user, edge-cacheable. Owner-approved shape (D12, 2026-11-18).
 */
export const SEARCH_SUGGEST_MIN_LENGTH = 2;
export const SEARCH_SUGGEST_MAX_LENGTH = 64;

export const searchSuggestRequestSchema = z.object({
  q: z.string().trim().min(SEARCH_SUGGEST_MIN_LENGTH).max(SEARCH_SUGGEST_MAX_LENGTH),
  /** Department scope from the header select (a root category slug). */
  categoryPath: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{0,119}$/)
    .optional(),
  locale: z
    .string()
    .trim()
    .regex(/^[a-z]{2}$/)
    .optional()
    .default('en'),
});
export type SearchSuggestRequest = z.infer<typeof searchSuggestRequestSchema>;

/** `[start, end)` character ranges in `text` that match the query. */
export const searchHighlightRangeSchema = z.tuple([
  z.number().int().nonnegative(),
  z.number().int().nonnegative(),
]);

export const searchSuggestionSchema = z.object({
  text: z.string(),
  highlight: z.array(searchHighlightRangeSchema),
});
export type SearchSuggestion = z.infer<typeof searchSuggestionSchema>;

export const searchSuggestCategorySchema = z.object({
  slug: z.string(),
  /** Root → leaf slugs; the storefront URL is `/c/${path.join('/')}`. */
  path: z.array(z.string()).min(1),
  name: z.string(),
  count: z.number().int().nonnegative(),
  /** plan/54 SR-T3: colour staff gave the department; null = from its name. */
  colorToken: z.string().nullable().optional(),
});
export type SearchSuggestCategory = z.infer<typeof searchSuggestCategorySchema>;

export const searchSuggestProductSchema = z.object({
  productId: z.string(),
  slug: z.string(),
  title: z.string(),
  imageUrl: z.string().nullable(),
  /** Buy-box price (falls back to the lowest offer price); null when nothing is on offer. */
  priceMinor: z.number().int().nonnegative().nullable(),
  currency: z.string(),
  /** Root → leaf slugs; gives the tile its department colour (plan/54 SR-P3). */
  categoryPath: z.array(z.string()).default([]),
  /** plan/54 SR-T3: colour staff gave the department; null = from its name. */
  colorToken: z.string().nullable().optional(),
});
export type SearchSuggestProduct = z.infer<typeof searchSuggestProductSchema>;

/** plan/54 SR-D21 M3: a brand with products for sale, linked to its page. */
export const searchSuggestBrandSchema = z.object({
  slug: z.string(),
  name: z.string(),
  count: z.number().int().positive(),
});
export type SearchSuggestBrand = z.infer<typeof searchSuggestBrandSchema>;

export const SEARCH_SUGGEST_LIMITS = {
  suggestions: 5,
  categories: 3,
  brands: 3,
  products: 4,
} as const;

export const searchSuggestResponseSchema = z.object({
  query: z.string(),
  suggestions: z.array(searchSuggestionSchema).max(SEARCH_SUGGEST_LIMITS.suggestions),
  categories: z.array(searchSuggestCategorySchema).max(SEARCH_SUGGEST_LIMITS.categories),
  brands: z.array(searchSuggestBrandSchema).max(SEARCH_SUGGEST_LIMITS.brands).default([]),
  products: z.array(searchSuggestProductSchema).max(SEARCH_SUGGEST_LIMITS.products),
});
export type SearchSuggestResponse = z.infer<typeof searchSuggestResponseSchema>;

import { fitSummarySchema, publicSizeChartSchema } from './size-charts.js';
import { z } from 'zod';
import { localizedTextSchema, mediaVariantsSchema } from './catalog.js';
import { productDescriptionDocSchema } from './catalog-description.js';
import { productKindSchema } from './digital.js';
import { sellerReplyBucketSchema } from './messaging.js';
import { storefrontShopPolicySchema } from './shop-policy.js';
import { aisleColorTokenSchema } from './wishlist.js';

export const storefrontProductOfferSchema = z.object({
  id: z.string().uuid(),
  sellerId: z.string().uuid(),
  sellerName: z.string(),
  sellerSlug: z.string().nullable().default(null),
  isSellerVerified: z.boolean().default(false),
  /** plan/43 BM-D6; shown only from `SELLER_RATING_MIN_COUNT` ratings. */
  sellerRatingAvg: z.number().min(0).max(5).default(0),
  sellerRatingCount: z.number().int().nonnegative().default(0),
  sellerReplyBucket: sellerReplyBucketSchema.nullable().optional(),
  /** plan/53 SD-T22: the seller's policy in force (null when none saved). */
  sellerPolicy: storefrontShopPolicySchema.nullable().optional(),
  variantId: z.string().uuid(),
  priceMinor: z.number().int().nonnegative(),
  salePriceMinor: z.number().int().nonnegative().nullable().default(null),
  saleEndsAt: z.string().datetime().nullable().default(null),
  /** Campaign price (plan/49 CM-T6). `soldOut`: the own price applies, the buyer is told why. */
  campaign: z
    .object({
      name: z.string(),
      slug: z.string().nullable().default(null),
      type: z.enum(['event', 'flash']).nullable().default(null),
      priceMinor: z.number().int().nonnegative(),
      endsAt: z.string().datetime(),
      soldOut: z.boolean(),
      dealClaimedPct: z.number().int().min(0).max(100).nullable().default(null),
    })
    .nullable()
    .default(null),
  currency: z.string(),
  condition: z.string(),
  conditionNotes: z.string().nullable().default(null),
  handlingDays: z.number().int().default(1),
  changedMindReturnable: z.boolean().optional(),
  /** plan/54 SR-P16: the shown price is the lowest of the last 30 days, and it did cost more. */
  lowestIn30Days: z.boolean().optional(),
  inStock: z.boolean().default(true),
  availableQuantity: z.number().int().nonnegative().default(0),
});

export type StorefrontProductOffer = z.infer<typeof storefrontProductOfferSchema>;

export const storefrontVariantOptionValueSchema = z.object({
  optionTypeId: z.string().uuid(),
  optionValueId: z.string().uuid(),
  optionTypeCode: z.string(),
  optionTypeName: localizedTextSchema,
  optionValueCode: z.string(),
  optionValueName: localizedTextSchema,
  hexColor: z.string().nullable().default(null),
  imageKey: z.string().nullable().default(null),
});

export type StorefrontVariantOptionValue = z.infer<typeof storefrontVariantOptionValueSchema>;

export const storefrontVariantSchema = z.object({
  id: z.string().uuid(),
  sku: z.string(),
  comboSignature: z.string(),
  status: z.string(),
  optionValues: z.array(storefrontVariantOptionValueSchema).default([]),
  buyBoxOfferId: z.string().uuid().nullable().default(null),
  buyBoxPriceMinor: z.number().int().nonnegative().nullable().default(null),
  inStock: z.boolean().default(false),
  /**
   * Why there is nothing to buy although a seller has an offer: sold out or not stocked yet, or a
   * digital offer whose files staff still check. Empty with offers, or when nobody sells it.
   */
  noOfferReason: z.enum(['out_of_stock', 'in_review']).nullable().optional(),
  offers: z.array(storefrontProductOfferSchema).default([]),
});

export type StorefrontVariant = z.infer<typeof storefrontVariantSchema>;

/**
 * Buyer-visible media (`active` only). `optionValueIds` empty = shown for every
 * variant; tagged = shown when the selected variant has those values
 * (plan/26 section 5 resolution).
 */
export const storefrontMediaAssetSchema = z.object({
  id: z.string().uuid(),
  ownerType: z.string(),
  ownerId: z.string().uuid(),
  kind: z.enum(['image', 'video']),
  url: z.string(),
  /** Video poster frame (absolute URL). */
  posterUrl: z.string().nullable().default(null),
  /** Responsive renditions; URLs inside are already absolute. */
  variants: mediaVariantsSchema.nullable().default(null),
  blurhash: z.string().nullable().default(null),
  /** plan/54 SR-P2: false for a photo with its own background. */
  isCutout: z.boolean().nullable().optional(),
  altI18n: localizedTextSchema.nullable().default(null),
  width: z.number().int().nullable().default(null),
  height: z.number().int().nullable().default(null),
  position: z.number().int().default(0),
  optionValueIds: z.array(z.string().uuid()).default([]),
});

export type StorefrontMediaAsset = z.infer<typeof storefrontMediaAssetSchema>;

/** One picker on the PDP — a variant axis, in `product_option.position` order (plan/26 section 4). */
export const storefrontProductOptionSchema = z.object({
  optionTypeId: z.string().uuid(),
  code: z.string(),
  nameI18n: localizedTextSchema,
  /** Values used by at least one active variant, in display order. */
  values: z.array(
    z.object({
      id: z.string().uuid(),
      code: z.string(),
      nameI18n: localizedTextSchema,
      hexColor: z.string().nullable().default(null),
      swatchImageUrl: z.string().nullable().default(null),
    }),
  ),
});

export type StorefrontProductOption = z.infer<typeof storefrontProductOptionSchema>;

/** Rich-text description per locale (TipTap doc, validated server-side — never raw HTML). */
export const storefrontDescriptionSchema = z.record(z.string(), productDescriptionDocSchema);

export const storefrontProductDetailSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  titleI18n: localizedTextSchema,
  descriptionI18n: storefrontDescriptionSchema.nullable().default(null),
  categoryId: z.string().uuid(),
  categoryName: localizedTextSchema,
  categorySlug: z.string(),
  categoryPath: z.array(z.string()).default([]),
  /** plan/54 SR-T3: colour staff gave the department; null = from its name. */
  categoryColorToken: aisleColorTokenSchema.nullable().optional(),
  brandId: z.string().uuid().nullable().default(null),
  brandName: z.string().nullable().default(null),
  brandSlug: z.string().nullable().default(null),
  basePriceMinor: z.number().int().nonnegative().nullable().default(null),
  currency: z.string().default('USD'),
  options: z.array(storefrontProductOptionSchema).default([]),
  variants: z.array(storefrontVariantSchema).default([]),
  media: z.array(storefrontMediaAssetSchema).default([]),
  /** Default selection: first buyable variant (buy-box winner in stock), else the first. */
  selectedVariantId: z.string().uuid().nullable().default(null),
  /** plan/47 RT-D1, RT-D10: return window in days and category-level changed-mind rule. */
  returnWindowDays: z.number().int().positive().optional(),
  changedMindReturnable: z.boolean().optional(),
  /** plan/51 DG-T59: a digital product shows instant delivery and the refund rule instead. */
  kind: productKindSchema.default('physical'),
  ratingAvg: z.number().default(0),
  ratingCount: z.number().default(0),
  /** plan/54 SR-T22: size tables for this product, and how buyers say it fits. */
  sizeCharts: z.array(publicSizeChartSchema).default([]),
  fit: fitSummarySchema.nullable().default(null),
});

export type StorefrontProductDetail = z.infer<typeof storefrontProductDetailSchema>;

/** One product a shop sells — grouped from its offers on that product's variants. */
export const storefrontShopProductSchema = z.object({
  productId: z.string().uuid(),
  slug: z.string(),
  titleI18n: localizedTextSchema,
  brandName: z.string().nullable().default(null),
  primaryImageUrl: z.string().nullable().default(null),
  /** This shop's price: lowest in-stock offer (sale price if on sale), else lowest offer. */
  priceMinor: z.number().int().nonnegative(),
  listPriceMinor: z.number().int().nonnegative().nullable().default(null),
  /** Campaign of this offer: `priceMinor` is its price, or its deal units are gone (`campaignSoldOut`). */
  campaignName: z.string().nullable().default(null),
  campaignSlug: z.string().nullable().default(null),
  campaignType: z.enum(['event', 'flash']).nullable().default(null),
  campaignEndsAt: z.string().datetime().nullable().default(null),
  campaignSoldOut: z.boolean().default(false),
  currency: z.string(),
  inStock: z.boolean(),
});

export type StorefrontShopProduct = z.infer<typeof storefrontShopProductSchema>;

export const SHOP_PAGE_SIZE = 24;
export const storefrontShopSortSchema = z.enum(['newest', 'price_asc', 'price_desc']);
export type StorefrontShopSort = z.infer<typeof storefrontShopSortSchema>;

/** `GET /catalog/v1/sellers/:slug` query. */
export const storefrontShopQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  sort: storefrontShopSortSchema.default('newest'),
});

export type StorefrontShopQuery = z.infer<typeof storefrontShopQuerySchema>;

/**
 * Public shop: profile + one page of its products. Only `approved` sellers
 * have a public shop (others 404).
 */
export const storefrontSellerProfileSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  storeName: z.string(),
  description: z.string().nullable().default(null),
  logoUrl: z.string().nullable().default(null),
  bannerUrl: z.string().nullable().default(null),
  isVerified: z.boolean().default(false),
  /** plan/43 BM-D6; shown only from `SELLER_RATING_MIN_COUNT` ratings. */
  ratingAvg: z.number().min(0).max(5).default(0),
  ratingCount: z.number().int().nonnegative().default(0),
  replyBucket: sellerReplyBucketSchema.nullable().optional(),
  /** plan/53 SD-T22: shop policies section (null when none saved). */
  policy: storefrontShopPolicySchema.nullable().optional(),
  country: z.string().default('US'),
  /** ISO timestamp the shop opened ("Selling since"). */
  createdAt: z.string(),
  productCount: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
  products: z.array(storefrontShopProductSchema).default([]),
});

export type StorefrontSellerProfile = z.infer<typeof storefrontSellerProfileSchema>;

/**
 * Public brand entry in the brand directory (`/brands`).
 * Only active brands with productCount > 0 are included.
 */
export const storefrontBrandItemSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  displayNameI18n: localizedTextSchema.nullable().default(null),
  logoUrl: z.string().nullable().default(null),
  productCount: z.number().int().positive(),
});

export type StorefrontBrandItem = z.infer<typeof storefrontBrandItemSchema>;

export const storefrontBrandDirectorySchema = z.object({
  brands: z.array(storefrontBrandItemSchema),
});

export type StorefrontBrandDirectory = z.infer<typeof storefrontBrandDirectorySchema>;

/**
 * Response for `GET /catalog/v1/brands/:slug`.
 * Discriminated union handling canonical brand resolution vs 308 redirect target.
 */
export const storefrontBrandDetailSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('canonical'),
    brand: z.object({
      id: z.string().uuid(),
      name: z.string(),
      slug: z.string(),
      displayNameI18n: localizedTextSchema.nullable().default(null),
      logoUrl: z.string().nullable().default(null),
      productCount: z.number().int().nonnegative(),
    }),
  }),
  z.object({
    kind: z.literal('redirect'),
    canonicalSlug: z.string(),
  }),
]);

export type StorefrontBrandDetail = z.infer<typeof storefrontBrandDetailSchema>;

// --- Home department tiles (plan/40 section 5.2) ---
/**
 * `GET /catalog/v1/home/department-tiles?departments=a,b,c` — the storefront's
 * curated, ordered root slugs (comma-separated, 1–8). Unknown or inactive
 * slugs are skipped, never an error.
 */
export const homeDepartmentTilesQuerySchema = z.object({
  departments: z
    .string()
    .max(400)
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().min(1).max(64)).min(1).max(8)),
});

export type HomeDepartmentTilesQuery = z.infer<typeof homeDepartmentTilesQuerySchema>;

export const departmentTileSubCategorySchema = z.object({
  slug: z.string(),
  nameI18n: localizedTextSchema,
  imageUrl: z.string().nullable().default(null),
});

export const departmentTileSchema = z.object({
  departmentSlug: z.string(),
  departmentNameI18n: localizedTextSchema,
  subCategories: z.array(departmentTileSubCategorySchema),
});

export const homeDepartmentTilesResponseSchema = z.object({
  tiles: z.array(departmentTileSchema),
});

export type DepartmentTileSubCategory = z.infer<typeof departmentTileSubCategorySchema>;
export type DepartmentTile = z.infer<typeof departmentTileSchema>;
export type HomeDepartmentTilesResponse = z.infer<typeof homeDepartmentTilesResponseSchema>;

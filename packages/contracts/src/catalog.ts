import { mediaBackgroundSchema } from './image-background.js';
import { z } from 'zod';
import { effectiveTaxCodeSchema, taxCodeSchema } from './tax.js';
import { ALLOWED_MEDIA_MIME_TYPES } from './media-type.js';
import { productKindSchema } from './digital.js';

/**
 * Catalog contracts. User-facing names are **localized fields** (`24` section 5):
 * `{ "en": "Phones" }` — the default locale (`en`) is required.
 */
export const localizedTextSchema = z
  .record(z.string().min(2).max(12), z.string().trim().min(1).max(200))
  .refine((v) => typeof v['en'] === 'string' && v['en'].length > 0, {
    message: 'a value for the default locale ("en") is required',
  });
export type LocalizedText = z.infer<typeof localizedTextSchema>;

/**
 * Slugs we won't hand out to any catalog entity — they shadow (or will shadow)
 * a storefront / admin route segment, or are structurally unsafe. Exact match
 * only, after lower-casing: `new-arrivals` is fine, `new` is not. Extend as
 * storefront routes are added.
 */
export const RESERVED_SLUGS = [
  'admin',
  'api',
  'auth',
  'login',
  'logout',
  'signin',
  'signup',
  'register',
  'account',
  'cart',
  'checkout',
  'order',
  'orders',
  'wishlist',
  'search',
  'settings',
  'help',
  'about',
  'contact',
  'terms',
  'privacy',
  'sitemap',
  'robots',
  'favicon',
  'assets',
  'static',
  'public',
  'c',
  'p',
  'b',
  'category',
  'categories',
  'product',
  'products',
  'brand',
  'brands',
  'collection',
  'collections',
  'new',
  'edit',
  'create',
  'delete',
  'index',
  'null',
  'undefined',
] as const;
const RESERVED_SLUG_SET: ReadonlySet<string> = new Set(RESERVED_SLUGS);
export const isReservedSlug = (s: string): boolean => RESERVED_SLUG_SET.has(s.trim().toLowerCase());

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lowercase letters, digits and single hyphens only')
  .refine((s) => !RESERVED_SLUG_SET.has(s), 'that slug is reserved');

export const categoryBrandRequirementSchema = z.enum(['required', 'optional', 'none']);
export type CategoryBrandRequirement = z.infer<typeof categoryBrandRequirementSchema>;

export const categoryMediaRulesSchema = z.object({
  minImages: z.number().int().min(0).max(50).optional(),
  maxImages: z.number().int().min(1).max(100).optional(),
  minVideos: z.number().int().min(0).max(10).optional(),
  maxVideos: z.number().int().min(0).max(20).optional(),
  allowVideo: z.boolean().optional(),
  requireSizeChart: z.boolean().optional(),
  maxVideoDurationS: z.number().int().min(1).max(120).optional(),
});
export type CategoryMediaRules = z.infer<typeof categoryMediaRulesSchema>;

export const DEFAULT_CATEGORY_MEDIA_RULES: CategoryMediaRules = {
  minImages: 0,
  maxImages: 100,
  minVideos: 0,
  maxVideos: 20,
  allowVideo: true,
  requireSizeChart: false,
  maxVideoDurationS: 120,
};

export const createCategoryRequestSchema = z.object({
  slug: slugSchema,
  name: localizedTextSchema,
  parentId: z.string().uuid().nullish(),
  position: z.number().int().min(0).max(100_000).optional(),
  isActive: z.boolean().optional(),
  brandRequirement: categoryBrandRequirementSchema.optional(),
  mediaRules: categoryMediaRulesSchema.nullable().optional(),
  /** plan/33 TX-T3: null = inherit from the parent (or general goods at a root). */
  taxCode: taxCodeSchema.nullable().optional(),
  /** plan/47 RT-T4: null = inherit from parent (root default true). */
  changedMindReturnable: z.boolean().nullable().optional(),
  /** plan/54 SR-T3: palette token name ('kitchen' | 'home' | 'tech' | 'sport' | 'style'). */
  colorToken: z.enum(['kitchen', 'home', 'tech', 'sport', 'style']).nullable().optional(),
});
export type CreateCategoryRequest = z.infer<typeof createCategoryRequestSchema>;

/**
 * Any field of a category. Passing `parentId` reparents it in place (same as
 * `POST …/:id/move`, which stays for drag-reorder); omit the key to leave the
 * parent untouched, send `null` to move it to a root.
 */
export const updateCategoryRequestSchema = z
  .object({
    slug: slugSchema,
    name: localizedTextSchema,
    parentId: z.string().uuid().nullable(),
    position: z.number().int().min(0).max(100_000),
    isActive: z.boolean(),
    brandRequirement: categoryBrandRequirementSchema,
    mediaRules: categoryMediaRulesSchema.nullable().optional(),
    taxCode: taxCodeSchema.nullable(),
    changedMindReturnable: z.boolean().nullable(),
    colorToken: z.enum(['kitchen', 'home', 'tech', 'sport', 'style']).nullable(),
  })
  .partial()
  .extend({
    /**
     * Optimistic-concurrency guard: the `updatedAt` the client last read for
     * this row. If it no longer matches the stored value the update is rejected
     * with `409 CONFLICT`, so a stale edit form can't silently overwrite a
     * newer change. Omit to skip the check.
     */
    expectedUpdatedAt: z.string().optional(),
  });
export type UpdateCategoryRequest = z.infer<typeof updateCategoryRequestSchema>;

export const moveCategoryRequestSchema = z.object({
  parentId: z.string().uuid().nullable(),
  position: z.number().int().min(0).max(100_000).optional(),
});
export type MoveCategoryRequest = z.infer<typeof moveCategoryRequestSchema>;

/**
 * Drag-reorder result: after the call every id in `orderedIds` is a direct child
 * of `parentId` (a root when `null`), in exactly that order (`position = index`).
 * Send the complete new child list for the one parent that changed.
 */
export const reorderCategoriesRequestSchema = z.object({
  parentId: z.string().uuid().nullable(),
  orderedIds: z.array(z.string().uuid()).min(1).max(2000),
});
export type ReorderCategoriesRequest = z.infer<typeof reorderCategoriesRequestSchema>;

/** Admin category list filter — which lifecycle slice to return. */
export const categoryListStatusSchema = z.enum(['active', 'archived', 'all']).default('active');
export type CategoryListStatus = z.infer<typeof categoryListStatusSchema>;

export const categorySchema = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  slug: z.string(),
  name: localizedTextSchema,
  /** Materialized ltree path of id segments (root→self). Depth = segment count. */
  path: z.string(),
  depth: z.number().int().positive(),
  position: z.number().int(),
  isActive: z.boolean(),
  brandRequirement: categoryBrandRequirementSchema,
  mediaRules: categoryMediaRulesSchema.nullable().optional(),
  /** plan/33 TX-T3: own Stripe tax code; null = inherited (see `resolveTaxCode`). */
  taxCode: z.string().nullable(),
  /** plan/47 RT-T4: own changed-mind returnable flag; null = inherited (root default true). */
  changedMindReturnable: z.boolean().nullable().optional(),
  /** plan/54 SR-T3: palette token name ('kitchen' | 'home' | 'tech' | 'sport' | 'style'). */
  colorToken: z.enum(['kitchen', 'home', 'tech', 'sport', 'style']).nullable().optional(),
  /** Soft-delete marker. `null` = live; an ISO timestamp = archived. */
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Category = z.infer<typeof categorySchema>;

// ── Brands ───────────────────────────────────────────────────────────────────

export const brandStatusSchema = z.enum(['pending', 'active', 'rejected']);
export type BrandStatus = z.infer<typeof brandStatusSchema>;

const brandNameSchema = z.string().trim().min(1).max(120);

export const brandAliasSchema = z.object({
  id: z.string(),
  alias: z.string(),
  createdAt: z.string(),
});
export type BrandAlias = z.infer<typeof brandAliasSchema>;

export const brandSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  displayName: localizedTextSchema.nullable(),
  logoKey: z.string().nullable(),
  status: brandStatusSchema,
  isRestricted: z.boolean(),
  mergedIntoBrandId: z.string().nullable(),
  mergedIntoBrandName: z.string().nullable().optional(),
  /** Soft-deleted right now — distinct from `status`, which is a live
   * row's own moderation state. Only meaningful on a `get()` response
   * (list responses are always scoped to one lifecycle already, so it's
   * always `false`/`true` uniformly there and not worth reading). */
  archived: z.boolean(),
  aliases: z.array(brandAliasSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Brand = z.infer<typeof brandSchema>;

export const createBrandRequestSchema = z.object({
  name: brandNameSchema,
  slug: slugSchema.optional(),
  displayName: localizedTextSchema.optional(),
  status: brandStatusSchema.optional(),
  isRestricted: z.boolean().optional(),
  aliases: z.array(brandNameSchema).max(50).optional(),
});
export type CreateBrandRequest = z.infer<typeof createBrandRequestSchema>;

export const updateBrandRequestSchema = z
  .object({
    name: brandNameSchema,
    slug: slugSchema,
    displayName: localizedTextSchema.nullable(),
    logoKey: z.string().max(500).nullable(),
    status: brandStatusSchema,
    isRestricted: z.boolean(),
  })
  .partial()
  .extend({
    /**
     * Optimistic-concurrency guard: the `updatedAt` the client last read for
     * this row. If it no longer matches the stored value the update is rejected
     * with `409 CONFLICT`, so a stale edit form can't silently overwrite a
     * newer change. Omit to skip the check. Mirrors `updateCategoryRequestSchema`'s
     * own field — same risk (concurrent edits by multiple staff), same guard.
     */
    expectedUpdatedAt: z.string().optional(),
  });
export type UpdateBrandRequest = z.infer<typeof updateBrandRequestSchema>;

export const addBrandAliasRequestSchema = z.object({ alias: brandNameSchema });
export type AddBrandAliasRequest = z.infer<typeof addBrandAliasRequestSchema>;

export const mergeBrandRequestSchema = z.object({ intoBrandId: z.string().uuid() });
export type MergeBrandRequest = z.infer<typeof mergeBrandRequestSchema>;

// ── Option types & values (plan/26 section 1, section 3) ───────────────────────────────────

/** `select` = fixed value list; `swatch` = same, with a colour/image chip. */
export const optionDataTypeSchema = z.enum(['select', 'text', 'number', 'bool', 'swatch']);
export type OptionDataType = z.infer<typeof optionDataTypeSchema>;

export const optionStatusSchema = z.enum(['active', 'deprecated']);
export type OptionStatus = z.infer<typeof optionStatusSchema>;

/** Latin slug for matching/URLs: lowercase, digits, single `-`/`_` between. */
const optionCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, 'lowercase letters, digits and single - or _ only');

const swatchHexSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'a #rrggbb hex colour')
  .transform((v) => v.toLowerCase());

export const optionValueSchema = z.object({
  id: z.string(),
  optionTypeId: z.string(),
  code: z.string(),
  label: localizedTextSchema,
  swatchHex: z.string().nullable(),
  swatchImageKey: z.string().nullable(),
  position: z.number().int(),
  status: optionStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OptionValue = z.infer<typeof optionValueSchema>;

export const optionTypeSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: localizedTextSchema,
  dataType: optionDataTypeSchema,
  hasSwatch: z.boolean(),
  status: optionStatusSchema,
  /** Soft-deleted right now — distinct from `status`, which is a live
   * row's own moderation state. Only meaningful on a `get()` response
   * (list responses are always scoped to one lifecycle already, so it's
   * always `false`/`true` uniformly there and not worth reading). */
  archived: z.boolean(),
  values: z.array(optionValueSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OptionType = z.infer<typeof optionTypeSchema>;

const optionValueInputSchema = z.object({
  code: optionCodeSchema,
  label: localizedTextSchema,
  swatchHex: swatchHexSchema.nullish(),
  swatchImageKey: z.string().max(500).nullish(),
  position: z.number().int().min(0).max(100_000).optional(),
});

export const createOptionTypeRequestSchema = z.object({
  code: optionCodeSchema,
  name: localizedTextSchema,
  dataType: optionDataTypeSchema.optional(),
  hasSwatch: z.boolean().optional(),
  values: z.array(optionValueInputSchema).max(500).optional(),
});
export type CreateOptionTypeRequest = z.infer<typeof createOptionTypeRequestSchema>;

export const updateOptionTypeRequestSchema = z
  .object({
    code: optionCodeSchema,
    name: localizedTextSchema,
    dataType: optionDataTypeSchema,
    hasSwatch: z.boolean(),
    status: optionStatusSchema,
  })
  .partial()
  .extend({
    /** Optimistic-concurrency guard, same shape as `updateBrandRequestSchema`'s
     * own field — the `updatedAt` the client last read for this row. If it no
     * longer matches the stored value the update is rejected with `409
     * CONFLICT`. Omit to skip the check. */
    expectedUpdatedAt: z.string().optional(),
  });
export type UpdateOptionTypeRequest = z.infer<typeof updateOptionTypeRequestSchema>;

export const addOptionValueRequestSchema = optionValueInputSchema;
export type AddOptionValueRequest = z.infer<typeof addOptionValueRequestSchema>;

export const updateOptionValueRequestSchema = z
  .object({
    code: optionCodeSchema,
    label: localizedTextSchema,
    swatchHex: swatchHexSchema.nullable(),
    swatchImageKey: z.string().max(500).nullable(),
    position: z.number().int().min(0).max(100_000),
    status: optionStatusSchema,
  })
  .partial();
export type UpdateOptionValueRequest = z.infer<typeof updateOptionValueRequestSchema>;

// ── Value sets (managed value lists — plan/26 section 2.1) ──────────────────────────

export const valueSetListStatusSchema = z.enum(['active', 'archived', 'all']);
export type ValueSetListStatus = z.infer<typeof valueSetListStatusSchema>;

const valueSetNameSchema = z.string().trim().min(1).max(120);
const positionField = z.number().int().min(0).max(100_000);

export const valueSetItemSchema = z.object({
  optionValueId: z.string(),
  optionTypeId: z.string(),
  code: z.string(),
  label: localizedTextSchema,
  position: z.number().int(),
});
export type ValueSetItem = z.infer<typeof valueSetItemSchema>;

export const valueSetSchema = z.object({
  id: z.string(),
  name: z.string(),
  optionTypeId: z.string(),
  items: z.array(valueSetItemSchema),
  deletedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ValueSet = z.infer<typeof valueSetSchema>;

const valueSetItemInputSchema = z.object({
  optionValueId: z.string().uuid(),
  position: positionField.optional(),
});

export const createValueSetRequestSchema = z.object({
  name: valueSetNameSchema,
  optionTypeId: z.string().uuid(),
  items: z.array(valueSetItemInputSchema).max(1000).optional(),
});
export type CreateValueSetRequest = z.infer<typeof createValueSetRequestSchema>;

export const updateValueSetRequestSchema = z.object({
  name: valueSetNameSchema,
  expectedUpdatedAt: z.string().optional(),
});
export type UpdateValueSetRequest = z.infer<typeof updateValueSetRequestSchema>;

export const addValueSetItemRequestSchema = valueSetItemInputSchema;
export type AddValueSetItemRequest = z.infer<typeof addValueSetItemRequestSchema>;

export const reorderValueSetItemsRequestSchema = z.object({
  orderedOptionValueIds: z
    .array(z.string().uuid())
    .min(1)
    .max(1000)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: 'orderedOptionValueIds must not contain duplicate IDs',
    }),
});
export type ReorderValueSetItemsRequest = z.infer<typeof reorderValueSetItemsRequestSchema>;

// ── Category options (per-category option config — plan/26 section 2.1) ─────────────

export const optionApplicabilitySchema = z.enum(['required', 'optional', 'not_applicable']);
export type OptionApplicability = z.infer<typeof optionApplicabilitySchema>;

export const valueSourceSchema = z.enum(['predefined', 'open', 'hybrid']);
export type ValueSource = z.infer<typeof valueSourceSchema>;

export const categoryOptionSchema = z.object({
  categoryId: z.string(),
  optionTypeId: z.string(),
  /** The option type's `code`, denormalised for display. */
  optionTypeCode: z.string(),
  applicability: optionApplicabilitySchema,
  isVariantAxis: z.boolean(),
  valueSource: valueSourceSchema,
  valueSetId: z.string().nullable(),
  priceImpact: z.boolean(),
  position: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CategoryOption = z.infer<typeof categoryOptionSchema>;

/**
 * Upsert body for `PUT …/categories/:categoryId/options/:optionTypeId`. All
 * fields optional; on first write the model defaults apply (`optional`,
 * `is_variant_axis = true`, `value_source = open`, no set, no price impact).
 * A non-`open` source requires `valueSetId`; `open` forbids it (server-checked).
 */
export const putCategoryOptionRequestSchema = z.object({
  applicability: optionApplicabilitySchema.optional(),
  isVariantAxis: z.boolean().optional(),
  valueSource: valueSourceSchema.optional(),
  valueSetId: z.string().uuid().nullable().optional(),
  priceImpact: z.boolean().optional(),
  position: positionField.optional(),
  /** Optimistic-concurrency guard, same shape as `updateBrandRequestSchema`'s
   * own field — the `updatedAt` the client last read for this row. If it no
   * longer matches the stored value the update is rejected with `409
   * CONFLICT`. Omit to skip the check. */
  expectedUpdatedAt: z.string().optional(),
});
export type PutCategoryOptionRequest = z.infer<typeof putCategoryOptionRequestSchema>;

// ── Products (plan/26 section 1–2) ─────────────────────────────────────────────────

export const productStatusSchema = z.enum(['draft', 'pending', 'active', 'archived']);
export type ProductStatus = z.infer<typeof productStatusSchema>;

export const productListStatusSchema = z.enum(['all', 'active', 'pending', 'draft', 'archived']);
export type ProductListStatus = z.infer<typeof productListStatusSchema>;

export const productOriginSchema = z.enum(['all', '1p', '3p']);
export type ProductOrigin = z.infer<typeof productOriginSchema>;

import { currencySchema, offerCurrencySchema, type Currency } from './currency.js';
export { currencySchema, type Currency };
export * from './catalog-description.js';
import { productDescriptionSchema } from './catalog-description.js';

export const PRODUCT_BASE_PRICE_MAX_MINOR = 99_999_900; // $999,999.00
export const PRODUCT_REJECTION_NOTE_MAX = 2_000;
export const VARIANT_DIM_MAX_MM = 100_000; // 100 meters
export const VARIANT_BULK_GENERATE_MAX = 600;
export const VARIANT_WEIGHT_MAX_G = 10_000_000;
export const VARIANT_SKU_MAX = 64;

/** Non-negative integer minor units (cents). Carried as a string in views. */
const priceMinorSchema = z.number().int().min(0).max(PRODUCT_BASE_PRICE_MAX_MINOR);

export const productSpecSchema = z
  .object({
    rejectionNote: z.string().trim().max(PRODUCT_REJECTION_NOTE_MAX).optional(),
    rejectedAt: z.string().optional(),
    _previousStatus: productStatusSchema.optional(),
  })
  .passthrough();
export type ProductSpec = z.infer<typeof productSpecSchema>;

// ── Shadow Drafts & Product Review Governance (plan/32 §6) ──────────────────

export const shadowDraftStatusSchema = z.enum([
  'pending_review',
  'approved',
  'rejected',
  'cancelled',
]);
export type ShadowDraftStatus = z.infer<typeof shadowDraftStatusSchema>;

export const shadowDraftOwnerTypeSchema = z.enum(['product', 'offer', 'stock']);
export type ShadowDraftOwnerType = z.infer<typeof shadowDraftOwnerTypeSchema>;

export const productShadowDraftDtoSchema = z.object({
  id: z.string().uuid(),
  ownerType: shadowDraftOwnerTypeSchema,
  ownerId: z.string().uuid(),
  productId: z.string().uuid(),
  productTitle: localizedTextSchema.optional(),
  productSlug: z.string().optional(),
  productCoverUrl: z.string().nullable().optional(),
  status: shadowDraftStatusSchema,
  snapshot: z.record(z.unknown()),
  changedFields: z.array(z.string()),
  proposedBy: z.string().uuid(),
  proposedByType: z.enum(['seller', 'staff']),
  proposedByName: z.string().optional(),
  rejectionReason: z.string().max(100).nullable().optional(),
  lastReviewNote: z.string().nullable().optional(),
  reviewedBy: z.string().uuid().nullable().optional(),
  reviewedAt: z.string().datetime().nullable().optional(),
  appliedAt: z.string().datetime().nullable().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ProductShadowDraftDto = z.infer<typeof productShadowDraftDtoSchema>;

/** A photo of a seller's proposal, as the seller's form shows it. */
export const proposalPhotoSchema = z.object({
  id: z.string(),
  url: z.string(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  /** Null while its background was never looked at (plan/54 SR9). */
  background: mediaBackgroundSchema.nullish(),
});
export type ProposalPhoto = z.infer<typeof proposalPhotoSchema>;

export const productSchema = z.object({
  id: z.string(),
  categoryId: z.string(),
  brandId: z.string().nullable(),
  title: localizedTextSchema,
  description: productDescriptionSchema.nullable(),
  slug: z.string(),
  status: productStatusSchema,
  basePriceMinor: z.string().nullable(),
  currency: z.string().nullable(),
  spec: productSpecSchema.default({}),
  proposedBySellerId: z.string().nullable(),
  lastReviewNote: z.string().nullable().optional(),
  /** plan/33 TX-T3: own Stripe tax code (overrides the category); null = from the category. */
  taxCode: z.string().nullable(),
  /** plan/51 DG-T4: physical, digital file or licence key. */
  kind: productKindSchema.optional(),
  /** The code used for tax and where it comes from; set on single-product reads. */
  effectiveTaxCode: effectiveTaxCodeSchema.optional(),
  shadowDraft: productShadowDraftDtoSchema.nullable().optional(),
  /** Set on a seller's own proposals only. */
  photos: z.array(proposalPhotoSchema).optional(),
  archivedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Product = z.infer<typeof productSchema>;

export const createProductRequestSchema = z.object({
  categoryId: z.string().uuid(),
  brandId: z.string().uuid().nullish(),
  title: localizedTextSchema,
  description: productDescriptionSchema.optional(),
  slug: slugSchema,
  status: productStatusSchema.optional(),
  basePriceMinor: priceMinorSchema.nullish(),
  currency: currencySchema.nullish(),
  spec: productSpecSchema.optional(),
  proposedBySellerId: z.string().uuid().nullish(),
  lastReviewNote: z.string().nullish(),
  taxCode: taxCodeSchema.nullish(),
  /** plan/51 DG-T4; physical when left out. */
  kind: productKindSchema.optional(),
});
export type CreateProductRequest = z.infer<typeof createProductRequestSchema>;

/** Category is fixed after creation (it scopes the option config). */
export const updateProductRequestSchema = z
  .object({
    brandId: z.string().uuid().nullable(),
    title: localizedTextSchema,
    description: productDescriptionSchema.nullable(),
    slug: slugSchema,
    status: productStatusSchema,
    basePriceMinor: priceMinorSchema.nullable(),
    currency: currencySchema.nullable(),
    spec: productSpecSchema,
    lastReviewNote: z.string().nullable().optional(),
    taxCode: taxCodeSchema.nullable(),
    /** plan/51 DG-T4: refused once the product has an offer. */
    kind: productKindSchema,
    expectedUpdatedAt: z.string().optional(),
  })
  .partial();
export type UpdateProductRequest = z.infer<typeof updateProductRequestSchema>;

/** What a product still needs before it can go live (Q36, plan/22). */
export const PRODUCT_MISSING = ['photo', 'offer', 'price'] as const;
export type ProductMissing = (typeof PRODUCT_MISSING)[number];

/** Photos a seller may add to one proposal (plan/54 SR-T18); staff can add more later. */
export const SELLER_PROPOSAL_MAX_PHOTOS = 8;
/** Below this a photo looks blurry on large tiles and in the zoom: a warning, never a block. */
export const PRODUCT_PHOTO_GOOD_PX = 1000;
export const SELLER_PHOTO_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
] as const;

export const sellerPhotoUploadUrlRequestSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum(SELLER_PHOTO_MIME_TYPES),
});
export type SellerPhotoUploadUrlRequest = z.infer<typeof sellerPhotoUploadUrlRequestSchema>;

/** An uploaded file that is not on a product yet. */
export const sellerNewPhotoSchema = z
  .object({
    fileKey: z.string().trim().min(1).max(512),
    width: z.number().int().min(1).max(20_000).optional(),
    height: z.number().int().min(1).max(20_000).optional(),
    /** The seller does not want the background removed (plan/54 SR9). */
    keepOriginal: z.boolean().optional(),
  })
  .strict();
export type SellerNewPhoto = z.infer<typeof sellerNewPhotoSchema>;

/** A photo the proposal already has, or a new one. */
export const sellerPhotoRefSchema = z.union([
  z.object({ mediaId: z.string().uuid() }).strict(),
  sellerNewPhotoSchema,
]);
export type SellerPhotoRef = z.infer<typeof sellerPhotoRefSchema>;

/** Approval turns it into the seller's offer (Q36), so an offer's limits and currencies apply. */
const proposalPriceMinorSchema = z.number().int().min(1).max(PRODUCT_BASE_PRICE_MAX_MINOR);

export const sellerProposeProductRequestSchema = z.object({
  categoryId: z.string().uuid(),
  brandId: z.string().uuid().nullish(),
  title: localizedTextSchema,
  description: productDescriptionSchema.optional(),
  slug: slugSchema.optional(),
  basePriceMinor: proposalPriceMinorSchema,
  currency: offerCurrencySchema,
  spec: productSpecSchema.optional(),
  initialVariantSku: z.string().trim().min(1).max(64).optional(),
  /** plan/51 DG-D4: a digital kind only for a seller staff allowed. */
  kind: productKindSchema.default('physical'),
  /** In the order buyers see them; the first is the main photo. */
  photos: z.array(sellerNewPhotoSchema).min(1).max(SELLER_PROPOSAL_MAX_PHOTOS),
});
export type SellerProposeProductRequest = z.infer<typeof sellerProposeProductRequestSchema>;

/**
 * Seller edits a rejected (now `draft`) proposal and sends it back for review: status goes
 * back to `pending` and the review note is cleared. Category and SKU stay as proposed; a
 * wrong category means proposing a new product.
 */
export const sellerResubmitProductRequestSchema = z.object({
  brandId: z.string().uuid().nullish(),
  title: localizedTextSchema,
  description: productDescriptionSchema.nullish(),
  basePriceMinor: proposalPriceMinorSchema,
  currency: offerCurrencySchema,
  /** The whole list in its new order; photos left out are deleted. Not sent = no change. */
  photos: z.array(sellerPhotoRefSchema).min(1).max(SELLER_PROPOSAL_MAX_PHOTOS).optional(),
  expectedUpdatedAt: z.string().datetime(),
});
export type SellerResubmitProductRequest = z.infer<typeof sellerResubmitProductRequestSchema>;

// ── Product options (plan/26 section 2.2) ─────────────────────────────────────────

export const productOptionValueRefSchema = z.object({
  optionValueId: z.string(),
  code: z.string(),
  position: z.number().int(),
});

export const productOptionSchema = z.object({
  productId: z.string(),
  optionTypeId: z.string(),
  optionTypeCode: z.string(),
  optionTypeName: localizedTextSchema.optional(),
  position: z.number().int(),
  requiredValueId: z.string().nullable(),
  values: z.array(productOptionValueRefSchema),
  updatedAt: z.string().datetime().optional(),
});
export type ProductOption = z.infer<typeof productOptionSchema>;

export const putProductOptionRequestSchema = z.object({
  position: positionField.optional(),
  requiredValueId: z.string().uuid().nullable().optional(),
  expectedUpdatedAt: z.string().optional(),
});
export type PutProductOptionRequest = z.infer<typeof putProductOptionRequestSchema>;

/** Replaces the full set of values this product offers on the axis. */
export const setProductOptionValuesRequestSchema = z.object({
  values: z
    .array(z.object({ optionValueId: z.string().uuid(), position: positionField.optional() }))
    .max(500),
  expectedUpdatedAt: z.string().optional(),
});
export type SetProductOptionValuesRequest = z.infer<typeof setProductOptionValuesRequestSchema>;

// ── Variants (plan/26 section 2.3) ────────────────────────────────────────────────

export const variantStatusSchema = z.enum(['active', 'inactive']);
export type VariantStatus = z.infer<typeof variantStatusSchema>;

export const variantSelectionSchema = z.object({
  optionTypeId: z.string(),
  optionValueId: z.string(),
  optionTypeCode: z.string().optional(),
  optionTypeName: localizedTextSchema.optional(),
  optionValueCode: z.string().optional(),
  optionValueLabel: localizedTextSchema.optional(),
});
export type VariantSelection = z.infer<typeof variantSelectionSchema>;

export const variantDimsSchema = z
  .object({
    length: z.number().int().positive().max(VARIANT_DIM_MAX_MM).optional(),
    width: z.number().int().positive().max(VARIANT_DIM_MAX_MM).optional(),
    height: z.number().int().positive().max(VARIANT_DIM_MAX_MM).optional(),
  })
  .strict();
export type VariantDims = z.infer<typeof variantDimsSchema>;

export const variantSchema = z.object({
  id: z.string(),
  productId: z.string(),
  skuCode: z.string().nullable(),
  gtin: z.string().nullable(),
  weightG: z.number().int().nullable(),
  dims: variantDimsSchema.nullable(),
  comboSignature: z.string(),
  status: variantStatusSchema,
  position: z.number().int(),
  selections: z.array(variantSelectionSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Variant = z.infer<typeof variantSchema>;

/**
 * Computes a deterministic canonical signature for a set of variant option selections.
 * Sorted by optionTypeId ascending, joined by '|'.
 * SSoT shared by backend and frontend (plan/26 §4).
 */
export function computeComboSignature(
  selections: ReadonlyArray<{ optionTypeId: string; optionValueId: string }>,
): string {
  return [...selections]
    .sort((a, b) => a.optionTypeId.localeCompare(b.optionTypeId))
    .map((s) => `${s.optionTypeId}:${s.optionValueId}`)
    .join('|');
}

export const createVariantRequestSchema = z.object({
  skuCode: z.string().trim().min(1).max(64).nullish(),
  gtin: z
    .string()
    .trim()
    .regex(/^[0-9]{8,14}$/, '8–14 digits')
    .nullish(),
  weightG: z.number().int().min(0).max(10_000_000).nullish(),
  dims: variantDimsSchema.nullish(),
  status: variantStatusSchema.optional(),
  position: positionField.optional(),
  selections: z
    .array(
      variantSelectionSchema.extend({
        optionTypeId: z.string().uuid(),
        optionValueId: z.string().uuid(),
      }),
    )
    .max(20),
});
export type CreateVariantRequest = z.infer<typeof createVariantRequestSchema>;

/** The combination is immutable — change it by deleting and recreating. */
export const updateVariantRequestSchema = z
  .object({
    skuCode: z.string().trim().min(1).max(64).nullable(),
    gtin: z
      .string()
      .trim()
      .regex(/^[0-9]{8,14}$/, '8–14 digits')
      .nullable(),
    weightG: z.number().int().min(0).max(10_000_000).nullable(),
    dims: variantDimsSchema.nullable(),
    status: variantStatusSchema,
    position: positionField,
    expectedUpdatedAt: z.string().optional(),
  })
  .partial();
export type UpdateVariantRequest = z.infer<typeof updateVariantRequestSchema>;

export const listVariantsQuerySchema = z.object({
  status: z.enum(['active', 'inactive', 'all']).default('all'),
  limit: z.coerce.number().int().min(1).max(VARIANT_BULK_GENERATE_MAX).default(30),
  cursor: z.string().trim().optional(),
  q: z.string().trim().max(100).optional(),
});
export type ListVariantsQuery = z.infer<typeof listVariantsQuerySchema>;

// ── Media assets (plan/26 section 5) ──────────────────────────────────────────────

export const mediaKindSchema = z.enum(['image', 'video']);
export type MediaKind = z.infer<typeof mediaKindSchema>;

export const mediaOwnerTypeSchema = z.enum(['product', 'offer']);
export type MediaOwnerType = z.infer<typeof mediaOwnerTypeSchema>;

/** `pending` = awaiting moderation (not shown); `active` = shown; `rejected`. */
export const mediaStatusSchema = z.enum(['pending', 'active', 'rejected']);
export type MediaStatus = z.infer<typeof mediaStatusSchema>;

export const mediaRejectionReasonSchema = z.enum([
  'security_validation',
  'content_moderation',
  'admin_manual',
]);
export type MediaRejectionReason = z.infer<typeof mediaRejectionReasonSchema>;

export const mediaOptionTagSchema = z.object({
  optionTypeId: z.string(),
  optionTypeCode: z.string(),
  optionValueId: z.string(),
  code: z.string(),
});
export type MediaOptionTag = z.infer<typeof mediaOptionTagSchema>;

export const RESPONSIVE_IMAGE_WIDTHS = [320, 480, 800, 1200, 1600, 2000] as const;
export type ResponsiveImageWidth = (typeof RESPONSIVE_IMAGE_WIDTHS)[number];

export const RESPONSIVE_IMAGE_FORMATS = ['avif', 'webp', 'jpeg'] as const;
export type ResponsiveImageFormat = (typeof RESPONSIVE_IMAGE_FORMATS)[number];

export const mediaVariantFileSchema = z.object({
  key: z.string(),
  url: z.string().optional(),
  width: z.number().int(),
  height: z.number().int().optional(),
  format: z.enum(['avif', 'webp', 'jpeg']),
});
export type MediaVariantFile = z.infer<typeof mediaVariantFileSchema>;

export const mediaVariantsSchema = z.record(
  z.string(), // width string: "320", "480", etc.
  z.record(z.string(), mediaVariantFileSchema), // format -> file details
);
export type MediaVariants = z.infer<typeof mediaVariantsSchema>;

export const streamingManifestsSchema = z
  .object({
    hls: z.string().nullable().optional(),
    dash: z.string().nullable().optional(),
  })
  .nullable();
export type StreamingManifests = z.infer<typeof streamingManifestsSchema>;

export const VIDEO_STREAMING_RENDITIONS = [
  {
    name: '240p',
    width: 426,
    height: 240,
    bitrate: '400k',
    maxrate: '500k',
    bufsize: '800k',
    audioBitrate: '64k',
  },
  {
    name: '480p',
    width: 854,
    height: 480,
    bitrate: '1000k',
    maxrate: '1200k',
    bufsize: '2000k',
    audioBitrate: '96k',
  },
  {
    name: '720p',
    width: 1280,
    height: 720,
    bitrate: '2500k',
    maxrate: '3000k',
    bufsize: '5000k',
    audioBitrate: '128k',
  },
  {
    name: '1080p',
    width: 1920,
    height: 1080,
    bitrate: '4500k',
    maxrate: '5000k',
    bufsize: '9000k',
    audioBitrate: '192k',
  },
] as const;
export type VideoStreamingRendition = (typeof VIDEO_STREAMING_RENDITIONS)[number];
export type VideoStreamingRenditionName = VideoStreamingRendition['name'];

export function resolveStreamingManifestsUrls(
  manifests: StreamingManifests | null | undefined,
  publicBaseUrl?: string,
): StreamingManifests | null {
  if (!manifests) return null;
  return {
    hls: manifests.hls ? resolveMediaUrl(manifests.hls, publicBaseUrl) : null,
    dash: manifests.dash ? resolveMediaUrl(manifests.dash, publicBaseUrl) : null,
  };
}

export const mediaImageTypeSchema = z.enum(['main', 'infographic', 'lifestyle', 'size_chart']);
export type MediaImageType = z.infer<typeof mediaImageTypeSchema>;

export const mediaAssetSchema = z.object({
  id: z.string(),
  ownerType: mediaOwnerTypeSchema,
  ownerId: z.string(),
  kind: mediaKindSchema,
  fileKey: z.string(),
  url: z.string().optional(),
  posterKey: z.string().nullable(),
  posterUrl: z.string().nullable().optional(),
  posterCandidates: z.array(z.string()).default([]),
  posterCandidateUrls: z.array(z.string()).default([]),
  variants: mediaVariantsSchema.nullish(),
  posterVariants: mediaVariantsSchema.nullish(),
  streamingManifests: streamingManifestsSchema.nullish(),
  imageType: mediaImageTypeSchema.nullable().optional(),
  /** plan/54 SR9; null while its background was never looked at. */
  background: mediaBackgroundSchema.nullish(),
  isCutout: z.boolean().nullish(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  durationS: z.number().int().nullable(),
  blurhash: z.string().nullable(),
  alt: localizedTextSchema.nullable(),
  position: z.number().int(),
  status: mediaStatusSchema,
  rejectionReason: mediaRejectionReasonSchema.nullable().optional(),
  tags: z.array(mediaOptionTagSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MediaAsset = z.infer<typeof mediaAssetSchema>;

/**
 * Regex matching internally-generated storage keys:
 * `<ownerType>/<ownerId UUID>/<filename>`
 * Matches the PostgreSQL partial unique index on `catalog.media_asset(file_key)`.
 */
export const INTERNAL_STORAGE_KEY_REGEX =
  /^[a-z]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/.+$/;

/**
 * Checks whether a given key or URL represents an internally-generated storage key
 * rather than an external URL (http://, https://, //) or arbitrary string.
 */
export function isInternalStorageKey(key: string | null | undefined): boolean {
  if (!key || typeof key !== 'string') return false;
  if (key.startsWith('http://') || key.startsWith('https://') || key.startsWith('//')) {
    return false;
  }
  return INTERNAL_STORAGE_KEY_REGEX.test(key);
}

/**
 * Resolves a storage key or absolute URL into a browser-renderable media URL.
 * If publicBaseUrl is provided and key is a relative object key, prefixes it.
 */
export function resolveMediaUrl(keyOrUrl?: string | null, publicBaseUrl?: string): string {
  if (!keyOrUrl) return '';
  const trimmed = keyOrUrl.trim();
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:')
  ) {
    return trimmed;
  }
  if (publicBaseUrl) {
    const base = publicBaseUrl.replace(/\/$/, '');
    const cleanKey = trimmed.replace(/^\//, '');
    return `${base}/${cleanKey}`;
  }
  return trimmed;
}

export function resolveMediaVariantsUrls(
  variants: MediaVariants | null | undefined,
  publicBaseUrl?: string,
): MediaVariants | null {
  if (!variants) return null;
  const result: MediaVariants = {};
  for (const [wStr, formats] of Object.entries(variants)) {
    if (!formats) continue;
    result[wStr] = {};
    for (const [fmt, file] of Object.entries(formats)) {
      if (!file) continue;
      result[wStr][fmt] = {
        ...file,
        url:
          (publicBaseUrl ? resolveMediaUrl(file.key, publicBaseUrl) : file.url) ||
          file.url ||
          resolveMediaUrl(file.key, publicBaseUrl),
      };
    }
  }
  return result;
}

export function extractVariantKeys(variants: unknown): string[] {
  if (!variants || typeof variants !== 'object') return [];
  const keys: string[] = [];
  for (const formats of Object.values(variants as Record<string, unknown>)) {
    if (!formats || typeof formats !== 'object') continue;
    for (const file of Object.values(formats as Record<string, unknown>)) {
      if (
        file &&
        typeof file === 'object' &&
        'key' in file &&
        typeof (file as { key: unknown }).key === 'string'
      ) {
        keys.push((file as { key: string }).key);
      }
    }
  }
  return keys;
}

export function buildResponsiveSrcSet(
  variants: MediaVariants | null | undefined,
  format: ResponsiveImageFormat,
  publicBaseUrl?: string,
): string {
  if (!variants) return '';
  const widths = Object.keys(variants)
    .map((w) => Number(w))
    .filter((n) => !Number.isNaN(n) && n > 0)
    .sort((a, b) => a - b);

  const parts: string[] = [];
  for (const width of widths) {
    const file = variants[String(width)]?.[format];
    if (file && file.key) {
      const url =
        (publicBaseUrl ? resolveMediaUrl(file.key, publicBaseUrl) : file.url) ||
        file.url ||
        resolveMediaUrl(file.key, publicBaseUrl);
      if (url) {
        parts.push(`${url} ${file.width}w`);
      }
    }
  }
  return parts.join(', ');
}

/** Widest small copy a tile, panel or list asks for; larger ones are for the product page. */
const TILE_IMAGE_MAX_WIDTH = 800;

/**
 * The small copies of a photo as one `srcset`, for places that only get a photo's address, such as
 * the search data (plan/54 SR-T29). WebP only: every browser we support shows it, and a second
 * format would double the text. Null for a photo without copies.
 */
export function buildTileSrcSet(
  variants: MediaVariants | null | undefined,
  publicBaseUrl?: string,
): string | null {
  const small = Object.fromEntries(
    Object.entries(variants ?? {}).filter(([width]) => Number(width) <= TILE_IMAGE_MAX_WIDTH),
  );
  return buildResponsiveSrcSet(small, 'webp', publicBaseUrl) || null;
}

export function getResponsiveImageSources(
  asset: Pick<MediaAsset, 'fileKey' | 'url' | 'variants'>,
  publicBaseUrl?: string,
): {
  avifSrcSet?: string;
  webpSrcSet?: string;
  jpegSrcSet?: string;
  fallbackSrc: string;
} {
  const fallbackSrc =
    (publicBaseUrl && asset.fileKey ? resolveMediaUrl(asset.fileKey, publicBaseUrl) : asset.url) ||
    asset.url ||
    resolveMediaUrl(asset.fileKey, publicBaseUrl);
  const avif = buildResponsiveSrcSet(asset.variants, 'avif', publicBaseUrl);
  const webp = buildResponsiveSrcSet(asset.variants, 'webp', publicBaseUrl);
  const jpeg = buildResponsiveSrcSet(asset.variants, 'jpeg', publicBaseUrl);

  return {
    ...(avif ? { avifSrcSet: avif } : {}),
    ...(webp ? { webpSrcSet: webp } : {}),
    ...(jpeg ? { jpegSrcSet: jpeg } : {}),
    fallbackSrc,
  };
}

/**
 * Product cover asset derivation per plan/26 §5:
 * 1. Active image asset explicitly marked with imageType === 'main'.
 * 2. Lowest position untagged active image asset.
 * 3. Lowest position active image asset overall.
 * Returns null if no active image assets exist (videos and non-active images cannot serve as product cover).
 */
export function deriveProductCoverMedia(assets: ReadonlyArray<MediaAsset>): MediaAsset | null {
  if (assets.length === 0) return null;
  const imageAssets = assets.filter((m) => m.kind === 'image' && m.status === 'active');
  if (imageAssets.length === 0) return null;
  const mainImage = imageAssets.find((m) => m.imageType === 'main');
  if (mainImage) return mainImage;
  const untagged = imageAssets.filter((m) => m.tags.length === 0);
  if (untagged.length > 0) return untagged[0] ?? null;
  return imageAssets[0] ?? null;
}

/**
 * Variant lead photo derivation per plan/26 §5:
 * For each unique optionValueId tag, the active asset with the lowest position.
 * Returns a Map of optionValueId -> mediaAssetId for active assets that serve as lead photos.
 */
export function deriveVariantLeadMediaMap(assets: ReadonlyArray<MediaAsset>): Map<string, string> {
  const leadMap = new Map<string, string>();
  for (const asset of assets) {
    if (asset.status !== 'active') continue;
    for (const tag of asset.tags) {
      if (!leadMap.has(tag.optionValueId)) {
        leadMap.set(tag.optionValueId, asset.id);
      }
    }
  }
  return leadMap;
}

export const objectKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .refine(
    (v) => {
      if (/\s/.test(v)) return false;
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(v)) {
        if (/^https:\/\//i.test(v)) {
          return z.string().url().safeParse(v).success;
        }
        return /^(s3|gs|minio):\/\/.+$/i.test(v);
      }
      return /^[a-zA-Z0-9_\-./@~+%=]+$/.test(v);
    },
    { message: 'errors.field.invalid_url_or_key' },
  );
const pixelSchema = z.number().int().min(1).max(100_000);

export const MEDIA_VIDEO_MAX_DURATION_SECONDS = 120;
export const MEDIA_VIDEO_MAX_DIMENSION = 1920;
export const MEDIA_MAX_COUNT_PER_PRODUCT = 100;
export const MEDIA_REKOGNITION_MIN_CONFIDENCE = 70;

export const createMediaRequestSchema = z.object({
  kind: mediaKindSchema,
  fileKey: objectKeySchema,
  posterKey: objectKeySchema.nullish(),
  posterCandidates: z.array(z.string()).optional(),
  variants: mediaVariantsSchema.nullish(),
  posterVariants: mediaVariantsSchema.nullish(),
  streamingManifests: streamingManifestsSchema.nullish(),
  imageType: mediaImageTypeSchema.nullish(),
  width: pixelSchema.nullish(),
  height: pixelSchema.nullish(),
  durationS: z.number().int().min(1).max(MEDIA_VIDEO_MAX_DURATION_SECONDS).nullish(),
  blurhash: z.string().trim().max(128).nullish(),
  alt: localizedTextSchema.optional(),
  position: positionField.optional(),
  status: mediaStatusSchema.optional(),
});
export type CreateMediaRequest = z.infer<typeof createMediaRequestSchema>;

export const updateMediaRequestSchema = z
  .object({
    fileKey: objectKeySchema,
    posterKey: objectKeySchema.nullable(),
    posterCandidates: z.array(z.string()).optional(),
    variants: mediaVariantsSchema.nullish(),
    posterVariants: mediaVariantsSchema.nullish(),
    streamingManifests: streamingManifestsSchema.nullish(),
    imageType: mediaImageTypeSchema.nullable().optional(),
    width: pixelSchema.nullable(),
    height: pixelSchema.nullable(),
    durationS: z.number().int().min(1).max(MEDIA_VIDEO_MAX_DURATION_SECONDS).nullable(),
    blurhash: z.string().trim().max(128).nullable(),
    alt: localizedTextSchema.nullable(),
    position: positionField,
    status: mediaStatusSchema,
    rejectionReason: mediaRejectionReasonSchema.nullable().optional(),
    expectedUpdatedAt: z.string().optional(),
  })
  .partial();
export type UpdateMediaRequest = z.infer<typeof updateMediaRequestSchema>;

export const generatePosterCandidatesRequestSchema = z.object({
  fileKey: objectKeySchema,
});
export type GeneratePosterCandidatesRequest = z.infer<typeof generatePosterCandidatesRequestSchema>;

export const posterCandidatesResponseSchema = z.object({
  candidates: z.array(
    z.object({
      key: z.string(),
      url: z.string(),
    }),
  ),
});
export type PosterCandidatesResponse = z.infer<typeof posterCandidatesResponseSchema>;

/** Upsert a tag on one axis: `PUT …/media/:id/tags/:optionTypeId`. */
export const putMediaTagRequestSchema = z.object({
  optionValueId: z.string().uuid(),
  expectedUpdatedAt: z.string().optional(),
});
export type PutMediaTagRequest = z.infer<typeof putMediaTagRequestSchema>;

/** Atomic reordering of a product's media assets: `PUT …/products/:productId/media/reorder`. */
export const reorderMediaRequestSchema = z.object({
  mediaAssetIds: z.array(z.string().uuid()).min(1).max(500),
});
export type ReorderMediaRequest = z.infer<typeof reorderMediaRequestSchema>;

/** Presigned upload URL request: `POST …/media/upload-url`. */
export const requestUploadUrlSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum(ALLOWED_MEDIA_MIME_TYPES),
  ownerType: mediaOwnerTypeSchema,
  ownerId: z.string().uuid(),
});
export type RequestUploadUrlRequest = z.infer<typeof requestUploadUrlSchema>;

/** Presigned upload URL response. */
export const uploadUrlResponseSchema = z.object({
  uploadUrl: z.string().url(),
  fileKey: objectKeySchema,
  publicUrl: z.string().url(),
});
export type UploadUrlResponse = z.infer<typeof uploadUrlResponseSchema>;

/** Abort uncommitted upload request: `POST …/media/upload-abort`. */
export const abortUploadRequestSchema = z.object({
  fileKey: z.string().trim().min(1).max(512),
});
export type AbortUploadRequest = z.infer<typeof abortUploadRequestSchema>;

export const listShadowDraftsQuerySchema = z.object({
  status: shadowDraftStatusSchema.optional(),
  ownerType: shadowDraftOwnerTypeSchema.optional(),
  search: z.string().trim().optional(),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListShadowDraftsQuery = z.infer<typeof listShadowDraftsQuerySchema>;

export const shadowDraftListResponseSchema = z.object({
  items: z.array(productShadowDraftDtoSchema),
  nextCursor: z.string().uuid().nullable(),
  totalCount: z.number().int().nonnegative().optional(),
  totalPending: z.number().int().nonnegative().optional(),
});
export type ShadowDraftListResponse = z.infer<typeof shadowDraftListResponseSchema>;

export const reviewShadowDraftActionSchema = z.enum(['approve', 'reject', 'partial']);
export type ReviewShadowDraftAction = z.infer<typeof reviewShadowDraftActionSchema>;

export const reviewShadowDraftRequestSchema = z
  .object({
    action: reviewShadowDraftActionSchema,
    expectedUpdatedAt: z.string().datetime({ offset: true }),
    approvedFields: z.array(z.string()).optional(),
    rejectedFields: z.array(z.string()).optional(),
    reviewNote: z.string().trim().max(2000).optional(),
    rejectionReason: z.string().trim().max(100).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.action === 'partial' &&
      (!data.approvedFields || data.approvedFields.length === 0) &&
      (!data.rejectedFields || data.rejectedFields.length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Partial review requires at least one approved or rejected field',
        path: ['approvedFields'],
      });
    }
    if (
      (data.action === 'reject' ||
        (data.action === 'partial' && (data.rejectedFields?.length ?? 0) > 0)) &&
      !data.reviewNote &&
      !data.rejectionReason
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Rejection requires a feedback note or rejection reason',
        path: ['rejectionReason'],
      });
    }
  });
export type ReviewShadowDraftRequest = z.infer<typeof reviewShadowDraftRequestSchema>;

export const shadowDraftDiffItemSchema = z.object({
  fieldPath: z.string(),
  labelKey: z.string(),
  liveValue: z.unknown(),
  proposedValue: z.unknown(),
  /** True when the referenced entity (brand/category) is soft-deleted or missing (RV-85, G12). */
  liveValueDeleted: z.boolean().optional(),
  proposedValueDeleted: z.boolean().optional(),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  decision: z.enum(['approve', 'reject', 'pending']).optional(),
});
export type ShadowDraftDiffItem = z.infer<typeof shadowDraftDiffItemSchema>;

export const shadowDraftDiffResponseSchema = z.object({
  draftId: z.string().uuid(),
  ownerType: shadowDraftOwnerTypeSchema,
  ownerId: z.string().uuid(),
  productId: z.string().uuid(),
  productTitle: localizedTextSchema.optional(),
  productSlug: z.string().optional(),
  status: shadowDraftStatusSchema,
  updatedAt: z.string().datetime(),
  proposedByName: z.string().optional(),
  proposedAt: z.string().datetime(),
  diffs: z.array(shadowDraftDiffItemSchema),
});
export type ShadowDraftDiffResponse = z.infer<typeof shadowDraftDiffResponseSchema>;

export type FieldSensitivityTier = 1 | 2 | 3;

export interface ClassifiedFieldChange {
  field: string;
  tier: FieldSensitivityTier;
  currentValue: unknown;
  proposedValue: unknown;
  reason?: string;
}

export interface ClassificationResult {
  maxTier: FieldSensitivityTier;
  requiresReview: boolean;
  tier1Fields: string[];
  tier2Fields: string[];
  tier3Fields: string[];
  changes: ClassifiedFieldChange[];
}

export const PRICE_SPIKE_THRESHOLD_RATIO = 0.3; // 30% relative change threshold

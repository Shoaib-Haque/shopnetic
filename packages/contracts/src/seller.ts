import { z } from 'zod';
import { currencySchema, localizedTextSchema, slugSchema } from './catalog.js';
import {
  createOfferRequestSchema,
  createWarehouseRequestSchema,
  updateStockRequestSchema,
  warehouseAddressSchema,
} from './inventory.js';
import { isValidPostalCode } from './country.js';
import { sellerReplyBucketSchema } from './messaging.js';

export const sellerTypeSchema = z.enum(['individual', 'business']);
export type SellerType = z.infer<typeof sellerTypeSchema>;

export const sellerStatusSchema = z.enum([
  'draft',
  'in_review',
  'approved',
  'suspended',
  'offboarding',
  'closed',
]);
export type SellerStatus = z.infer<typeof sellerStatusSchema>;

export const VALID_SELLER_STATUS_TRANSITIONS: Record<SellerStatus, readonly SellerStatus[]> = {
  draft: ['in_review'],
  in_review: ['approved', 'draft', 'closed'],
  approved: ['suspended', 'offboarding'],
  suspended: ['approved', 'offboarding'],
  offboarding: ['closed'],
  closed: [],
} as const;

import { kycStatusSchema } from './kyc.js';
import { sellerAccessSchema } from './seller-team.js';
import { productKindSchema } from './digital.js';

export const REASON_REQUIRED_SELLER_STATUSES: readonly SellerStatus[] = [
  'draft',
  'suspended',
  'offboarding',
  'closed',
] as const;

/**
 * Seller rating (plan/43 BM-D6): average stars of published verified-purchase reviews on items
 * bought from the seller, counted over the last `SELLER_RATING_WINDOW_DAYS` days.
 */
export const SELLER_RATING_WINDOW_DAYS = 365;
/** Under this many ratings the storefront shows "New seller" instead of stars. */
export const SELLER_RATING_MIN_COUNT = 3;
/** The "good shops" row on the home page shows only shops rated at least this (plan/54 M13). */
export const GOOD_SHOP_MIN_RATING = 4;
export function hasSellerRating(count: number): boolean {
  return count >= SELLER_RATING_MIN_COUNT;
}

/**
 * plan/46 INV-D11: the seller-of-record address printed on invoices. Same shape and limits as a
 * warehouse address, plus the postal code check for countries with a known format.
 */
export const sellerBusinessAddressSchema = warehouseAddressSchema.superRefine((v, ctx) => {
  if (!isValidPostalCode(v.postalCode, v.country)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['postalCode'],
      message: 'Invalid postal code for this country',
    });
  }
});
export type SellerBusinessAddress = z.infer<typeof sellerBusinessAddressSchema>;

export const sellerSchema = z.object({
  id: z.string().uuid(),
  accountId: z.string().uuid(),
  accountEmail: z.string().email().nullable().optional(),
  legalName: z.string().min(1).max(255),
  type: sellerTypeSchema,
  country: z.string().length(2).toUpperCase(),
  /** plan/46 INV-D11; null until the seller fills it in. */
  businessAddress: warehouseAddressSchema.nullable().optional(),
  status: sellerStatusSchema,
  kycStatus: kycStatusSchema.optional(),
  lastReviewNote: z.string().nullable().optional(),
  commissionOverrideBps: z.number().int().min(0).max(10000).nullable(),
  reserveBps: z.number().int().min(0).max(10000).nullable(),
  /** plan/43 BM-D6: average stars, 0 with no ratings. Read with `ratingCount`. */
  ratingAvg: z.number().min(0).max(5).optional(),
  ratingCount: z.number().int().nonnegative().optional(),
  replyBucket: sellerReplyBucketSchema.nullable().optional(),
  stripePayouts: z.lazy(() => sellerStripePayoutsSchema).optional(),
  /** plan/51 DG-D4: when staff allowed digital selling; null = not allowed. */
  digitalAllowedAt: z.string().datetime().nullable().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable(),
});
export type Seller = z.infer<typeof sellerSchema>;

export const shopSchema = z.object({
  id: z.string().uuid(),
  sellerId: z.string().uuid(),
  slug: slugSchema,
  displayName: z.string().min(1).max(100),
  description: z.string().max(2000).nullable(),
  logoUrl: z.string().nullable(),
  bannerUrl: z.string().nullable(),
  vacationUntil: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable(),
});
export type Shop = z.infer<typeof shopSchema>;

export const sellerWithShopSchema = sellerSchema.extend({
  shop: shopSchema.nullable(),
  /** plan/53 SD5: only on the seller's own `GET /seller/v1/me`. */
  access: sellerAccessSchema.optional(),
});
export type SellerWithShop = z.infer<typeof sellerWithShopSchema>;

/** Shop logo and banner (RV-27): only pictures uploaded to our own storage. */
export const shopPictureKindSchema = z.enum(['logo', 'banner']);
export type ShopPictureKind = z.infer<typeof shopPictureKindSchema>;
export const SHOP_PICTURE_STORAGE_PREFIX = 'shop';
export const SHOP_PICTURE_MAX_BYTES = 5 * 1024 * 1024;
export const SHOP_PICTURE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const SHOP_PICTURE_DIMENSIONS = {
  logo: { minWidth: 200, minHeight: 200 },
  banner: { minWidth: 1200, minHeight: 300 },
} as const satisfies Record<ShopPictureKind, { minWidth: number; minHeight: number }>;

/** `POST seller/v1/me/shop-pictures/upload-url`; also used before the account has a seller. */
export const shopPictureUploadUrlRequestSchema = z.object({
  kind: shopPictureKindSchema,
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum(SHOP_PICTURE_MIME_TYPES),
  fileSizeBytes: z.number().int().positive().max(SHOP_PICTURE_MAX_BYTES),
});
export type ShopPictureUploadUrlRequest = z.infer<typeof shopPictureUploadUrlRequestSchema>;

/** The key from the upload answer. Left out = keep the picture, `null` = remove it. */
const shopPictureKeySchema = z
  .string()
  .max(200)
  .regex(/^shop\/[0-9a-f-]{36}\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/)
  .nullable()
  .optional();

export const createSellerRequestSchema = z.object({
  legalName: z.string().trim().min(2).max(255),
  type: sellerTypeSchema.default('business'),
  country: z.string().trim().length(2).toUpperCase(),
  shop: z.object({
    slug: slugSchema,
    displayName: z.string().trim().min(1).max(100),
    description: z.string().trim().max(2000).optional(),
    logoKey: shopPictureKeySchema,
    bannerKey: shopPictureKeySchema,
  }),
});
export type CreateSellerRequest = z.infer<typeof createSellerRequestSchema>;

/** Self-registration and resubmission (plan/46 INV-D11): the business address is required. */
export const registerSellerRequestSchema = createSellerRequestSchema.extend({
  businessAddress: sellerBusinessAddressSchema,
});
export type RegisterSellerRequest = z.infer<typeof registerSellerRequestSchema>;

/** `PUT seller/v1/me/business-address`; `expectedUpdatedAt` is the seller's `updatedAt`. */
export const updateMyBusinessAddressRequestSchema = z.object({
  businessAddress: sellerBusinessAddressSchema,
  expectedUpdatedAt: z.string().datetime(),
});
export type UpdateMyBusinessAddressRequest = z.infer<typeof updateMyBusinessAddressRequestSchema>;

export const updateSellerStatusRequestSchema = z
  .object({
    status: sellerStatusSchema,
    reason: z.string().trim().max(500).optional(),
    expectedUpdatedAt: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (
      (REASON_REQUIRED_SELLER_STATUSES as readonly string[]).includes(data.status) &&
      (!data.reason || data.reason.trim().length < 5)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reason'],
        message: 'A reason of at least 5 characters is required for this status change',
      });
    }
  });
export type UpdateSellerStatusRequest = z.infer<typeof updateSellerStatusRequestSchema>;

export const checkShopSlugResponseSchema = z.object({
  slug: z.string(),
  available: z.boolean(),
});
export type CheckShopSlugResponse = z.infer<typeof checkShopSlugResponseSchema>;

export const updateMyShopRequestSchema = z.object({
  displayName: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  logoKey: shopPictureKeySchema,
  bannerKey: shopPictureKeySchema,
  vacationUntil: z.string().datetime().nullable().optional(),
  expectedUpdatedAt: z.string().optional(),
});
export type UpdateMyShopRequest = z.infer<typeof updateMyShopRequestSchema>;

export const sellerBuyboxStandingSchema = z.object({
  isWinning: z.boolean(),
  /** `offerNotActive`: the offer is paused, under review or suppressed, so it cannot compete (see offerStatus). */
  blockedBy: z.enum(['price', 'handlingTime', 'rating', 'stock', 'offerNotActive']).nullable(),
  offerStatus: z
    .enum(['active', 'paused', 'out_of_stock', 'under_review', 'suppressed'])
    .optional(),
});
export type SellerBuyboxStanding = z.infer<typeof sellerBuyboxStandingSchema>;

export const catalogSearchResultVariantSchema = z.object({
  id: z.string().uuid(),
  skuCode: z.string().nullable(),
  status: z.string(),
  comboSignature: z.string(),
  selections: z.array(
    z.object({
      optionTypeId: z.string().uuid(),
      optionValueId: z.string().uuid(),
      optionTypeCode: z.string().optional(),
      optionTypeName: localizedTextSchema.optional(),
      optionValueCode: z.string().optional(),
      optionValueLabel: localizedTextSchema.optional(),
    }),
  ),
});
export type CatalogSearchResultVariant = z.infer<typeof catalogSearchResultVariantSchema>;

export const catalogSearchResultItemSchema = z.object({
  id: z.string().uuid(),
  title: localizedTextSchema,
  slug: z.string(),
  status: z.string(),
  basePriceMinor: z.string().nullable(),
  currency: currencySchema.nullable(),
  /** plan/51: digital products are offered without stock. */
  kind: productKindSchema.optional(),
  variants: z.array(catalogSearchResultVariantSchema),
});
export type CatalogSearchResultItem = z.infer<typeof catalogSearchResultItemSchema>;

export const sellerCreateOfferRequestSchema = createOfferRequestSchema.omit({
  sellerId: true,
  status: true,
});
export type SellerCreateOfferRequest = z.input<typeof sellerCreateOfferRequestSchema>;

export const sellerCreateWarehouseRequestSchema = createWarehouseRequestSchema.omit({
  sellerId: true,
});
export type SellerCreateWarehouseRequest = z.input<typeof sellerCreateWarehouseRequestSchema>;

export const sellerUpdateStockRequestSchema = updateStockRequestSchema.and(
  z.object({
    warehouseId: z.string().uuid().optional(),
  }),
);
export type SellerUpdateStockRequest = z.input<typeof sellerUpdateStockRequestSchema>;

export const stripePayoutStatusEnumSchema = z.enum([
  'not_set_up',
  'setup_not_finished',
  'ready',
  'restricted',
]);
export type StripePayoutStatus = z.infer<typeof stripePayoutStatusEnumSchema>;

export const sellerStripePayoutsSchema = z.object({
  status: stripePayoutStatusEnumSchema,
  accountRef: z.string().nullable(),
  detailsSubmitted: z.boolean(),
  payoutsEnabled: z.boolean(),
  requirementsDue: z.array(z.string()),
  disabledReason: z.string().nullable(),
  updatedAt: z.string().datetime().nullable(),
});
export type SellerStripePayouts = z.infer<typeof sellerStripePayoutsSchema>;

/** Countries where our US Stripe platform cannot open Connect Express accounts (plan/44 SP-T28). */
export const STRIPE_CONNECT_UNSUPPORTED_COUNTRIES = ['IN'] as const;

export function isStripeConnectUnsupportedCountry(country: string): boolean {
  return (STRIPE_CONNECT_UNSUPPORTED_COUNTRIES as readonly string[]).includes(
    country.toUpperCase(),
  );
}

export const SUPPORTED_SELLER_LOCALES = ['en'] as const;

export const sellerPayoutLinkRequestSchema = z.object({
  locale: z.enum(SUPPORTED_SELLER_LOCALES).default('en'),
});
export type SellerPayoutLinkRequest = z.infer<typeof sellerPayoutLinkRequestSchema>;

export const sellerPayoutLinkResponseSchema = z.object({
  url: z.string().url(),
  kind: z.enum(['onboarding', 'dashboard']),
});
export type SellerPayoutLinkResponse = z.infer<typeof sellerPayoutLinkResponseSchema>;

export interface DeriveStripePayoutStatusInput {
  accountRef: string | null;
  detailsSubmitted: boolean;
  payoutsEnabled: boolean;
  disabledReason: string | null;
}

export function deriveStripePayoutStatus(input: DeriveStripePayoutStatusInput): StripePayoutStatus {
  if (!input.accountRef) {
    return 'not_set_up';
  }
  if (input.disabledReason?.startsWith('rejected.')) {
    return 'restricted';
  }
  if (!input.detailsSubmitted) {
    return 'setup_not_finished';
  }
  if (input.payoutsEnabled) {
    return 'ready';
  }
  return 'restricted';
}

/** A product preview shown inside a featured shop card on the home page (plan/54 SR-D21 M13). */
export const publicFeaturedShopProductSchema = z.object({
  productId: z.string().uuid(),
  slug: z.string().min(1),
  title: z.string().min(1),
  primaryImageUrl: z.string().nullable(),
  primaryImageIsCutout: z.boolean().nullable().optional(),
  categoryPath: z.array(z.string()),
  categoryColorToken: z.string().nullable().optional(),
});
export type PublicFeaturedShopProduct = z.infer<typeof publicFeaturedShopProductSchema>;

/** An open, rated shop with at least 3 in-stock products (plan/54 SR-D21 M13). */
export const publicFeaturedShopSchema = z.object({
  sellerId: z.string().uuid(),
  slug: slugSchema,
  displayName: z.string().min(1).max(100),
  ratingAvg: z.number().min(0).max(5),
  ratingCount: z.number().int().nonnegative(),
  inStockProductCount: z.number().int().nonnegative(),
  departmentSlug: z.string().nullable(),
  products: z.array(publicFeaturedShopProductSchema).max(3),
});
export type PublicFeaturedShop = z.infer<typeof publicFeaturedShopSchema>;

import { z } from 'zod';
import { localizedTextSchema, mediaVariantsSchema } from './catalog.js';
import { productDescriptionDocSchema } from './catalog-description.js';

export const storefrontProductOfferSchema = z.object({
  id: z.string().uuid(),
  sellerId: z.string().uuid(),
  sellerName: z.string(),
  sellerSlug: z.string().nullable().default(null),
  isSellerVerified: z.boolean().default(false),
  variantId: z.string().uuid(),
  priceMinor: z.number().int().nonnegative(),
  salePriceMinor: z.number().int().nonnegative().nullable().default(null),
  currency: z.string(),
  condition: z.string(),
  conditionNotes: z.string().nullable().default(null),
  handlingDays: z.number().int().default(1),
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
  ratingAvg: z.number().default(0),
  ratingCount: z.number().default(0),
});

export type StorefrontProductDetail = z.infer<typeof storefrontProductDetailSchema>;

export const storefrontSellerOfferSchema = z.object({
  id: z.string().uuid(),
  variantId: z.string().uuid(),
  productId: z.string().uuid(),
  productSlug: z.string(),
  productTitleI18n: localizedTextSchema,
  primaryImageUrl: z.string().nullable().default(null),
  priceMinor: z.number().int().nonnegative(),
  salePriceMinor: z.number().int().nonnegative().nullable().default(null),
  currency: z.string().default('USD'),
  inStock: z.boolean().default(true),
});

export type StorefrontSellerOffer = z.infer<typeof storefrontSellerOfferSchema>;

export const storefrontSellerProfileSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  storeName: z.string(),
  description: z.string().nullable().default(null),
  logoUrl: z.string().nullable().default(null),
  bannerUrl: z.string().nullable().default(null),
  isVerified: z.boolean().default(false),
  country: z.string().default('US'),
  offers: z.array(storefrontSellerOfferSchema).default([]),
});

export type StorefrontSellerProfile = z.infer<typeof storefrontSellerProfileSchema>;

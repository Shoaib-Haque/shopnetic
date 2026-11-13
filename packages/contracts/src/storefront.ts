import { z } from 'zod';
import { localizedTextSchema } from './catalog.js';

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

export const storefrontMediaAssetSchema = z.object({
  id: z.string().uuid(),
  ownerType: z.string(),
  ownerId: z.string().uuid(),
  kind: z.string(),
  url: z.string(),
  width: z.number().int().nullable().default(null),
  height: z.number().int().nullable().default(null),
  position: z.number().int().default(0),
  optionValueIds: z.array(z.string().uuid()).default([]),
});

export type StorefrontMediaAsset = z.infer<typeof storefrontMediaAssetSchema>;

export const storefrontProductDetailSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  titleI18n: localizedTextSchema,
  descriptionI18n: localizedTextSchema.nullable().default(null),
  categoryId: z.string().uuid(),
  categoryName: localizedTextSchema,
  categorySlug: z.string(),
  categoryPath: z.array(z.string()).default([]),
  brandId: z.string().uuid().nullable().default(null),
  brandName: z.string().nullable().default(null),
  brandSlug: z.string().nullable().default(null),
  basePriceMinor: z.number().int().nonnegative().nullable().default(null),
  currency: z.string().default('USD'),
  variants: z.array(storefrontVariantSchema).default([]),
  media: z.array(storefrontMediaAssetSchema).default([]),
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

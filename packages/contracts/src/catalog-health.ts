import { z } from 'zod';

export const catalogHealthOfferCountsSchema = z.object({
  active: z.number().int().min(0),
  paused: z.number().int().min(0),
  outOfStock: z.number().int().min(0),
  underReview: z.number().int().min(0),
  suppressed: z.number().int().min(0),
  total: z.number().int().min(0),
});
export type CatalogHealthOfferCounts = z.infer<typeof catalogHealthOfferCountsSchema>;

export const catalogHealthBuyboxSchema = z.object({
  totalEligible: z.number().int().min(0),
  winningCount: z.number().int().min(0),
  winRatePct: z.number().min(0).max(100),
});
export type CatalogHealthBuybox = z.infer<typeof catalogHealthBuyboxSchema>;

export const catalogHealthStockSchema = z.object({
  totalOnHand: z.number().int().min(0),
  totalReserved: z.number().int().min(0),
  totalAvailable: z.number().int().min(0),
  lowStockCount: z.number().int().min(0),
  outOfStockCount: z.number().int().min(0),
});
export type CatalogHealthStock = z.infer<typeof catalogHealthStockSchema>;

export const catalogHealthCompletenessSchema = z.object({
  totalOffers: z.number().int().min(0),
  missingMediaCount: z.number().int().min(0),
  missingWeightCount: z.number().int().min(0).default(0),
  missingDescriptionCount: z.number().int().min(0),
  completenessScorePct: z.number().min(0).max(100),
});
export type CatalogHealthCompleteness = z.infer<typeof catalogHealthCompletenessSchema>;

export const catalogHealthAccountSignalsSchema = z.object({
  accountAgeDays: z.number().int().min(0),
  status: z.string(),
  kycStatus: z.string(),
});
export type CatalogHealthAccountSignals = z.infer<typeof catalogHealthAccountSignalsSchema>;

export const catalogHealthSummarySchema = z.object({
  offerCounts: catalogHealthOfferCountsSchema,
  buybox: catalogHealthBuyboxSchema,
  stock: catalogHealthStockSchema,
  listingCompleteness: catalogHealthCompletenessSchema,
  accountSignals: catalogHealthAccountSignalsSchema,
});
export type CatalogHealthSummary = z.infer<typeof catalogHealthSummarySchema>;

export const adminCatalogHealthQuerySchema = z.object({
  sellerId: z.string().uuid().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type AdminCatalogHealthQuery = z.infer<typeof adminCatalogHealthQuerySchema>;

export const sellerCatalogHealthItemSchema = z.object({
  sellerId: z.string().uuid(),
  legalName: z.string(),
  shopName: z.string().nullable(),
  health: catalogHealthSummarySchema,
});
export type SellerCatalogHealthItem = z.infer<typeof sellerCatalogHealthItemSchema>;

export const adminCatalogHealthResponseSchema = z.object({
  platform: catalogHealthSummarySchema,
  sellers: z.array(sellerCatalogHealthItemSchema).optional(),
  totalSellers: z.number().int().min(0).optional(),
  nextCursor: z.string().optional(),
});
export type AdminCatalogHealthResponse = z.infer<typeof adminCatalogHealthResponseSchema>;

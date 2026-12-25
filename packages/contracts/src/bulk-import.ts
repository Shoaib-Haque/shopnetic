import { z } from 'zod';
import { offerCurrencySchema } from './currency.js';
import { offerConditionSchema, HANDLING_DAYS_MAX } from './inventory.js';

export const BULK_IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const BULK_IMPORT_MAX_ROWS = 2000;

export const bulkImportJobTypeSchema = z.enum(['offers', 'products']);
export type BulkImportJobType = z.infer<typeof bulkImportJobTypeSchema>;

export const bulkImportJobStatusSchema = z.enum(['pending', 'processing', 'completed', 'failed']);
export type BulkImportJobStatus = z.infer<typeof bulkImportJobStatusSchema>;

export const bulkImportRowErrorSchema = z.object({
  rowNumber: z.number().int().min(1),
  sku: z.string().optional(),
  error: z.string(),
});
export type BulkImportRowError = z.infer<typeof bulkImportRowErrorSchema>;

export const bulkImportJobSchema = z.object({
  id: z.string().uuid(),
  type: bulkImportJobTypeSchema,
  plane: z.enum(['marketplace', 'staff']),
  actorId: z.string().uuid(),
  sellerId: z.string().uuid().nullable().optional(),
  fileKey: z.string(),
  status: bulkImportJobStatusSchema,
  totalRows: z.number().int().min(0),
  processedRows: z.number().int().min(0),
  succeededRows: z.number().int().min(0),
  failedRows: z.number().int().min(0),
  rowErrors: z.array(bulkImportRowErrorSchema).nullable().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable().optional(),
});
export type BulkImportJob = z.infer<typeof bulkImportJobSchema>;

export const dryRunImportRequestSchema = z.object({
  fileKey: z.string().min(1),
  sellerId: z.string().uuid().optional(),
});
export type DryRunImportRequest = z.infer<typeof dryRunImportRequestSchema>;

export const dryRunImportResponseSchema = z.object({
  totalRows: z.number().int().min(0),
  validRows: z.number().int().min(0),
  invalidRows: z.number().int().min(0),
  errors: z.array(bulkImportRowErrorSchema),
});
export type DryRunImportResponse = z.infer<typeof dryRunImportResponseSchema>;

export const commitImportRequestSchema = z.object({
  fileKey: z.string().min(1),
  sellerId: z.string().uuid().optional(),
});
export type CommitImportRequest = z.infer<typeof commitImportRequestSchema>;

export const commitImportResponseSchema = z.object({
  jobId: z.string().uuid(),
});
export type CommitImportResponse = z.infer<typeof commitImportResponseSchema>;

export const bulkExportOffersQuerySchema = z.object({
  sellerId: z.string().uuid().optional(),
  /** Staff only: this product's offers from every shop, in place of one shop's offers. */
  productId: z.string().uuid().optional(),
  status: z.enum(['all', 'active', 'paused', 'out_of_stock']).default('all'),
});
export type BulkExportOffersQuery = z.infer<typeof bulkExportOffersQuerySchema>;

export const csvOfferRowSchema = z.object({
  variantSku: z.string().trim().min(1, 'variant SKU is required'),
  priceMinor: z.string().trim().regex(/^\d+$/, 'price in minor units must be positive digits'),
  currency: offerCurrencySchema,
  condition: offerConditionSchema.default('new'),
  conditionNotes: z.string().trim().max(500).optional(),
  handlingDays: z.coerce
    .number()
    .int('handlingDays must be an integer')
    .min(0, 'handlingDays must be between 0 and 5')
    .max(HANDLING_DAYS_MAX, 'handlingDays must be between 0 and 5')
    .default(1),
  minQty: z.coerce.number().int().min(1).default(1),
  maxQty: z.coerce.number().int().min(1).optional(),
  warehouseName: z.string().trim().optional(),
  initialStock: z.coerce.number().int().min(0).default(0),
});
export type CsvOfferRow = z.infer<typeof csvOfferRowSchema>;

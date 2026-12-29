import { z } from 'zod';
import { offerCurrencySchema } from './currency.js';
import {
  offerConditionSchema,
  HANDLING_DAYS_MAX,
  OFFER_PRICE_MAX_MINOR,
  OFFER_QTY_MAX,
  STOCK_UNITS_MAX,
} from './inventory.js';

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

const csvOfferRowFields = z.object({
  variantSku: z.string().trim().min(1, 'variant SKU is required'),
  priceMinor: z
    .string()
    .trim()
    .regex(/^\d{1,12}$/, 'price in minor units must be positive digits')
    .refine((v) => !/^\d{1,12}$/.test(v) || BigInt(v) > 0n, 'price must be more than 0')
    .refine(
      (v) => !/^\d{1,12}$/.test(v) || BigInt(v) <= OFFER_PRICE_MAX_MINOR,
      'price is above the highest allowed price',
    ),
  currency: offerCurrencySchema,
  condition: offerConditionSchema.default('new'),
  conditionNotes: z.string().trim().max(500).optional(),
  handlingDays: z.coerce
    .number()
    .int('handlingDays must be an integer')
    .min(0, 'handlingDays must be between 0 and 5')
    .max(HANDLING_DAYS_MAX, 'handlingDays must be between 0 and 5')
    .default(1),
  minQty: z.coerce.number().int().min(1).max(OFFER_QTY_MAX).default(1),
  maxQty: z.coerce.number().int().min(1).max(OFFER_QTY_MAX).optional(),
  warehouseName: z.string().trim().optional(),
  initialStock: z.coerce.number().int().min(0).max(STOCK_UNITS_MAX).default(0),
});
export const csvOfferRowSchema = csvOfferRowFields.refine(
  (r) => r.maxQty === undefined || r.maxQty >= r.minQty,
  { message: 'maxQty must not be less than minQty', path: ['maxQty'] },
);
export type CsvOfferRow = z.infer<typeof csvOfferRowSchema>;

/**
 * What a row may not do although its cells are fine; the same rules as creating or changing the
 * offer by hand. Used by the check before the import and by the import. `null`: nothing wrong.
 */
export function csvOfferRowProblem(
  row: Pick<CsvOfferRow, 'priceMinor' | 'initialStock'>,
  ctx: {
    isDigital: boolean;
    isDigitalAllowed: boolean;
    /** Sale price the offer already has; the file cannot change it. */
    salePriceMinor: bigint | null;
  },
): string | null {
  if (ctx.isDigital && !ctx.isDigitalAllowed) return 'this seller may not sell digital goods';
  if (ctx.isDigital && row.initialStock > 0) return 'a digital offer has no stock';
  if (ctx.salePriceMinor !== null && BigInt(row.priceMinor) <= ctx.salePriceMinor) {
    return 'price must be higher than the sale price of this offer; change the sale price first';
  }
  return null;
}

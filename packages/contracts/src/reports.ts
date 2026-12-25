import { z } from 'zod';

/**
 * Reporting & Analytics contracts (plan/30 RP-T5).
 * Money is represented as integer minor-unit strings (BigInt-safe, USD); percentages/deltas
 * are integer basis points (never floats). Days are UTC calendar dates (YYYY-MM-DD).
 */

export const REPORT_MAX_RANGE_DAYS = 366;

export const reportGranularitySchema = z.enum(['day', 'week', 'month', 'quarter', 'year']);
export type ReportGranularity = z.infer<typeof reportGranularitySchema>;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidUtcDateString(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const reportDateSchema = z
  .string()
  .refine(isValidUtcDateString, { message: 'Enter a valid date in YYYY-MM-DD format.' });

export const minorUnitStringSchema = z
  .string()
  .regex(/^-?\d+$/, 'Must be an integer minor-unit string.');

const baseRangeFields = {
  from: reportDateSchema,
  to: reportDateSchema,
  granularity: reportGranularitySchema.default('day'),
};

function validateRange(v: { from: string; to: string }, ctx: z.RefinementCtx): void {
  const fromMs = Date.parse(`${v.from}T00:00:00.000Z`);
  const toMs = Date.parse(`${v.to}T00:00:00.000Z`);
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) return;
  if (toMs < fromMs) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['to'],
      message: 'End date must be on or after start date.',
    });
    return;
  }
  const inclusiveDays = Math.floor((toMs - fromMs) / 86_400_000) + 1;
  if (inclusiveDays > REPORT_MAX_RANGE_DAYS) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['to'],
      message: `Date range cannot exceed ${REPORT_MAX_RANGE_DAYS} days.`,
    });
  }
}

export const reportRangeQuerySchema = z.object(baseRangeFields).superRefine(validateRange);
export type ReportRangeQuery = z.infer<typeof reportRangeQuerySchema>;

/** plan/50 SH-T83: a day range without buckets. */
export const shippingCostsQuerySchema = z
  .object({ from: reportDateSchema, to: reportDateSchema })
  .superRefine(validateRange);
export type ShippingCostsQuery = z.infer<typeof shippingCostsQuerySchema>;

export const sellerProductsReportQuerySchema = z
  .object({
    ...baseRangeFields,
    cursor: z.string().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .superRefine(validateRange);
export type SellerProductsReportQuery = z.infer<typeof sellerProductsReportQuerySchema>;

export const adminSalesReportQuerySchema = z
  .object({
    ...baseRangeFields,
    sellerId: z.string().uuid().optional(),
    categoryId: z.string().uuid().optional(),
  })
  .superRefine(validateRange);
export type AdminSalesReportQuery = z.infer<typeof adminSalesReportQuerySchema>;

export const adminListReportQuerySchema = z
  .object({
    ...baseRangeFields,
    sellerId: z.string().uuid().optional(),
    categoryId: z.string().uuid().optional(),
    parentId: z.string().uuid().optional(),
    cursor: z.string().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .superRefine(validateRange);
export type AdminListReportQuery = z.infer<typeof adminListReportQuerySchema>;

export const reportTileUnitSchema = z.enum(['money', 'count', 'hours', 'percent']);
export type ReportTileUnit = z.infer<typeof reportTileUnitSchema>;

export const reportTileValueSchema = z.union([minorUnitStringSchema, z.number().int()]);

export const reportDataEnvelopeSchema = z.object({
  data: z.unknown(),
});

export const reportTileSchema = z.object({
  key: z.string().min(1),
  /** `percent` values are integer basis points (100 = 1.00%). */
  unit: reportTileUnitSchema,
  value: reportTileValueSchema.nullable(),
  previous: reportTileValueSchema.nullable(),
  lastYear: reportTileValueSchema.nullable(),
  /** Percentage change vs previous period in basis points (100 = 1.00%), null when unavailable. */
  deltaPreviousBps: z.number().int().nullable(),
  /** Percentage change vs same period last year in basis points, null when unavailable. */
  deltaLastYearBps: z.number().int().nullable(),
});
export type ReportTile = z.infer<typeof reportTileSchema>;

export const reportMetaSchema = z.object({
  range: z.object({ from: reportDateSchema, to: reportDateSchema }),
  granularity: reportGranularitySchema,
  currency: z.literal('USD'),
  daysInUtc: z.literal(true),
  provisional: z.boolean(),
});
export type ReportMeta = z.infer<typeof reportMetaSchema>;

export const sellerSalesPointSchema = z.object({
  bucket: reportDateSchema,
  paidParcels: z.number().int().nonnegative(),
  units: z.number().int().nonnegative(),
  placedParcels: z.number().int().nonnegative(),
  itemSalesMinor: minorUnitStringSchema,
  shippingChargedMinor: minorUnitStringSchema,
  grossSalesMinor: minorUnitStringSchema,
  sellerDiscountMinor: minorUnitStringSchema,
  platformDiscountMinor: minorUnitStringSchema,
  taxCollectedMinor: minorUnitStringSchema,
  buyerPaidMinor: minorUnitStringSchema,
  commissionMinor: minorUnitStringSchema,
  refundsCount: z.number().int().nonnegative(),
  refundsMinor: minorUnitStringSchema,
  refundedWithoutTaxMinor: minorUnitStringSchema,
  refundedTaxMinor: minorUnitStringSchema,
  refundedUnits: z.number().int().nonnegative(),
  netSalesMinor: minorUnitStringSchema,
  avgOrderMinor: minorUnitStringSchema.nullable(),
  cancelledBuyer: z.number().int().nonnegative(),
  cancelledSeller: z.number().int().nonnegative(),
  cancelledAdmin: z.number().int().nonnegative(),
  cancelledSystem: z.number().int().nonnegative(),
});
export type SellerSalesPoint = z.infer<typeof sellerSalesPointSchema>;

export const sellerSalesReportSchema = z.object({
  tiles: z.array(reportTileSchema),
  series: z.array(sellerSalesPointSchema),
  meta: reportMetaSchema,
});
export type SellerSalesReport = z.infer<typeof sellerSalesReportSchema>;

export const sellerProductRowSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid(),
  categoryId: z.string().uuid().nullable(),
  title: z.string().min(1).nullable(),
  sku: z.string().nullable(),
  units: z.number().int().nonnegative(),
  itemSalesMinor: minorUnitStringSchema,
  refundedUnits: z.number().int().nonnegative(),
  refundedItemMinor: minorUnitStringSchema,
  netItemSalesMinor: minorUnitStringSchema,
});
export type SellerProductRow = z.infer<typeof sellerProductRowSchema>;

export const sellerProductsReportSchema = z.object({
  rows: z.array(sellerProductRowSchema),
  nextCursor: z.string().nullable(),
  meta: reportMetaSchema,
});
export type SellerProductsReport = z.infer<typeof sellerProductsReportSchema>;

/** plan/53 SD-P8: a search term is shown only when this many different visitors used it. */
export const SELLER_TRAFFIC_TERM_MIN_VISITORS = 3;
export const SELLER_TRAFFIC_TERM_LIMIT = 20;
export const SELLER_TRAFFIC_TERM_WINDOW_DAYS = 30;

const sellerTrafficCounts = {
  sessions: z.number().int().nonnegative(),
  views: z.number().int().nonnegative(),
  addToCart: z.number().int().nonnegative(),
  units: z.number().int().nonnegative(),
  /** Units ÷ sessions in basis points (SD-D11), null when there are no sessions. */
  unitSessionBps: z.number().int().nonnegative().nullable(),
};

export const sellerTrafficPointSchema = z.object({
  bucket: reportDateSchema,
  ...sellerTrafficCounts,
});
export type SellerTrafficPoint = z.infer<typeof sellerTrafficPointSchema>;

export const sellerTrafficRowSchema = z.object({
  productId: z.string().uuid(),
  title: z.string().min(1).nullable(),
  ...sellerTrafficCounts,
  /** Share of the views that came from search in basis points, null when there are no views. */
  searchShareBps: z.number().int().min(0).max(10_000).nullable(),
});
export type SellerTrafficRow = z.infer<typeof sellerTrafficRowSchema>;

/** plan/53 SD-T28: traffic and conversion of one seller. */
export const sellerTrafficReportSchema = z.object({
  tiles: z.array(reportTileSchema),
  series: z.array(sellerTrafficPointSchema),
  rows: z.array(sellerTrafficRowSchema),
  nextCursor: z.string().nullable(),
  /** First and last UTC day with counted traffic (all shops), null before the first nightly run. */
  coverage: z.object({ from: reportDateSchema, to: reportDateSchema }).nullable(),
  meta: reportMetaSchema,
});
export type SellerTrafficReport = z.infer<typeof sellerTrafficReportSchema>;

export const sellerTrafficTermsSchema = z.object({
  terms: z.array(
    z.object({
      term: z.string().min(1),
      visitors: z.number().int().min(SELLER_TRAFFIC_TERM_MIN_VISITORS),
      views: z.number().int().nonnegative(),
    }),
  ),
});
export type SellerTrafficTerms = z.infer<typeof sellerTrafficTermsSchema>;

export const sellerMoneyPointSchema = z.object({
  bucket: reportDateSchema,
  commissionMinor: minorUnitStringSchema,
  refundMinor: minorUnitStringSchema,
  reserveHoldMinor: minorUnitStringSchema,
  reserveReleaseMinor: minorUnitStringSchema,
  owedOffsetMinor: minorUnitStringSchema,
  payoutTransferMinor: minorUnitStringSchema,
  payoutTransferReversalMinor: minorUnitStringSchema,
  payoutOutsideMinor: minorUnitStringSchema,
  releaseMinor: minorUnitStringSchema,
  commissionReversalMinor: minorUnitStringSchema,
  chargebackLostMinor: minorUnitStringSchema,
});
export type SellerMoneyPoint = z.infer<typeof sellerMoneyPointSchema>;

export const sellerMoneyReportSchema = z.object({
  tiles: z.array(reportTileSchema),
  series: z.array(sellerMoneyPointSchema),
  closingBalances: z.object({
    pendingMinor: minorUnitStringSchema,
    availableMinor: minorUnitStringSchema,
    reserveMinor: minorUnitStringSchema,
  }),
  meta: reportMetaSchema,
});
export type SellerMoneyReport = z.infer<typeof sellerMoneyReportSchema>;

export const adminSalesPointSchema = z.object({
  bucket: reportDateSchema,
  units: z.number().int().nonnegative(),
  itemSalesMinor: minorUnitStringSchema,
  refundedUnits: z.number().int().nonnegative(),
  refundedItemMinor: minorUnitStringSchema.optional(),
  netItemSalesMinor: minorUnitStringSchema.optional(),
  orders: z.number().int().nonnegative().optional(),
  placedOrders: z.number().int().nonnegative().optional(),
  paidParcels: z.number().int().nonnegative().optional(),
  placedParcels: z.number().int().nonnegative().optional(),
  shippingChargedMinor: minorUnitStringSchema.optional(),
  grossSalesMinor: minorUnitStringSchema.optional(),
  sellerDiscountMinor: minorUnitStringSchema.optional(),
  platformDiscountMinor: minorUnitStringSchema.optional(),
  taxCollectedMinor: minorUnitStringSchema.optional(),
  buyerPaidMinor: minorUnitStringSchema.optional(),
  commissionMinor: minorUnitStringSchema.optional(),
  refundsCount: z.number().int().nonnegative().optional(),
  refundsMinor: minorUnitStringSchema.optional(),
  refundedWithoutTaxMinor: minorUnitStringSchema.optional(),
  refundedTaxMinor: minorUnitStringSchema.optional(),
  netSalesMinor: minorUnitStringSchema.optional(),
  avgOrderMinor: minorUnitStringSchema.nullable().optional(),
  cardFeesMinor: minorUnitStringSchema.optional(),
  chargebackOpenedCount: z.number().int().nonnegative().optional(),
  chargebackOpenedMinor: minorUnitStringSchema.optional(),
  chargebackFeeMinor: minorUnitStringSchema.optional(),
  chargebackLostCount: z.number().int().nonnegative().optional(),
  chargebackLostMinor: minorUnitStringSchema.optional(),
  payoutsSentMinor: minorUnitStringSchema.optional(),
  platformNetMinor: minorUnitStringSchema.optional(),
  cancelledBuyer: z.number().int().nonnegative().optional(),
  cancelledSeller: z.number().int().nonnegative().optional(),
  cancelledAdmin: z.number().int().nonnegative().optional(),
  cancelledSystem: z.number().int().nonnegative().optional(),
});
export type AdminSalesPoint = z.infer<typeof adminSalesPointSchema>;

export const adminSalesReportSchema = z.object({
  tiles: z.array(reportTileSchema),
  series: z.array(adminSalesPointSchema),
  meta: reportMetaSchema,
});
export type AdminSalesReport = z.infer<typeof adminSalesReportSchema>;

export const adminSellerRowSchema = z.object({
  sellerId: z.string().uuid(),
  shopName: z.string().min(1),
  paidParcels: z.number().int().nonnegative(),
  units: z.number().int().nonnegative(),
  grossSalesMinor: minorUnitStringSchema,
  sellerDiscountMinor: minorUnitStringSchema,
  refundsMinor: minorUnitStringSchema,
  netSalesMinor: minorUnitStringSchema,
  commissionMinor: minorUnitStringSchema.optional(),
});
export type AdminSellerRow = z.infer<typeof adminSellerRowSchema>;

export const adminSellersReportSchema = z.object({
  rows: z.array(adminSellerRowSchema),
  nextCursor: z.string().nullable(),
  meta: reportMetaSchema,
});
export type AdminSellersReport = z.infer<typeof adminSellersReportSchema>;

export const adminCategoryRowSchema = z.object({
  categoryId: z.string().uuid(),
  name: z.string().min(1),
  hasChildren: z.boolean(),
  units: z.number().int().nonnegative(),
  itemSalesMinor: minorUnitStringSchema,
  refundedUnits: z.number().int().nonnegative(),
  refundedItemMinor: minorUnitStringSchema,
  netItemSalesMinor: minorUnitStringSchema,
});
export type AdminCategoryRow = z.infer<typeof adminCategoryRowSchema>;

export const adminCategoriesReportSchema = z.object({
  rows: z.array(adminCategoryRowSchema),
  nextCursor: z.string().nullable(),
  meta: reportMetaSchema,
});
export type AdminCategoriesReport = z.infer<typeof adminCategoriesReportSchema>;

export const adminProductRowSchema = sellerProductRowSchema.extend({
  sellerId: z.string().uuid(),
  shopName: z.string().min(1),
});
export type AdminProductRow = z.infer<typeof adminProductRowSchema>;

export const adminProductsReportSchema = z.object({
  rows: z.array(adminProductRowSchema),
  nextCursor: z.string().nullable(),
  meta: reportMetaSchema,
});
export type AdminProductsReport = z.infer<typeof adminProductsReportSchema>;

export const adminOpsPointSchema = z.object({
  bucket: reportDateSchema,
  sellersApplied: z.number().int().nonnegative(),
  sellersApproved: z.number().int().nonnegative(),
  sellerApprovalHours: z.number().int().nonnegative(),
  kycReviewed: z.number().int().nonnegative(),
  kycReviewHours: z.number().int().nonnegative(),
  disputesOpened: z.number().int().nonnegative(),
  disputesResolved: z.number().int().nonnegative(),
  disputeResolveHours: z.number().int().nonnegative(),
  fraudReportsOpened: z.number().int().nonnegative(),
  fraudReportsResolved: z.number().int().nonnegative(),
  reviewsHidden: z.number().int().nonnegative(),
  parcelsFlaggedLate: z.number().int().nonnegative(),
});
export type AdminOpsPoint = z.infer<typeof adminOpsPointSchema>;

export const adminOperationsReportSchema = z.object({
  tiles: z.array(reportTileSchema),
  series: z.array(adminOpsPointSchema),
  rightNow: z.object({
    kycPending: z.number().int().nonnegative(),
    proposalsPending: z.number().int().nonnegative(),
    fraudReportsOpen: z.number().int().nonnegative(),
    disputesOpen: z.number().int().nonnegative(),
    parcelsLate: z.number().int().nonnegative(),
  }),
  meta: reportMetaSchema,
});
export type AdminOperationsReport = z.infer<typeof adminOperationsReportSchema>;

export const adminMoneyPointSchema = z.object({
  bucket: reportDateSchema,
  commissionMinor: minorUnitStringSchema,
  platformDiscountMinor: minorUnitStringSchema,
  cardFeesMinor: minorUnitStringSchema,
  chargebackLossesMinor: minorUnitStringSchema,
  chargebackFeesMinor: minorUnitStringSchema,
  taxCollectedMinor: minorUnitStringSchema,
  taxRefundedMinor: minorUnitStringSchema,
  payoutsSentMinor: minorUnitStringSchema,
  platformNetMinor: minorUnitStringSchema,
});
export type AdminMoneyPoint = z.infer<typeof adminMoneyPointSchema>;

export const adminMoneyReportSchema = z.object({
  tiles: z.array(reportTileSchema),
  series: z.array(adminMoneyPointSchema),
  meta: reportMetaSchema,
});
export type AdminMoneyReport = z.infer<typeof adminMoneyReportSchema>;

/** CSV column keys per report (RP-T5). Visible localized headers come from i18n in the apps. */
export const REPORT_CSV_COLUMNS = {
  shippingCosts: [
    'zone',
    'way',
    'outboundFees',
    'returnFees',
    'labelCost',
    'labels',
    'feesMinusCost',
  ],
  sellerSales: [
    'bucket',
    'currency',
    'paidParcels',
    'units',
    'placedParcels',
    'itemSales',
    'shippingCharged',
    'grossSales',
    'sellerDiscount',
    'platformDiscount',
    'taxCollected',
    'buyerPaid',
    'commission',
    'refundsCount',
    'refunds',
    'refundedWithoutTax',
    'refundedTax',
    'refundedUnits',
    'netSales',
    'avgOrder',
    'cancelledBuyer',
    'cancelledSeller',
    'cancelledAdmin',
    'cancelledSystem',
  ],
  sellerProducts: [
    'productId',
    'variantId',
    'title',
    'sku',
    'currency',
    'units',
    'itemSales',
    'refundedUnits',
    'refundedItem',
    'netItemSales',
  ],
  sellerTraffic: [
    'day',
    'productId',
    'title',
    'sessions',
    'views',
    'addToCart',
    'units',
    'unitSessionPercent',
    'searchSharePercent',
  ],
  sellerMoney: [
    'bucket',
    'currency',
    'commission',
    'refund',
    'reserveHold',
    'reserveRelease',
    'owedOffset',
    'payoutTransfer',
    'payoutTransferReversal',
    'payoutOutside',
    'release',
    'commissionReversal',
    'chargebackLost',
  ],
  adminSales: [
    'bucket',
    'currency',
    'orders',
    'paidParcels',
    'units',
    'placedOrders',
    'placedParcels',
    'itemSales',
    'shippingCharged',
    'grossSales',
    'sellerDiscount',
    'platformDiscount',
    'taxCollected',
    'buyerPaid',
    'commission',
    'refundsCount',
    'refunds',
    'refundedWithoutTax',
    'refundedTax',
    'netSales',
    'avgOrder',
    'cardFees',
    'chargebackOpenedCount',
    'chargebackOpened',
    'chargebackFee',
    'chargebackLostCount',
    'chargebackLost',
    'payoutsSent',
    'platformNet',
  ],
  adminSalesNoFinance: [
    'bucket',
    'currency',
    'orders',
    'paidParcels',
    'units',
    'placedOrders',
    'placedParcels',
    'itemSales',
    'shippingCharged',
    'grossSales',
    'sellerDiscount',
    'refundsCount',
    'refunds',
    'netSales',
    'avgOrder',
  ],
  adminSalesSeller: [
    'bucket',
    'currency',
    'paidParcels',
    'units',
    'placedParcels',
    'itemSales',
    'shippingCharged',
    'grossSales',
    'sellerDiscount',
    'platformDiscount',
    'taxCollected',
    'buyerPaid',
    'commission',
    'refundsCount',
    'refunds',
    'refundedWithoutTax',
    'refundedTax',
    'netSales',
  ],
  adminSalesSellerNoFinance: [
    'bucket',
    'currency',
    'paidParcels',
    'units',
    'placedParcels',
    'itemSales',
    'shippingCharged',
    'grossSales',
    'sellerDiscount',
    'refundsCount',
    'refunds',
    'netSales',
  ],
  adminSalesCategory: [
    'bucket',
    'currency',
    'units',
    'itemSales',
    'refundedUnits',
    'refundedItem',
    'netItemSales',
  ],
  adminSellers: [
    'sellerId',
    'shopName',
    'currency',
    'paidParcels',
    'units',
    'grossSales',
    'sellerDiscount',
    'refunds',
    'netSales',
    'commission',
  ],
  adminSellersNoFinance: [
    'sellerId',
    'shopName',
    'currency',
    'paidParcels',
    'units',
    'grossSales',
    'sellerDiscount',
    'refunds',
    'netSales',
  ],
  adminCategories: [
    'categoryId',
    'name',
    'currency',
    'units',
    'itemSales',
    'refundedUnits',
    'refundedItem',
    'netItemSales',
  ],
  adminProducts: [
    'sellerId',
    'shopName',
    'productId',
    'variantId',
    'title',
    'sku',
    'currency',
    'units',
    'itemSales',
    'refundedUnits',
    'refundedItem',
    'netItemSales',
  ],
  adminOperations: [
    'bucket',
    'sellersApplied',
    'sellersApproved',
    'sellerApprovalHours',
    'kycReviewed',
    'kycReviewHours',
    'disputesOpened',
    'disputesResolved',
    'disputeResolveHours',
    'fraudReportsOpened',
    'fraudReportsResolved',
    'reviewsHidden',
    'parcelsFlaggedLate',
  ],
  adminMoney: [
    'bucket',
    'currency',
    'commission',
    'platformDiscount',
    'cardFees',
    'chargebackLosses',
    'chargebackFees',
    'taxCollected',
    'taxRefunded',
    'payoutsSent',
    'platformNet',
  ],
} as const;

/**
 * plan/50 SH-T83 "Shipping costs by zone". Fees are the movements of the ledger account
 * `shipping_revenue` on these UTC days (fees given back are taken off); label costs belong to the
 * day the label was bought. `labelCostMinor`, `marginMinor` and `labels` are null for a zone of our
 * own staff without labels: only its fees are shown.
 */
const shippingCostsFieldsSchema = z.object({
  outboundFeesMinor: minorUnitStringSchema,
  returnFeesMinor: minorUnitStringSchema,
  labelCostMinor: minorUnitStringSchema.nullable(),
  /** Labels Shopnetic pays for: not the voided ones, not the unused return labels. */
  labels: z.number().int().min(0).nullable(),
  marginMinor: minorUnitStringSchema.nullable(),
});

export const shippingCostsRowSchema = shippingCostsFieldsSchema.extend({
  /** null: orders placed before zones, or a movement without an order. */
  zoneId: z.string().uuid().nullable(),
  zoneName: z.string().nullable(),
  way: z.enum(['own_staff', 'carrier']).nullable(),
});
export type ShippingCostsRow = z.infer<typeof shippingCostsRowSchema>;

export const shippingCostsReportSchema = z.object({
  from: reportDateSchema,
  to: reportDateSchema,
  rows: z.array(shippingCostsRowSchema),
  total: shippingCostsFieldsSchema.extend({
    labelCostMinor: minorUnitStringSchema,
    labels: z.number().int().min(0),
    marginMinor: minorUnitStringSchema,
  }),
});
export type ShippingCostsReport = z.infer<typeof shippingCostsReportSchema>;

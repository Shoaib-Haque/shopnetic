import { z } from 'zod';

/**
 * Stripe reconciliation contracts (plan/44 SP-T32, SP-T33, S5).
 */

export const reconciliationIssueKindEnumSchema = z.enum([
  'missing_at_stripe',
  'missing_here',
  'amount_mismatch',
  'fee_mismatch',
  'refund_failed',
  'partial_dispute',
  'other',
  // plan/33 TX-T15: our_ref is the parcel (sub-order) id.
  'tax_not_recorded',
  'tax_calculation_expired',
  // plan/46 INV-T9: our_ref is the parcel id (invoice) or refund id (credit note).
  'document_not_issued',
  // plan/30 RP-T4: our_ref is the UTC day (YYYY-MM-DD).
  'report_ledger_mismatch',
  'reco_job_empty',
]);
export type ReconciliationIssueKind = z.infer<typeof reconciliationIssueKindEnumSchema>;

export const reconciliationIssueStatusFilterSchema = z.enum(['open', 'resolved', 'all']);
export type ReconciliationIssueStatusFilter = z.infer<typeof reconciliationIssueStatusFilterSchema>;

export const listReconciliationIssuesQuerySchema = z.object({
  status: reconciliationIssueStatusFilterSchema.default('open'),
  kind: reconciliationIssueKindEnumSchema.optional(),
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListReconciliationIssuesQuery = z.infer<typeof listReconciliationIssuesQuerySchema>;

export const reconciliationOurRefKindSchema = z.enum([
  'capture',
  'refund',
  'chargeback',
  'sub_order',
]);
export type ReconciliationOurRefKind = z.infer<typeof reconciliationOurRefKindSchema>;

export const reconciliationIssueViewSchema = z.object({
  id: z.string().uuid(),
  kind: reconciliationIssueKindEnumSchema,
  providerRef: z.string().nullable(),
  ourRef: z.string().uuid().nullable(),
  ourRefKind: reconciliationOurRefKindSchema.nullable().default(null),
  expectedMinor: z.number().int().nullable(),
  actualMinor: z.number().int().nullable(),
  currency: z.string().length(3),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  detectedAt: z.string().datetime(),
  resolvedAt: z.string().datetime().nullable(),
  resolvedByAccountId: z.string().uuid().nullable(),
  resolvedByName: z.string().nullable(),
  note: z.string().nullable(),
  updatedAt: z.string().datetime(),
  orderId: z.string().uuid().nullable(),
  orderNumber: z.string().nullable(),
  subOrderId: z.string().uuid().nullable(),
  stripeDashboardUrl: z.string().url().nullable(),
});
export type ReconciliationIssueView = z.infer<typeof reconciliationIssueViewSchema>;

export const reconciliationIssueListResponseSchema = z.object({
  data: z.array(reconciliationIssueViewSchema),
  meta: z.object({
    requestId: z.string(),
    nextCursor: z.string().uuid().nullable().optional(),
  }),
});
export type ReconciliationIssueListResponse = z.infer<typeof reconciliationIssueListResponseSchema>;

export const reconciliationIssueSingleResponseSchema = z.object({
  data: reconciliationIssueViewSchema,
  meta: z.object({
    requestId: z.string(),
  }),
});
export type ReconciliationIssueSingleResponse = z.infer<
  typeof reconciliationIssueSingleResponseSchema
>;

export const resolveReconciliationIssueRequestSchema = z.object({
  note: z.string().trim().min(3).max(500),
  expectedUpdatedAt: z.string().datetime(),
});
export type ResolveReconciliationIssueRequest = z.infer<
  typeof resolveReconciliationIssueRequestSchema
>;

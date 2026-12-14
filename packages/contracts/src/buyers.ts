import { z } from 'zod';
import { buyerTaxExemptSchema } from './tax.js';
import { orderStatusSchema, subOrderStatusSchema } from './orders.js';

/**
 * Admin buyer management (plan/43 BM1). `buyerStatus` is separate from the account status: it
 * blocks buying only, so a seller's portal keeps working (BM-D7).
 */
export const buyerStatusSchema = z.enum([
  'active',
  'suspended',
  'banned',
  'deletion_scheduled',
  'anonymized',
]);
export type BuyerStatus = z.infer<typeof buyerStatusSchema>;

export const BUYER_REASON_MIN = 3;
export const BUYER_REASON_MAX = 500;
export const BUYER_NOTE_MAX = 500;
export const BUYER_SEARCH_MAX = 100;

export const adminBuyerListQuerySchema = z.object({
  q: z.string().trim().max(BUYER_SEARCH_MAX).optional(),
  status: buyerStatusSchema.optional(),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminBuyerListQuery = z.infer<typeof adminBuyerListQuerySchema>;

export const adminBuyerSummarySchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  /** From the default (else newest) saved address; accounts have no name of their own. */
  name: z.string().nullable(),
  status: buyerStatusSchema,
  joinedAt: z.string().datetime(),
  orderCount: z.number().int().min(0),
  lastOrderAt: z.string().datetime().nullable(),
  points: z.number().int().min(0),
  /** The account also owns a seller: a block stops buying only (BM-D7). */
  sellerName: z.string().nullable(),
});
export type AdminBuyerSummary = z.infer<typeof adminBuyerSummarySchema>;

export const adminBuyerPageSchema = z.object({
  data: z.array(adminBuyerSummarySchema),
  nextCursor: z.string().uuid().nullable(),
});
export type AdminBuyerPage = z.infer<typeof adminBuyerPageSchema>;

/** The list envelope over the wire: `{ data, meta: { nextCursor } }`. */
export const adminBuyerListResponseSchema = z.object({
  data: z.array(adminBuyerSummarySchema),
  meta: z.object({ nextCursor: z.string().uuid().nullable() }),
});
export type AdminBuyerListResponse = z.infer<typeof adminBuyerListResponseSchema>;

export const buyerActionSchema = z.enum(['suspend', 'reinstate', 'ban', 'unban']);
export type BuyerAction = z.infer<typeof buyerActionSchema>;

/** Everything the status history shows: the four actions and anonymize (BM3). */
export const buyerHistoryActionSchema = z.enum([
  ...buyerActionSchema.options,
  'anonymize',
  'deletion_requested',
  'deletion_cancelled',
]);
export type BuyerHistoryAction = z.infer<typeof buyerHistoryActionSchema>;

export const buyerStatusEventSchema = z.object({
  action: buyerHistoryActionSchema,
  from: buyerStatusSchema,
  to: buyerStatusSchema,
  reason: z.string().nullable(),
  noteToBuyer: z.string().nullable(),
  cancelledParcels: z.number().int().min(0),
  staffEmail: z.string().nullable(),
  at: z.string().datetime(),
});
export type BuyerStatusEvent = z.infer<typeof buyerStatusEventSchema>;

/** A parcel that is not final yet (BM-D2). Only `canCancel` ones are cancelled by the dialog. */
export const adminBuyerOpenParcelSchema = z.object({
  id: z.string().uuid(),
  orderId: z.string().uuid(),
  orderNumber: z.string(),
  sellerName: z.string(),
  status: subOrderStatusSchema,
  totalMinor: z.number().int().min(0),
  /** Before pickup: the suspend/ban dialog may cancel it. */
  canCancel: z.boolean(),
});
export type AdminBuyerOpenParcel = z.infer<typeof adminBuyerOpenParcelSchema>;

export const adminBuyerOrderSchema = z.object({
  id: z.string().uuid(),
  orderNumber: z.string(),
  status: orderStatusSchema,
  placedAt: z.string().datetime(),
  grandTotalMinor: z.number().int().min(0),
});
export type AdminBuyerOrder = z.infer<typeof adminBuyerOrderSchema>;

/** Why anonymize cannot run now (BM-D3): finish or close these first. */
/** `wallet_not_settled`: a wallet balance or an open cash-out (plan/47 RT4). */
export const anonymizeBlockerSchema = z.enum([
  'open_parcels',
  'open_disputes',
  'owns_seller',
  'wallet_not_settled',
]);
export type AnonymizeBlocker = z.infer<typeof anonymizeBlockerSchema>;

export const adminBuyerDetailSchema = adminBuyerSummarySchema.extend({
  emailVerified: z.boolean(),
  phone: z.string().nullable(),
  statusChangedAt: z.string().datetime().nullable(),
  /** For `expectedUpdatedAt` on actions. */
  updatedAt: z.string().datetime(),
  /** BM-D4: when a self-serve deletion runs (`deletion_scheduled` only). */
  deletionDueAt: z.string().datetime().nullable(),
  lastSignInAt: z.string().datetime().nullable(),
  activeSessions: z.number().int().min(0),
  timezone: z.string().nullable(),
  addressCount: z.number().int().min(0),
  counts: z.object({
    reviews: z.number().int().min(0),
    questions: z.number().int().min(0),
    reports: z.number().int().min(0),
    disputes: z.number().int().min(0),
  }),
  recentOrders: z.array(adminBuyerOrderSchema),
  openParcels: z.array(adminBuyerOpenParcelSchema),
  history: z.array(buyerStatusEventSchema),
  /** What this staff member may do now (by permission and status). */
  allowedActions: z.array(buyerActionSchema),
  /** BM3: this staff member may anonymize (permission and status); see `anonymizeBlockers`. */
  canAnonymize: z.boolean(),
  /** BM-D3: why anonymize is refused right now; empty when it may run. */
  anonymizeBlockers: z.array(anonymizeBlockerSchema),
  /** plan/33 TX-D6: set when staff marked the buyer tax exempt (also after the end date). */
  taxExempt: buyerTaxExemptSchema.nullable(),
  /** This staff member has `buyer:tax`. */
  canManageTaxExempt: z.boolean(),
});
export type AdminBuyerDetail = z.infer<typeof adminBuyerDetailSchema>;

export const adminBuyerActionInputSchema = z.object({
  action: buyerActionSchema,
  reason: z.string().trim().min(BUYER_REASON_MIN).max(BUYER_REASON_MAX),
  /** BM-D8: optional; only this goes in the email. */
  noteToBuyer: z
    .string()
    .trim()
    .max(BUYER_NOTE_MAX)
    .optional()
    .transform((v) => (v ? v : undefined)),
  /** BM-D2: cancel the parcels that are not picked up yet (suspend and ban only). */
  cancelOpenParcels: z.boolean().default(false),
  expectedUpdatedAt: z.string().datetime(),
});
export type AdminBuyerActionInput = z.input<typeof adminBuyerActionInputSchema>;
export type AdminBuyerActionParsed = z.output<typeof adminBuyerActionInputSchema>;

/** Which status an action moves to, and from which statuses it is allowed. */
export const BUYER_ACTION_RULES: Record<
  BuyerAction,
  { from: readonly BuyerStatus[]; to: BuyerStatus }
> = {
  suspend: { from: ['active'], to: 'suspended' },
  reinstate: { from: ['suspended'], to: 'active' },
  ban: { from: ['active', 'suspended'], to: 'banned' },
  unban: { from: ['banned'], to: 'active' },
};

/** Payload of the identity outbox event `buyer.status_changed` (email, BM-D8). */
export const buyerStatusChangedPayloadSchema = z.object({
  accountId: z.string().uuid(),
  action: buyerActionSchema,
  from: buyerStatusSchema,
  to: buyerStatusSchema,
  noteToBuyer: z.string().nullable(),
});
export type BuyerStatusChangedPayload = z.infer<typeof buyerStatusChangedPayloadSchema>;

// --- GDPR anonymize (plan/43 BM3, BM-D3, BM-D10) ---------------------------------------------

/** The made-up domain of an anonymized account's email (`.invalid` never resolves, RFC 2606). */
export const ANONYMIZED_EMAIL_DOMAIN = 'anonymized.invalid';

export function anonymizedEmail(accountId: string): string {
  return `deleted-${accountId}@${ANONYMIZED_EMAIL_DOMAIN}`;
}

export function isAnonymizedEmail(email: string | null | undefined): boolean {
  return email?.toLowerCase().endsWith(`@${ANONYMIZED_EMAIL_DOMAIN}`) ?? false;
}

/** Statuses anonymize may start from (everything but `anonymized`). */
export const BUYER_ANONYMIZE_FROM: readonly BuyerStatus[] = [
  'active',
  'suspended',
  'banned',
  'deletion_scheduled',
];

export const BUYER_CONFIRM_EMAIL_MAX = 320;

export const adminBuyerAnonymizeInputSchema = z.object({
  reason: z.string().trim().min(BUYER_REASON_MIN).max(BUYER_REASON_MAX),
  /** The buyer's email typed again; must match (case does not matter). */
  confirmEmail: z.string().trim().min(1).max(BUYER_CONFIRM_EMAIL_MAX),
  expectedUpdatedAt: z.string().datetime(),
});
export type AdminBuyerAnonymizeInput = z.infer<typeof adminBuyerAnonymizeInputSchema>;

// --- Self-serve delete (plan/43 BM3b, BM-D4) --------------------------------------------------

/** The cool-off: the account is anonymized this many days after the request. */
export const BUYER_DELETION_COOL_OFF_DAYS = 7;
/** What the buyer types to confirm. */
export const BUYER_DELETION_WORD = 'DELETE';

export const buyerDeletionRequestSchema = z.object({
  password: z.string().min(1).max(128),
  confirm: z.literal(BUYER_DELETION_WORD),
});
export type BuyerDeletionRequest = z.infer<typeof buyerDeletionRequestSchema>;

export const buyerDeletionResponseSchema = z.object({
  data: z.object({ deletionDueAt: z.string().datetime() }),
});
export type BuyerDeletionResponse = z.infer<typeof buyerDeletionResponseSchema>;

/** The 409 body on sign-in during the cool-off (BM-D4). */
export const deletionScheduledErrorSchema = z.object({
  error: z.object({
    code: z.literal('ACCOUNT_DELETION_SCHEDULED'),
    deletionDueAt: z.string().datetime(),
  }),
});

/** Payload of the identity outbox event `identity.buyer_deletion_changed` (emails). */
export const buyerDeletionChangedPayloadSchema = z.object({
  accountId: z.string().uuid(),
  kind: z.enum(['requested', 'cancelled']),
  deletionDueAt: z.string().datetime().nullable(),
});
export type BuyerDeletionChangedPayload = z.infer<typeof buyerDeletionChangedPayloadSchema>;

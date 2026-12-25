import { z } from 'zod';

/**
 * Seller payouts (plan/45). Rules shared by api, workers, admin and seller.
 * Money is in minor units (cents); the ledger code uses bigint, these contracts use number.
 */

/** PO-D4: a payable amount below $10.00 waits for the next run. */
export const PAYOUT_MINIMUM_MINOR = 1000;
/** PO-D6: owed money unpaid for more than this many days holds payouts. */
export const PAYOUT_OWED_OVERDUE_DAYS = 30;
/** PO-T21: payouts wait this long after the seller changes bank details in Stripe. */
export const PAYOUT_BANK_CHANGE_HOLD_HOURS = 72;
/** PO-D5 / PO-T18: reserve limits an admin can set. */
export const PAYOUT_RESERVE_PERCENT_MAX = 50;
export const PAYOUT_RESERVE_DAYS_MIN = 1;
export const PAYOUT_RESERVE_DAYS_MAX = 180;

/**
 * Why a seller will not be paid in the next run (PO-T10), in the order they are checked.
 * All that apply are returned.
 */
export const PAYOUT_INELIGIBLE_REASONS = [
  'payouts_paused',
  'seller_held',
  'seller_suspended',
  'owed_overdue',
  'stripe_not_ready',
  'terms_not_accepted',
  'bank_changed_recently',
  'below_minimum',
  'nothing_to_pay',
] as const;
export const payoutIneligibleReasonSchema = z.enum(PAYOUT_INELIGIBLE_REASONS);
export type PayoutIneligibleReason = z.infer<typeof payoutIneligibleReasonSchema>;

export const payoutMethodSchema = z.enum(['stripe_transfer', 'outside_stripe']);
export type PayoutMethodDto = z.infer<typeof payoutMethodSchema>;

export const sellerPayoutStatusSchema = z.enum(['pending', 'sent', 'failed', 'reversed']);
export type SellerPayoutStatusDto = z.infer<typeof sellerPayoutStatusSchema>;

export const payoutRunStatusSchema = z.enum(['running', 'done', 'failed', 'paused']);
export type PayoutRunStatusDto = z.infer<typeof payoutRunStatusSchema>;

const reasonText = z
  .string()
  .trim()
  .min(3, 'Enter a reason (at least 3 characters).')
  .max(500, 'Use at most 500 characters.');

/** Admin sets a seller's reserve (P3). 0 % turns it off; then days may be left out. */
export const payoutReserveInputSchema = z
  .object({
    percent: z.number().int().min(0).max(PAYOUT_RESERVE_PERCENT_MAX),
    days: z.number().int().min(PAYOUT_RESERVE_DAYS_MIN).max(PAYOUT_RESERVE_DAYS_MAX).nullable(),
    reason: reasonText,
    expectedUpdatedAt: z.string().datetime().nullable(),
  })
  .refine((v) => v.percent === 0 || v.days !== null, {
    message: 'Enter the number of days the reserve is held.',
    path: ['days'],
  });
export type PayoutReserveInput = z.infer<typeof payoutReserveInputSchema>;

/** Seller balances that matter for payouts, in minor units. Owed is what the seller owes. */
export const sellerPayoutBalancesSchema = z.object({
  escrowMinor: z.number().int(),
  availableMinor: z.number().int(),
  reserveMinor: z.number().int(),
  owedMinor: z.number().int(),
  payableMinor: z.number().int(),
});
export type SellerPayoutBalances = z.infer<typeof sellerPayoutBalancesSchema>;

export const payoutTermsSchema = z.object({
  version: z.number().int().positive(),
  effectiveAt: z.string().datetime(),
  body: z.string(),
});
export type PayoutTermsDto = z.infer<typeof payoutTermsSchema>;

// ---------------------------------------------------------------------------------------------
// Admin payouts (plan/45 P3, PO-T25 – PO-T26)
// ---------------------------------------------------------------------------------------------

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Failure code a run writes when the platform's Stripe balance was too low (PO-T13). */
export const PAYOUT_FAILURE_PLATFORM_BALANCE_LOW = 'platform_balance_low';

/** What the signed-in staff member may do on the payout screens (the API decides). */
export const payoutCapabilitiesSchema = z.object({
  manage: z.boolean(),
  pause: z.boolean(),
});
export type PayoutCapabilities = z.infer<typeof payoutCapabilitiesSchema>;

export const payoutControlViewSchema = z.object({
  paused: z.boolean(),
  pausedReason: z.string().nullable(),
  pausedByName: z.string().nullable(),
  pausedAt: z.string().datetime().nullable(),
  /** Edit guard for pause / resume; `null` before the first change. */
  updatedAt: z.string().datetime().nullable(),
});
export type PayoutControlView = z.infer<typeof payoutControlViewSchema>;

export const payoutsOverviewSchema = z.object({
  control: payoutControlViewSchema,
  can: payoutCapabilitiesSchema,
  /** Next Monday 03:00 UTC run. */
  nextRunAt: z.string().datetime(),
});
export type PayoutsOverview = z.infer<typeof payoutsOverviewSchema>;

export const payoutRunViewSchema = z.object({
  week: isoDay,
  status: payoutRunStatusSchema,
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  sellersPaid: z.number().int(),
  totalMinor: z.number().int(),
  skipped: z.number().int(),
  failed: z.number().int(),
  errorCode: z.string().nullable(),
});
export type PayoutRunView = z.infer<typeof payoutRunViewSchema>;

export const sellerPayoutViewSchema = z.object({
  id: z.string().uuid(),
  runWeek: isoDay.nullable(),
  sellerId: z.string().uuid(),
  sellerName: z.string(),
  method: payoutMethodSchema,
  amountMinor: z.number().int(),
  currency: z.string().length(3),
  status: sellerPayoutStatusSchema,
  stripeTransferRef: z.string().nullable(),
  stripeDashboardUrl: z.string().url().nullable(),
  failureCode: z.string().nullable(),
  reference: z.string().nullable(),
  note: z.string().nullable(),
  createdByName: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type SellerPayoutView = z.infer<typeof sellerPayoutViewSchema>;

export const payoutRunSkippedSellerSchema = z.object({
  sellerId: z.string().uuid(),
  sellerName: z.string(),
  payableMinor: z.number().int(),
  reasons: z.array(payoutIneligibleReasonSchema),
});
export type PayoutRunSkippedSeller = z.infer<typeof payoutRunSkippedSellerSchema>;

export const payoutRunDetailSchema = z.object({
  run: payoutRunViewSchema,
  payouts: z.array(sellerPayoutViewSchema),
  /** `null` for runs finished before skip reasons were stored. */
  skippedSellers: z.array(payoutRunSkippedSellerSchema).nullable(),
});
export type PayoutRunDetail = z.infer<typeof payoutRunDetailSchema>;

export const listPayoutRunsQuerySchema = z.object({
  /** The last week of the previous page. */
  cursor: isoDay.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListPayoutRunsQuery = z.infer<typeof listPayoutRunsQuerySchema>;

export const listSellerPayoutsQuerySchema = z.object({
  sellerId: z.string().uuid().optional(),
  status: sellerPayoutStatusSchema.optional(),
  method: payoutMethodSchema.optional(),
  /** Created on or after this UTC day. */
  from: isoDay.optional(),
  /** Created on or before this UTC day. */
  to: isoDay.optional(),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListSellerPayoutsQuery = z.infer<typeof listSellerPayoutsQuerySchema>;

export const payoutRunListResponseSchema = z.object({
  data: z.array(payoutRunViewSchema),
  meta: z.object({ requestId: z.string(), nextCursor: isoDay.nullable() }),
});
export const sellerPayoutListResponseSchema = z.object({
  data: z.array(sellerPayoutViewSchema),
  meta: z.object({ requestId: z.string(), nextCursor: z.string().uuid().nullable() }),
});

/** Pause or resume all payouts (Super Admin, PO-D9). */
export const payoutPauseInputSchema = z.object({
  reason: reasonText,
  expectedUpdatedAt: z.string().datetime().nullable(),
});
export type PayoutPauseInput = z.infer<typeof payoutPauseInputSchema>;

/** Hold or release one seller's payouts (PO-D8). */
export const payoutHoldInputSchema = z.object({
  reason: reasonText,
  expectedUpdatedAt: z.string().datetime().nullable(),
});
export type PayoutHoldInput = z.infer<typeof payoutHoldInputSchema>;

export const PAYOUT_REFERENCE_MIN = 3;
export const PAYOUT_REFERENCE_MAX = 100;
export const PAYOUT_NOTE_MAX = 500;

/** "Record payment outside Stripe" (PO-D7, PO-T7): amount ≤ payable, checked by the API. */
export const payoutOutsideInputSchema = z.object({
  amountMinor: z.number().int().min(1, 'Enter an amount above $0.00.'),
  reference: z
    .string()
    .trim()
    .min(PAYOUT_REFERENCE_MIN, 'Enter the bank reference (at least 3 characters).')
    .max(PAYOUT_REFERENCE_MAX, 'Use at most 100 characters.'),
  note: z.string().trim().max(PAYOUT_NOTE_MAX, 'Use at most 500 characters.').nullable(),
  expectedUpdatedAt: z.string().datetime().nullable(),
});
export type PayoutOutsideInput = z.infer<typeof payoutOutsideInputSchema>;

export const sellerPayoutSettingViewSchema = z.object({
  hold: z.boolean(),
  holdReason: z.string().nullable(),
  heldAt: z.string().datetime().nullable(),
  heldByName: z.string().nullable(),
  reservePercent: z.number().int(),
  reserveDays: z.number().int().nullable(),
  reserveReason: z.string().nullable(),
  owedSince: z.string().datetime().nullable(),
  bankChangedAt: z.string().datetime().nullable(),
  /** plan/53 SD-P11: staff let the weekly run pay this seller while suspended. */
  payWhileSuspended: z.boolean().default(false),
  payWhileSuspendedReason: z.string().nullable().default(null),
  /** Edit guard; `null` while the seller has no settings row. */
  updatedAt: z.string().datetime().nullable(),
});
export type SellerPayoutSettingView = z.infer<typeof sellerPayoutSettingViewSchema>;

/** The seller window "Payouts" section (PO-T26). */
export const sellerPayoutSummarySchema = z.object({
  sellerId: z.string().uuid(),
  balances: sellerPayoutBalancesSchema,
  /** Money in payout rows not yet sent (pending or failed). */
  openMinor: z.number().int(),
  eligible: z.boolean(),
  reasons: z.array(payoutIneligibleReasonSchema),
  setting: sellerPayoutSettingViewSchema,
  termsVersion: z.number().int().nullable(),
  termsAccepted: z.boolean(),
  nextReserveReleaseAt: z.string().datetime().nullable(),
  lastPayouts: z.array(sellerPayoutViewSchema),
  can: payoutCapabilitiesSchema,
});
export type SellerPayoutSummary = z.infer<typeof sellerPayoutSummarySchema>;

/** Seller outbox event when an admin changes a seller's payouts (seller bell + email, PO-T24). */
export const SELLER_PAYOUT_CHANGE_KINDS = [
  'held',
  'hold_released',
  'reserve_changed',
  'outside_recorded',
] as const;
export const sellerPayoutChangedPayloadSchema = z.object({
  sellerId: z.string().uuid(),
  accountId: z.string().uuid(),
  kind: z.enum(SELLER_PAYOUT_CHANGE_KINDS),
  reason: z.string().nullable(),
  reservePercent: z.number().int().nullable(),
  reserveDays: z.number().int().nullable(),
  amountMinor: z.number().int().nullable(),
  reference: z.string().nullable(),
  payoutId: z.string().uuid().nullable(),
});
export type SellerPayoutChangedPayload = z.infer<typeof sellerPayoutChangedPayloadSchema>;

// ---------------------------------------------------------------------------------------------
// Seller payouts (plan/45 P4, PO-T28 – PO-T29)
// ---------------------------------------------------------------------------------------------

/** What the seller sees about their next payout. No staff names. */
export const sellerPayoutOverviewSchema = z.object({
  currency: z.literal('USD'),
  balances: sellerPayoutBalancesSchema,
  /** Money in a payout not sent yet (pending, or failed and retried in the next run). */
  openMinor: z.number().int(),
  eligible: z.boolean(),
  reasons: z.array(payoutIneligibleReasonSchema),
  nextRunAt: z.string().datetime(),
  holdReason: z.string().nullable(),
  reserve: z.object({ percent: z.number().int(), days: z.number().int() }).nullable(),
  nextReserveReleaseAt: z.string().datetime().nullable(),
  owedSince: z.string().datetime().nullable(),
  /** End of the 72 h wait after a bank change, when it is still running. */
  bankHoldUntil: z.string().datetime().nullable(),
  terms: z.object({ version: z.number().int().positive(), accepted: z.boolean() }).nullable(),
  /** Failure code of the newest payout still open (not sent yet), if it failed. */
  lastFailureCode: z.string().nullable(),
});
export type SellerPayoutOverview = z.infer<typeof sellerPayoutOverviewSchema>;

/** One payout as the seller sees it. */
export const sellerOwnPayoutSchema = z.object({
  id: z.string().uuid(),
  runWeek: isoDay.nullable(),
  method: payoutMethodSchema,
  amountMinor: z.number().int(),
  currency: z.string(),
  status: sellerPayoutStatusSchema,
  stripeTransferRef: z.string().nullable(),
  failureCode: z.string().nullable(),
  reference: z.string().nullable(),
  createdAt: z.string().datetime(),
});
export type SellerOwnPayout = z.infer<typeof sellerOwnPayoutSchema>;

export const listOwnPayoutsQuerySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListOwnPayoutsQuery = z.infer<typeof listOwnPayoutsQuerySchema>;

export const sellerOwnPayoutListResponseSchema = z.object({
  data: z.array(sellerOwnPayoutSchema),
  meta: z.object({ requestId: z.string().optional(), nextCursor: z.string().nullable() }),
});

/** Current payout terms and whether this seller accepted them. */
export const sellerPayoutTermsViewSchema = payoutTermsSchema.extend({
  accepted: z.boolean(),
  acceptedAt: z.string().datetime().nullable(),
});
export type SellerPayoutTermsView = z.infer<typeof sellerPayoutTermsViewSchema>;

export const payoutTermsAcceptInputSchema = z.object({
  version: z.number().int().positive(),
});
export type PayoutTermsAcceptInput = z.infer<typeof payoutTermsAcceptInputSchema>;

// ---------------------------------------------------------------------------
// plan/45 P5: monthly statements (PO-T30 – PO-T32)
// ---------------------------------------------------------------------------

/** `YYYY-MM` (UTC month). */
export const statementMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const sellerStatementSchema = z.object({
  id: z.string().uuid(),
  month: statementMonthSchema,
  createdAt: z.string().datetime(),
  /** Later than createdAt when the month was built again. */
  updatedAt: z.string().datetime(),
});
export type SellerStatement = z.infer<typeof sellerStatementSchema>;

export const statementFormatSchema = z.enum(['pdf', 'csv', 'xlsx']);
export type StatementFormat = z.infer<typeof statementFormatSchema>;

export const statementDownloadQuerySchema = z.object({ format: statementFormatSchema });

/** Short-lived signed link to the file (PO-T31); open it right away. */
export const statementDownloadSchema = z.object({
  url: z.string().url(),
  expiresAt: z.string().datetime(),
});
export type StatementDownload = z.infer<typeof statementDownloadSchema>;

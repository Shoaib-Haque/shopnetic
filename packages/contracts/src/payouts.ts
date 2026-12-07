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

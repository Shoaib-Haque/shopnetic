import { z } from 'zod';

/**
 * Buyer wallet (plan/47 RT4: RT-D4, RT-P4, RT-P5, RT-T6, RT-T20, RT-T22). Money only, in minor
 * units. The wallet never expires and holds no bank details.
 */

/** Smallest cash-out a buyer may ask for ($1.00). */
export const WALLET_MIN_CASHOUT_MINOR = 100;
/** Payment reference an admin types when marking a cash-out paid. */
export const WALLET_CASHOUT_REFERENCE_MAX = 100;
export const WALLET_CASHOUT_CANCEL_REASON_MAX = 500;

export const walletEntryKindSchema = z.enum([
  'credit_refund',
  'spend',
  'spend_reversal',
  'cashout',
]);
export type WalletEntryKind = z.infer<typeof walletEntryKindSchema>;

export const walletCashoutStatusSchema = z.enum(['requested', 'paid', 'cancelled']);
export type WalletCashoutStatus = z.infer<typeof walletCashoutStatusSchema>;

/** One wallet line; `amountMinor` is signed (credits positive). Links say where it came from. */
export const walletEntryViewSchema = z.object({
  id: z.string().uuid(),
  kind: walletEntryKindSchema,
  amountMinor: z.number().int(),
  createdAt: z.string().datetime(),
  orderNumber: z.string().nullable(),
  returnNumber: z.string().nullable(),
  cashoutId: z.string().uuid().nullable(),
});
export type WalletEntryView = z.infer<typeof walletEntryViewSchema>;

export const walletCashoutViewSchema = z.object({
  id: z.string().uuid(),
  amountMinor: z.number().int().positive(),
  status: walletCashoutStatusSchema,
  paidAt: z.string().datetime().nullable(),
  cancelReason: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type WalletCashoutView = z.infer<typeof walletCashoutViewSchema>;

/** Storefront wallet page header: balance and the latest cash-out request (open or last). */
export const buyerWalletViewSchema = z.object({
  balanceMinor: z.number().int().nonnegative(),
  minCashoutMinor: z.number().int().positive(),
  cashout: walletCashoutViewSchema.nullable(),
});
export type BuyerWalletView = z.infer<typeof buyerWalletViewSchema>;

export const walletEntriesQuerySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type WalletEntriesQuery = z.infer<typeof walletEntriesQuerySchema>;

export const walletEntriesResponseSchema = z.object({
  data: z.array(walletEntryViewSchema),
  meta: z.object({ nextCursor: z.string().uuid().nullable() }),
});
export type WalletEntriesResponse = z.infer<typeof walletEntriesResponseSchema>;

/** Cash out the whole balance (no amount) or a part of it, at least $1.00. */
export const requestWalletCashoutSchema = z
  .object({
    amountMinor: z.number().int().min(WALLET_MIN_CASHOUT_MINOR).optional(),
  })
  .strict();
export type RequestWalletCashoutInput = z.infer<typeof requestWalletCashoutSchema>;

/** Checkout order summary row "Use wallet balance ($X)". */
export const checkoutWalletViewSchema = z.object({
  balanceMinor: z.number().int().nonnegative(),
  use: z.boolean(),
  /** What the wallet pays of this order now (after points, up to the total). */
  appliedMinor: z.number().int().nonnegative(),
});
export type CheckoutWalletView = z.infer<typeof checkoutWalletViewSchema>;

// ── Admin ─────────────────────────────────────────────────────────────────────

export const adminCashoutListQuerySchema = z.object({
  status: walletCashoutStatusSchema.optional(),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminCashoutListQuery = z.infer<typeof adminCashoutListQuerySchema>;

export const adminCashoutViewSchema = walletCashoutViewSchema.extend({
  buyerAccountId: z.string().uuid(),
  buyerEmail: z.string().nullable(),
  /** The buyer's wallet balance now. */
  balanceMinor: z.number().int(),
  reference: z.string().nullable(),
  adminAccountId: z.string().uuid().nullable(),
  /** Staff member who paid or cancelled it; null while it waits. */
  adminEmail: z.string().nullable(),
});
export type AdminCashoutView = z.infer<typeof adminCashoutViewSchema>;

export const adminCashoutListResponseSchema = z.object({
  data: z.array(adminCashoutViewSchema),
  meta: z.object({ nextCursor: z.string().uuid().nullable() }).passthrough(),
});
export type AdminCashoutListResponse = z.infer<typeof adminCashoutListResponseSchema>;

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.field.invalid')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00.000Z`)), 'errors.field.invalid');

export const markWalletCashoutPaidSchema = z
  .object({
    reference: z.string().trim().min(1).max(WALLET_CASHOUT_REFERENCE_MAX),
    /** Day the money was sent (YYYY-MM-DD), not in the future. */
    paidOn: isoDay,
    expectedUpdatedAt: z.string().datetime(),
  })
  .strict();
export type MarkWalletCashoutPaidInput = z.infer<typeof markWalletCashoutPaidSchema>;

export const cancelWalletCashoutSchema = z
  .object({
    reason: z.string().trim().min(1).max(WALLET_CASHOUT_CANCEL_REASON_MAX),
    expectedUpdatedAt: z.string().datetime(),
  })
  .strict();
export type CancelWalletCashoutInput = z.infer<typeof cancelWalletCashoutSchema>;

/** Admin buyer page: wallet balance, open cash-out and the latest entries. */
export const adminBuyerWalletViewSchema = z.object({
  balanceMinor: z.number().int(),
  openCashout: walletCashoutViewSchema.nullable(),
  entries: z.array(walletEntryViewSchema),
});
export type AdminBuyerWalletView = z.infer<typeof adminBuyerWalletViewSchema>;

// ── Events (orders outbox, plan/47 RT4) ──────────────────────────────────────

/** Payload of `wallet.cashout_requested`, `wallet.cashout_paid` and `wallet.cashout_cancelled`. */
export const walletCashoutEventPayloadSchema = z.object({
  cashoutId: z.string().uuid(),
  buyerAccountId: z.string().uuid(),
  amountMinor: z.number().int().positive(),
  currency: z.string().length(3).default('USD'),
  /** Paid: the payment reference and the day (YYYY-MM-DD). */
  reference: z.string().optional(),
  paidOn: z.string().optional(),
  /** Cancelled: the reason shown to the buyer. */
  reason: z.string().optional(),
});
export type WalletCashoutEventPayload = z.infer<typeof walletCashoutEventPayloadSchema>;

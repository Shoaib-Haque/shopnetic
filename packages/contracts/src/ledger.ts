import { z } from 'zod';
import { formatMoney } from './currency.js';

export const ESCROW_RELEASE_DAYS = 7;

export const LEDGER_JOURNAL_TYPES = [
  'sale',
  'cod_sale',
  'commission',
  'release',
  'refund',
  'commission_reversal',
  'cash_handin',
  'reversal',
  'points_earn',
  'points_earn_reversal',
  'points_adjust',
  'points_checkin',
  'points_expire',
  'card_fee',
  'chargeback_opened',
  'chargeback_won',
  'chargeback_lost',
  // Seller payouts (plan/45 PO-T2).
  'reserve_hold',
  'reserve_release',
  'owed_offset',
  'payout_transfer',
  'payout_transfer_reversal',
  'payout_outside',
  'stripe_topup',
  'wallet_spend',
  'wallet_spend_reversal',
  'wallet_cashout',
  'carrier_label',
  'carrier_label_void',
  'carrier_adjustment',
  'carrier_bill_paid',
  'carrier_loss',
] as const;

export const ledgerJournalTypeSchema = z.enum(LEDGER_JOURNAL_TYPES);
export type LedgerJournalTypeDto = z.infer<typeof ledgerJournalTypeSchema>;

export const sellerBalanceBucketSchema = z.enum(['all', 'escrow', 'available']);
export type SellerBalanceBucket = z.infer<typeof sellerBalanceBucketSchema>;

export const sellerBalanceSummarySchema = z.object({
  currency: z.string().length(3),
  pendingMinor: z.number().int(),
  availableMinor: z.number().int(),
  totalMinor: z.number().int(),
});
export type SellerBalanceSummary = z.infer<typeof sellerBalanceSummarySchema>;

export const sellerBalanceEntriesQuerySchema = z.object({
  bucket: sellerBalanceBucketSchema.default('all'),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().uuid().optional(),
});
export type SellerBalanceEntriesQuery = z.infer<typeof sellerBalanceEntriesQuerySchema>;

export const sellerBalanceEntrySchema = z.object({
  id: z.string().uuid(),
  journalId: z.string().uuid(),
  journalType: ledgerJournalTypeSchema,
  bucket: z.enum(['escrow', 'available']),
  refType: z.string(),
  refId: z.string(),
  orderNumber: z.string().nullable(),
  debitMinor: z.number().int().nonnegative(),
  creditMinor: z.number().int().nonnegative(),
  netMinor: z.number().int(),
  currency: z.string().length(3),
  description: z.string().nullable(),
  /** plan/47 RT3: set on return refund journals (refund and commission given back). */
  returnInfo: z
    .object({
      returnNumber: z.string(),
      /** Return pickup charged to the seller (seller-fault), 0 otherwise. */
      sellerPickupFeeMinor: z.number().int().nonnegative(),
      /** Commission kept as the refund admin fee (RT-D13). */
      adminFeeMinor: z.number().int().nonnegative(),
    })
    .nullable(),
  createdAt: z.string().datetime(),
});
export type SellerBalanceEntry = z.infer<typeof sellerBalanceEntrySchema>;

export const sellerBalanceEntriesResponseSchema = z.object({
  data: z.array(sellerBalanceEntrySchema),
  meta: z.object({
    nextCursor: z.string().uuid().nullable(),
  }),
});
export type SellerBalanceEntriesResponse = z.infer<typeof sellerBalanceEntriesResponseSchema>;

export const adminLedgerQuerySchema = z.object({
  type: ledgerJournalTypeSchema.optional(),
  accountCode: z.string().trim().min(1).max(120).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
  cursor: z.string().uuid().optional(),
});
export type AdminLedgerQuery = z.infer<typeof adminLedgerQuerySchema>;

export const adminLedgerAccountSummarySchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  label: z.string(),
  type: z.enum(['asset', 'liability', 'revenue', 'difference', 'expense']),
  ownerType: z.enum(['platform', 'seller', 'staff', 'buyer']),
  ownerId: z.string().nullable(),
  debitMinor: z.number().int().nonnegative(),
  creditMinor: z.number().int().nonnegative(),
  balanceMinor: z.number().int(),
});
export type AdminLedgerAccountSummary = z.infer<typeof adminLedgerAccountSummarySchema>;

export const adminLedgerEntryLineSchema = z.object({
  id: z.string().uuid(),
  accountCode: z.string(),
  accountLabel: z.string(),
  accountType: z.enum(['asset', 'liability', 'revenue', 'difference', 'expense']),
  debitMinor: z.number().int().nonnegative(),
  creditMinor: z.number().int().nonnegative(),
});
export type AdminLedgerEntryLine = z.infer<typeof adminLedgerEntryLineSchema>;

export const adminLedgerJournalSchema = z.object({
  id: z.string().uuid(),
  type: ledgerJournalTypeSchema,
  refType: z.string(),
  refId: z.string(),
  refLabel: z.string(),
  currency: z.string().length(3),
  description: z.string().nullable(),
  createdAt: z.string().datetime(),
  entries: z.array(adminLedgerEntryLineSchema),
});
export type AdminLedgerJournal = z.infer<typeof adminLedgerJournalSchema>;

export const adminLedgerResponseSchema = z.object({
  data: z.object({
    accounts: z.array(adminLedgerAccountSummarySchema),
    journals: z.array(adminLedgerJournalSchema),
  }),
  meta: z.object({
    nextCursor: z.string().uuid().nullable(),
  }),
});
export type AdminLedgerResponse = z.infer<typeof adminLedgerResponseSchema>;

export function formatLedgerSigned(netMinor: number, currency: string, locale = 'en'): string {
  const abs = formatMoney(Math.abs(netMinor), currency, locale);
  if (netMinor > 0) return `+${abs}`;
  if (netMinor < 0) return `-${abs}`;
  return abs;
}

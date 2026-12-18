import type { Locale } from '../config.js';

/**
 * Wording of the monthly seller statement (plan/45 PO-T32), one source for the PDF and CSV
 * (built by the workers) and the seller app (merged into its messages as `statements`, with
 * `types` also used as `balance.types`). `{name}` placeholders, no plurals.
 */
export const statementMessagesEn = {
  title: 'Seller statement',
  period: '{month} (UTC)',
  shop: 'Shop',
  legalName: 'Legal name',
  sellerId: 'Seller ID',
  created: 'Created {date} UTC',
  notes: 'All amounts are in US dollars (USD). All dates and times are in UTC.',
  check: 'For each balance: opening + change = closing.',
  page: 'Page {page} of {pages}',
  balances: {
    title: 'Balances',
    balance: 'Balance',
    opening: 'Opening',
    change: 'Change',
    closing: 'Closing',
  },
  buckets: {
    escrow: 'Pending (escrow)',
    available: 'Available',
    reserve: 'Reserve',
    owed: 'You owe',
  },
  entries: {
    title: 'Entries',
    empty: 'No entries this month.',
    date: 'Date (UTC)',
    balance: 'Balance',
    type: 'Type',
    order: 'Order',
    parcel: 'Parcel',
    reference: 'Reference',
    amount: 'Amount',
  },
  payouts: {
    title: 'Payouts this month',
    empty: 'No payouts this month.',
    date: 'Date (UTC)',
    amount: 'Amount',
    method: 'Method',
    status: 'Status',
    reference: 'Reference',
  },
  payoutMethods: {
    stripe_transfer: 'Stripe transfer',
    outside_stripe: 'Paid outside Stripe',
  },
  payoutStatuses: {
    pending: 'Not sent yet',
    sent: 'Sent',
    failed: 'Not sent yet',
    reversed: 'Reversed',
  },
  types: {
    sale: 'Order sale',
    cod_sale: 'COD order sale',
    commission: 'Platform commission',
    release: 'Escrow release',
    refund: 'Order refund',
    commission_reversal: 'Commission reversal',
    cash_handin: 'Cash hand-in',
    reversal: 'Reversal',
    points_earn: 'Points earned',
    points_earn_reversal: 'Points taken back',
    points_adjust: 'Points adjusted',
    points_checkin: 'Points check-in',
    points_expire: 'Points expired',
    card_fee: 'Card processing fee',
    chargeback_opened: 'Chargeback opened',
    chargeback_won: 'Chargeback won',
    chargeback_lost: 'Chargeback lost',
    reserve_hold: 'Reserve held',
    reserve_release: 'Reserve released',
    owed_offset: 'Owed money settled',
    payout_transfer: 'Payout sent',
    payout_transfer_reversal: 'Payout reversed',
    payout_outside: 'Paid outside Stripe',
    stripe_topup: 'Stripe top-up',
    wallet_spend: 'Wallet payment',
    wallet_spend_reversal: 'Wallet payment returned',
    wallet_cashout: 'Wallet cash-out',
    carrier_label: 'Carrier label',
    carrier_label_void: 'Carrier label voided',
    carrier_adjustment: 'Carrier cost correction',
    carrier_bill_paid: 'Carrier bill paid',
    carrier_loss: 'Carrier loss',
  },
} as const;

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };
export type StatementMessages = Widen<typeof statementMessagesEn>;

export const statementMessages: Record<Locale, StatementMessages> = {
  en: statementMessagesEn,
};

/** Fills `{name}` placeholders; an unknown name is left as is. */
export function fillMessage(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}

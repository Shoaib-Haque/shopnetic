import type { LedgerAccountType, LedgerOwnerType } from '@shopnetic/db';

/** A ledger account by its name in plan/42 section 4. */
export interface AccountRef {
  code: string;
  type: LedgerAccountType;
  ownerType: LedgerOwnerType;
  ownerId: string | null;
}

function platform(code: string, type: LedgerAccountType): AccountRef {
  return { code, type, ownerType: 'platform', ownerId: null };
}

function seller(prefix: string, sellerId: string): AccountRef {
  return {
    code: `${prefix}:${sellerId}`,
    type: 'liability',
    ownerType: 'seller',
    ownerId: sellerId,
  };
}

/** The platform accounts are created by the migration, the others when first used. */
export const ledgerAccounts = {
  gatewayClearing: platform('gateway_clearing', 'asset'),
  cashOffice: platform('cash_office', 'asset'),
  cashDifference: platform('cash_difference', 'difference'),
  commissionRevenue: platform('commission_revenue', 'revenue'),
  shippingRevenue: platform('shipping_revenue', 'revenue'),
  taxPayable: platform('tax_payable', 'liability'),
  promotionExpense: platform('promotion_expense', 'expense'),
  cardFeeExpense: platform('card_fee_expense', 'expense'),
  /** Points owed to buyers (plan/34 LP6). */
  pointsLiability: platform('points_liability', 'liability'),
  /** Money Stripe holds while a card dispute is open (plan/44 SP-T24). */
  chargebackHold: platform('chargeback_hold', 'asset'),
  /** Card dispute fee paid by the platform (plan/44 SP-D10, SP-T24). */
  disputeFeeExpense: platform('dispute_fee_expense', 'expense'),
  escrow: (sellerId: string): AccountRef => seller('escrow', sellerId),
  sellerAvailable: (sellerId: string): AccountRef => seller('seller_available', sellerId),
  /** Rolling reserve held back from releases (plan/45 PO-T2, PO-T3). */
  sellerReserve: (sellerId: string): AccountRef => seller('seller_reserve', sellerId),
  /** Owed by the seller when a lost chargeback hits an already-released parcel (plan/44 SP-T24). */
  sellerReceivable: (sellerId: string): AccountRef => ({
    code: `seller_receivable:${sellerId}`,
    type: 'asset',
    ownerType: 'seller',
    ownerId: sellerId,
  }),
  cashWithStaff: (accountId: string): AccountRef => ({
    code: `cash_with_staff:${accountId}`,
    type: 'asset',
    ownerType: 'staff',
    ownerId: accountId,
  }),
};

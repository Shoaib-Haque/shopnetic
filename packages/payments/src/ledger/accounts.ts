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
  escrow: (sellerId: string): AccountRef => seller('escrow', sellerId),
  sellerAvailable: (sellerId: string): AccountRef => seller('seller_available', sellerId),
  cashWithStaff: (accountId: string): AccountRef => ({
    code: `cash_with_staff:${accountId}`,
    type: 'asset',
    ownerType: 'staff',
    ownerId: accountId,
  }),
};

import { ledgerAccounts } from '../ledger/accounts.js';
import { accountBalance, type LedgerTx } from '../ledger/ledger.js';

/** A seller's payout-relevant balances in minor units (plan/45 PO-T9). */
export interface SellerPayoutBalanceSet {
  escrowMinor: bigint;
  availableMinor: bigint;
  reserveMinor: bigint;
  /** What the seller owes the platform (`seller_receivable`, an asset of the platform). */
  owedMinor: bigint;
  /** available − owed; may be ≤ 0. */
  payableMinor: bigint;
}

export async function sellerPayoutBalances(
  tx: LedgerTx,
  sellerId: string,
  options?: { before?: Date },
): Promise<SellerPayoutBalanceSet> {
  const [escrow, available, reserve, receivable] = await Promise.all([
    accountBalance(tx, ledgerAccounts.escrow(sellerId).code, options),
    accountBalance(tx, ledgerAccounts.sellerAvailable(sellerId).code, options),
    accountBalance(tx, ledgerAccounts.sellerReserve(sellerId).code, options),
    accountBalance(tx, ledgerAccounts.sellerReceivable(sellerId).code, options),
  ]);
  const availableMinor = available.creditMinor - available.debitMinor;
  const owedMinor = receivable.debitMinor - receivable.creditMinor;
  return {
    escrowMinor: escrow.creditMinor - escrow.debitMinor,
    availableMinor,
    reserveMinor: reserve.creditMinor - reserve.debitMinor,
    owedMinor,
    payableMinor: availableMinor - owedMinor,
  };
}

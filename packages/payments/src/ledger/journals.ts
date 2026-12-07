import type { LedgerJournalType } from '@shopnetic/db';
import { ledgerAccounts, type AccountRef } from './accounts.js';
import {
  assertParcelAmounts,
  discountsOf,
  refundAmounts,
  type ParcelAmounts,
  type RefundKind,
} from './amounts.js';
import { LedgerError } from './errors.js';

export interface JournalLine {
  account: AccountRef;
  debitMinor: bigint;
  creditMinor: bigint;
}

export interface JournalDraft {
  type: LedgerJournalType;
  refType: string;
  refId: string;
  lines: JournalLine[];
  description?: string;
}

/** One parcel of one seller. `commissionMinor` is the amount saved at placement (OL-D15). */
export interface ParcelRef {
  subOrderId: string;
  sellerId: string;
}

const SUB_ORDER = 'sub_order';

function debit(account: AccountRef, minor: bigint): JournalLine {
  return { account, debitMinor: minor, creditMinor: 0n };
}

function credit(account: AccountRef, minor: bigint): JournalLine {
  return { account, debitMinor: 0n, creditMinor: minor };
}

/** The saved commission; an order without one (placed before OL-1a) must not be guessed. */
function savedCommission(amounts: ParcelAmounts, commissionMinor: bigint | null): bigint {
  if (commissionMinor === null) {
    throw new LedgerError('INVALID_AMOUNT', 'Sub-order has no saved commission');
  }
  const { sellerDiscountMinor } = discountsOf(amounts);
  const base = amounts.itemsMinor - sellerDiscountMinor;
  if (commissionMinor < 0n || commissionMinor > base) {
    throw new LedgerError(
      'INVALID_AMOUNT',
      'Commission must be between 0 and items minus seller discount',
    );
  }
  return commissionMinor;
}

/** Card captured at pickup. */
export function saleJournal(parcel: ParcelRef, amounts: ParcelAmounts): JournalDraft {
  return sale('sale', ledgerAccounts.gatewayClearing, parcel, amounts);
}

/** Cash taken at the door; it is with that staff member until handed in. */
export function codSaleJournal(
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  staffAccountId: string,
): JournalDraft {
  return sale('cod_sale', ledgerAccounts.cashWithStaff(staffAccountId), parcel, amounts);
}

function sale(
  type: 'sale' | 'cod_sale',
  paidInto: AccountRef,
  parcel: ParcelRef,
  amounts: ParcelAmounts,
): JournalDraft {
  assertParcelAmounts(amounts);
  const {
    platformDiscountMinor,
    sellerDiscountMinor,
    platformShippingDiscountMinor,
    sellerShippingDiscountMinor,
  } = discountsOf(amounts);
  // Points were already booked as an expense when they were earned (LP6).
  const points = amounts.pointsDiscountMinor ?? 0n;
  const totalPlatformExpense = platformDiscountMinor - points + platformShippingDiscountMinor;
  const escrowCredit = amounts.itemsMinor - sellerDiscountMinor - sellerShippingDiscountMinor;
  return {
    type,
    refType: SUB_ORDER,
    refId: parcel.subOrderId,
    lines: [
      debit(paidInto, amounts.totalMinor),
      ...(totalPlatformExpense > 0n
        ? [debit(ledgerAccounts.promotionExpense, totalPlatformExpense)]
        : []),
      ...(points > 0n ? [debit(ledgerAccounts.pointsLiability, points)] : []),
      escrowCredit >= 0n
        ? credit(ledgerAccounts.escrow(parcel.sellerId), escrowCredit)
        : debit(ledgerAccounts.escrow(parcel.sellerId), -escrowCredit),
      credit(ledgerAccounts.shippingRevenue, amounts.shippingMinor),
      credit(ledgerAccounts.taxPayable, amounts.taxMinor),
    ],
  };
}

/** Posted together with the sale. `null` when the commission is 0: there is nothing to move. */
export function commissionJournal(
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  commissionMinor: bigint | null,
): JournalDraft | null {
  const minor = savedCommission(amounts, commissionMinor);
  if (minor === 0n) return null;
  return {
    type: 'commission',
    refType: SUB_ORDER,
    refId: parcel.subOrderId,
    lines: [
      debit(ledgerAccounts.escrow(parcel.sellerId), minor),
      credit(ledgerAccounts.commissionRevenue, minor),
    ],
  };
}

/** Seven days after delivery. `null` when the commission took everything. */
export function releaseJournal(
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  commissionMinor: bigint | null,
): JournalDraft | null {
  const { sellerDiscountMinor, sellerShippingDiscountMinor } = discountsOf(amounts);
  const minor =
    amounts.itemsMinor -
    sellerDiscountMinor -
    sellerShippingDiscountMinor -
    savedCommission(amounts, commissionMinor);
  if (minor === 0n) return null;
  return {
    type: 'release',
    refType: SUB_ORDER,
    refId: parcel.subOrderId,
    lines:
      minor > 0n
        ? [
            debit(ledgerAccounts.escrow(parcel.sellerId), minor),
            credit(ledgerAccounts.sellerAvailable(parcel.sellerId), minor),
          ]
        : [
            debit(ledgerAccounts.sellerAvailable(parcel.sellerId), -minor),
            credit(ledgerAccounts.escrow(parcel.sellerId), -minor),
          ],
  };
}

/** Card refund of a parcel that was not delivered. At most one per parcel in this phase. */
export function refundJournal(
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  kind: RefundKind,
): JournalDraft {
  const back = refundAmounts(amounts, kind);
  const {
    platformDiscountMinor,
    sellerDiscountMinor,
    platformShippingDiscountMinor,
    sellerShippingDiscountMinor,
  } = discountsOf(amounts);
  const escrowDebit = amounts.itemsMinor - sellerDiscountMinor - sellerShippingDiscountMinor;
  const escrowLine =
    escrowDebit >= 0n
      ? debit(ledgerAccounts.escrow(parcel.sellerId), escrowDebit)
      : credit(ledgerAccounts.escrow(parcel.sellerId), -escrowDebit);

  // The points of the parcel go back to the buyer (CP-D49), so they are owed again.
  const points = amounts.pointsDiscountMinor ?? 0n;
  const pointsLine = points > 0n ? [credit(ledgerAccounts.pointsLiability, points)] : [];
  if (kind === 'full') {
    const platformPromoCredit = platformDiscountMinor - points + platformShippingDiscountMinor;
    return {
      type: 'refund',
      refType: SUB_ORDER,
      refId: parcel.subOrderId,
      description: kind,
      lines: [
        escrowLine,
        debit(ledgerAccounts.shippingRevenue, amounts.shippingMinor),
        debit(ledgerAccounts.taxPayable, amounts.taxMinor),
        credit(ledgerAccounts.gatewayClearing, back.totalMinor),
        ...(platformPromoCredit > 0n
          ? [credit(ledgerAccounts.promotionExpense, platformPromoCredit)]
          : []),
        ...pointsLine,
      ],
    };
  }

  // buyer_refused: platform keeps shipping; platform shipping discount stays as expense;
  // seller shipping discount stays with the seller (Dr seller_available).
  return {
    type: 'refund',
    refType: SUB_ORDER,
    refId: parcel.subOrderId,
    description: kind,
    lines: [
      escrowLine,
      debit(ledgerAccounts.taxPayable, back.taxMinor),
      ...(sellerShippingDiscountMinor > 0n
        ? [debit(ledgerAccounts.sellerAvailable(parcel.sellerId), sellerShippingDiscountMinor)]
        : []),
      credit(ledgerAccounts.gatewayClearing, back.totalMinor),
      ...(platformDiscountMinor - points > 0n
        ? [credit(ledgerAccounts.promotionExpense, platformDiscountMinor - points)]
        : []),
      ...pointsLine,
    ],
  };
}

/** Posted together with a refund: the seller pays no commission on it. */
export function commissionReversalJournal(
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  commissionMinor: bigint | null,
): JournalDraft | null {
  const minor = savedCommission(amounts, commissionMinor);
  if (minor === 0n) return null;
  return {
    type: 'commission_reversal',
    refType: SUB_ORDER,
    refId: parcel.subOrderId,
    lines: [
      debit(ledgerAccounts.commissionRevenue, minor),
      credit(ledgerAccounts.escrow(parcel.sellerId), minor),
    ],
  };
}

/** Stripe card processing fee on a capture (plan/44 SP-D7, SP-T19). */
export function cardFeeJournal(captureId: string, feeMinor: bigint): JournalDraft {
  if (feeMinor <= 0n) throw new LedgerError('INVALID_AMOUNT', 'Card fee must be positive');
  return {
    type: 'card_fee',
    refType: 'capture',
    refId: captureId,
    lines: [
      debit(ledgerAccounts.cardFeeExpense, feeMinor),
      credit(ledgerAccounts.gatewayClearing, feeMinor),
    ],
  };
}

/** Chargeback opened: Stripe withdraws dispute amount + dispute fee (plan/44 SP-T24). */
export function chargebackOpenedJournal(
  chargebackId: string,
  amountMinor: bigint,
  feeMinor: bigint,
): JournalDraft {
  if (amountMinor <= 0n)
    throw new LedgerError('INVALID_AMOUNT', 'Chargeback amount must be positive');
  if (feeMinor < 0n) throw new LedgerError('INVALID_AMOUNT', 'Dispute fee cannot be negative');
  return {
    type: 'chargeback_opened',
    refType: 'chargeback',
    refId: chargebackId,
    lines: [
      debit(ledgerAccounts.chargebackHold, amountMinor),
      ...(feeMinor > 0n ? [debit(ledgerAccounts.disputeFeeExpense, feeMinor)] : []),
      credit(ledgerAccounts.gatewayClearing, amountMinor + feeMinor),
    ],
  };
}

/** Chargeback won: Stripe returns the disputed amount (and fee if returned) (plan/44 SP-T24). */
export function chargebackWonJournal(
  chargebackId: string,
  returnedAmountMinor: bigint,
  returnedFeeMinor: bigint = 0n,
): JournalDraft {
  if (returnedAmountMinor <= 0n) {
    throw new LedgerError('INVALID_AMOUNT', 'Returned chargeback amount must be positive');
  }
  if (returnedFeeMinor < 0n) {
    throw new LedgerError('INVALID_AMOUNT', 'Returned dispute fee cannot be negative');
  }
  return {
    type: 'chargeback_won',
    refType: 'chargeback',
    refId: chargebackId,
    lines: [
      debit(ledgerAccounts.gatewayClearing, returnedAmountMinor + returnedFeeMinor),
      credit(ledgerAccounts.chargebackHold, returnedAmountMinor),
      ...(returnedFeeMinor > 0n
        ? [credit(ledgerAccounts.disputeFeeExpense, returnedFeeMinor)]
        : []),
    ],
  };
}

function buildChargebackLostJournal(
  chargebackId: string,
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  commissionMinor: bigint | null,
  sellerAccount: AccountRef,
): JournalDraft {
  const {
    platformDiscountMinor,
    sellerDiscountMinor,
    platformShippingDiscountMinor,
    sellerShippingDiscountMinor,
  } = discountsOf(amounts);
  const commission = savedCommission(amounts, commissionMinor);
  const sellerNet =
    amounts.itemsMinor - sellerDiscountMinor - sellerShippingDiscountMinor - commission;
  const points = amounts.pointsDiscountMinor ?? 0n;
  const platformPromoCredit = platformDiscountMinor - points + platformShippingDiscountMinor;
  return {
    type: 'chargeback_lost',
    refType: 'chargeback',
    refId: chargebackId,
    lines: [
      sellerNet >= 0n ? debit(sellerAccount, sellerNet) : credit(sellerAccount, -sellerNet),
      ...(commission > 0n ? [debit(ledgerAccounts.commissionRevenue, commission)] : []),
      debit(ledgerAccounts.shippingRevenue, amounts.shippingMinor),
      debit(ledgerAccounts.taxPayable, amounts.taxMinor),
      credit(ledgerAccounts.chargebackHold, amounts.totalMinor),
      ...(platformPromoCredit > 0n
        ? [credit(ledgerAccounts.promotionExpense, platformPromoCredit)]
        : []),
      ...(points > 0n ? [credit(ledgerAccounts.pointsLiability, points)] : []),
    ],
  };
}

/** Chargeback lost while parcel money is still in escrow (plan/44 SP-D9, SP-T24). */
export function chargebackLostEscrowJournal(
  chargebackId: string,
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  commissionMinor: bigint | null,
): JournalDraft {
  return buildChargebackLostJournal(
    chargebackId,
    parcel,
    amounts,
    commissionMinor,
    ledgerAccounts.escrow(parcel.sellerId),
  );
}

/** Chargeback lost after parcel money was already released to seller_available (plan/44 SP-D9, SP-T24). */
export function chargebackLostReleasedJournal(
  chargebackId: string,
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  commissionMinor: bigint | null,
): JournalDraft {
  return buildChargebackLostJournal(
    chargebackId,
    parcel,
    amounts,
    commissionMinor,
    ledgerAccounts.sellerReceivable(parcel.sellerId),
  );
}

/** Cash counted at the office. Missing or extra money goes to the difference account. */
export function cashHandinJournal(
  handinId: string,
  staffAccountId: string,
  expectedMinor: bigint,
  receivedMinor: bigint,
): JournalDraft {
  const missing = expectedMinor - receivedMinor;
  return {
    type: 'cash_handin',
    refType: 'cash_handin',
    refId: handinId,
    lines: [
      debit(ledgerAccounts.cashOffice, receivedMinor),
      missing >= 0n
        ? debit(ledgerAccounts.cashDifference, missing)
        : credit(ledgerAccounts.cashDifference, -missing),
      credit(ledgerAccounts.cashWithStaff(staffAccountId), expectedMinor),
    ],
  };
}

export type PointsJournalType =
  | 'points_earn'
  | 'points_earn_reversal'
  | 'points_adjust'
  | 'points_checkin'
  | 'points_expire';

/**
 * Points given or taken back (plan/34 LP6). 1 point = 1 minor unit. Giving: Dr promotion_expense,
 * Cr points_liability; a negative amount swaps the sides. One per points entry.
 */
export function pointsJournal(
  type: PointsJournalType,
  entryId: string,
  points: bigint,
): JournalDraft {
  if (points === 0n) throw new LedgerError('INVALID_AMOUNT', 'A points journal needs points');
  const minor = points > 0n ? points : -points;
  return {
    type,
    refType: 'points_entry',
    refId: entryId,
    lines:
      points > 0n
        ? [
            debit(ledgerAccounts.promotionExpense, minor),
            credit(ledgerAccounts.pointsLiability, minor),
          ]
        : [
            debit(ledgerAccounts.pointsLiability, minor),
            credit(ledgerAccounts.promotionExpense, minor),
          ],
  };
}

// ─── Seller payouts (plan/45 PO-T2 – PO-T8) ─────────────────────────────────

function positive(minor: bigint, what: string): bigint {
  if (minor <= 0n) throw new LedgerError('INVALID_AMOUNT', `${what} must be positive`);
  return minor;
}

/** Reserve slice taken from a release: Dr seller_available / Cr seller_reserve (PO-T3). */
export function reserveHoldJournal(holdId: string, sellerId: string, minor: bigint): JournalDraft {
  const amount = positive(minor, 'Reserve');
  return {
    type: 'reserve_hold',
    refType: 'reserve_hold',
    refId: holdId,
    lines: [
      debit(ledgerAccounts.sellerAvailable(sellerId), amount),
      credit(ledgerAccounts.sellerReserve(sellerId), amount),
    ],
  };
}

/** Reserve slice back to available after its days (PO-T4). */
export function reserveReleaseJournal(
  holdId: string,
  sellerId: string,
  minor: bigint,
): JournalDraft {
  const amount = positive(minor, 'Reserve release');
  return {
    type: 'reserve_release',
    refType: 'reserve_hold',
    refId: holdId,
    lines: [
      debit(ledgerAccounts.sellerReserve(sellerId), amount),
      credit(ledgerAccounts.sellerAvailable(sellerId), amount),
    ],
  };
}

/** Owed money settled from available before a payout (PO-T5). */
export function owedOffsetJournal(payoutId: string, sellerId: string, minor: bigint): JournalDraft {
  const amount = positive(minor, 'Owed offset');
  return {
    type: 'owed_offset',
    refType: 'seller_payout',
    refId: payoutId,
    lines: [
      debit(ledgerAccounts.sellerAvailable(sellerId), amount),
      credit(ledgerAccounts.sellerReceivable(sellerId), amount),
    ],
  };
}

/** Stripe transfer to the seller's account: money leaves the platform's Stripe balance (PO-T6). */
export function payoutTransferJournal(
  payoutId: string,
  sellerId: string,
  minor: bigint,
): JournalDraft {
  const amount = positive(minor, 'Payout');
  return {
    type: 'payout_transfer',
    refType: 'seller_payout',
    refId: payoutId,
    lines: [
      debit(ledgerAccounts.sellerAvailable(sellerId), amount),
      credit(ledgerAccounts.gatewayClearing, amount),
    ],
  };
}

/** A transfer reversed at Stripe gives the money back to available; one per reversal row (PO-T6). */
export function payoutTransferReversalJournal(
  reversalId: string,
  sellerId: string,
  minor: bigint,
): JournalDraft {
  const amount = positive(minor, 'Transfer reversal');
  return {
    type: 'payout_transfer_reversal',
    refType: 'payout_reversal',
    refId: reversalId,
    lines: [
      debit(ledgerAccounts.gatewayClearing, amount),
      credit(ledgerAccounts.sellerAvailable(sellerId), amount),
    ],
  };
}

/** Admin paid the seller outside Stripe, e.g. by bank transfer (PO-T7). */
export function payoutOutsideJournal(
  payoutId: string,
  sellerId: string,
  minor: bigint,
): JournalDraft {
  const amount = positive(minor, 'Payout');
  return {
    type: 'payout_outside',
    refType: 'seller_payout',
    refId: payoutId,
    lines: [
      debit(ledgerAccounts.sellerAvailable(sellerId), amount),
      credit(ledgerAccounts.cashOffice, amount),
    ],
  };
}

/** Bank money moved into the platform's Stripe balance (PO-T8); one per top-up row. */
export function stripeTopupJournal(topupId: string, minor: bigint): JournalDraft {
  const amount = positive(minor, 'Top-up');
  return {
    type: 'stripe_topup',
    refType: 'stripe_topup',
    refId: topupId,
    lines: [
      debit(ledgerAccounts.gatewayClearing, amount),
      credit(ledgerAccounts.cashOffice, amount),
    ],
  };
}

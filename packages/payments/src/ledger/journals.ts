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
import type { ReturnRefundAmounts } from './return-amounts.js';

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

/** The part of a refund that goes to the buyer wallet instead of the card (plan/47 RT-P5). */
export interface WalletBack {
  buyerAccountId: string;
  minor: bigint;
}

/** Money back to the buyer: the card part to `gateway_clearing`, the wallet part to the wallet. */
function paidBack(totalMinor: bigint, wallet: WalletBack | null | undefined): JournalLine[] {
  const walletMinor = wallet?.minor ?? 0n;
  if (walletMinor < 0n || walletMinor > totalMinor) {
    throw new LedgerError('INVALID_AMOUNT', 'Wallet part must be between 0 and the refund');
  }
  return [
    credit(ledgerAccounts.gatewayClearing, totalMinor - walletMinor),
    ...(wallet && walletMinor > 0n
      ? [credit(ledgerAccounts.buyerWallet(wallet.buyerAccountId), walletMinor)]
      : []),
  ];
}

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

/**
 * Card captured at pickup. `walletMinor`: the part paid with the buyer wallet (plan/47 RT4), which
 * moves from `wallet_reserved` at this paid moment; the card pays the rest.
 */
export function saleJournal(
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  walletMinor: bigint = 0n,
): JournalDraft {
  return sale('sale', ledgerAccounts.gatewayClearing, parcel, amounts, walletMinor);
}

/** Cash taken at the door; it is with that staff member until handed in. */
export function codSaleJournal(
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  staffAccountId: string,
  walletMinor: bigint = 0n,
): JournalDraft {
  return sale(
    'cod_sale',
    ledgerAccounts.cashWithStaff(staffAccountId),
    parcel,
    amounts,
    walletMinor,
  );
}

function sale(
  type: 'sale' | 'cod_sale',
  paidInto: AccountRef,
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  walletMinor: bigint,
): JournalDraft {
  assertParcelAmounts(amounts);
  if (walletMinor < 0n || walletMinor > amounts.totalMinor) {
    throw new LedgerError('INVALID_AMOUNT', 'Wallet part must be between 0 and the total');
  }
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
      debit(paidInto, amounts.totalMinor - walletMinor),
      ...(walletMinor > 0n ? [debit(ledgerAccounts.walletReserved, walletMinor)] : []),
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

/** Release of a parcel, less what return refunds already took from escrow (plan/47 RT-T9). */
export function releaseJournalAfterReturns(
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  commissionMinor: bigint | null,
  takenByReturnsMinor: bigint,
): JournalDraft | null {
  const full = releaseJournal(parcel, amounts, commissionMinor);
  if (takenByReturnsMinor === 0n) return full;
  const { sellerDiscountMinor, sellerShippingDiscountMinor } = discountsOf(amounts);
  const minor =
    amounts.itemsMinor -
    sellerDiscountMinor -
    sellerShippingDiscountMinor -
    savedCommission(amounts, commissionMinor) -
    takenByReturnsMinor;
  if (minor === 0n) return null;
  const escrow = ledgerAccounts.escrow(parcel.sellerId);
  const available = ledgerAccounts.sellerAvailable(parcel.sellerId);
  return {
    type: 'release',
    refType: SUB_ORDER,
    refId: parcel.subOrderId,
    lines:
      minor > 0n
        ? [debit(escrow, minor), credit(available, minor)]
        : [debit(available, -minor), credit(escrow, -minor)],
  };
}

/** Card refund of a parcel that was not delivered. At most one per parcel in this phase. */
export function refundJournal(
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  kind: RefundKind,
  wallet: WalletBack | null = null,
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
        ...paidBack(back.totalMinor, wallet),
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
      ...paidBack(back.totalMinor, wallet),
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

/**
 * The bank takes back the card part only. What the buyer paid from the wallet stays a sale and the
 * seller keeps its share (RV-8, owner 2026-12-29): every other line is reversed for the card's share
 * of the total, rounded down, the seller's line takes the remainder.
 */
function buildChargebackLostJournal(
  chargebackId: string,
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  commissionMinor: bigint | null,
  sellerAccount: AccountRef,
  lostMinor: bigint = amounts.totalMinor,
): JournalDraft {
  if (lostMinor <= 0n || lostMinor > amounts.totalMinor) {
    throw new LedgerError('INVALID_AMOUNT', 'Lost amount must be within the parcel total');
  }
  const share = (minor: bigint): bigint => (minor * lostMinor) / amounts.totalMinor;
  const { platformDiscountMinor, platformShippingDiscountMinor } = discountsOf(amounts);
  const commission = share(savedCommission(amounts, commissionMinor));
  const shipping = share(amounts.shippingMinor);
  const tax = share(amounts.taxMinor);
  const allPoints = amounts.pointsDiscountMinor ?? 0n;
  const points = share(allPoints);
  const platformPromoCredit = share(
    platformDiscountMinor - allPoints + platformShippingDiscountMinor,
  );
  const sellerNet = lostMinor + platformPromoCredit + points - commission - shipping - tax;
  return {
    type: 'chargeback_lost',
    refType: 'chargeback',
    refId: chargebackId,
    lines: [
      sellerNet >= 0n ? debit(sellerAccount, sellerNet) : credit(sellerAccount, -sellerNet),
      ...(commission > 0n ? [debit(ledgerAccounts.commissionRevenue, commission)] : []),
      debit(ledgerAccounts.shippingRevenue, shipping),
      debit(ledgerAccounts.taxPayable, tax),
      credit(ledgerAccounts.chargebackHold, lostMinor),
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
  lostMinor: bigint = amounts.totalMinor,
): JournalDraft {
  return buildChargebackLostJournal(
    chargebackId,
    parcel,
    amounts,
    commissionMinor,
    ledgerAccounts.escrow(parcel.sellerId),
    lostMinor,
  );
}

/** Chargeback lost after parcel money was already released to seller_available (plan/44 SP-D9, SP-T24). */
export function chargebackLostReleasedJournal(
  chargebackId: string,
  parcel: ParcelRef,
  amounts: ParcelAmounts,
  commissionMinor: bigint | null,
  lostMinor: bigint = amounts.totalMinor,
): JournalDraft {
  return buildChargebackLostJournal(
    chargebackId,
    parcel,
    amounts,
    commissionMinor,
    ledgerAccounts.sellerReceivable(parcel.sellerId),
    lostMinor,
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

// ─── Return refunds (plan/47 RT-T9) ─────────────────────────────────────────

/**
 * What a return refund takes from the seller (before the commission given back): the returned
 * items as the seller sold them (line total − seller discount), minus the seller's own shipping
 * discount when shipping is refunded, plus the return pickup on seller-fault. Negative = the
 * seller gets money.
 */
export function returnSellerDebitMinor(a: ReturnRefundAmounts): bigint {
  return (
    a.itemsMinor + a.platformDiscountMinor - a.sellerShippingDiscountMinor + a.sellerPickupFeeMinor
  );
}

/** One seller-side line, signed: positive = debit. */
export interface SellerSidePart {
  account: AccountRef;
  debitMinor: bigint;
}

function signed(account: AccountRef, minor: bigint): JournalLine {
  return minor >= 0n ? debit(account, minor) : credit(account, -minor);
}

/**
 * The refund journal of one return refund. `sellerSide` must add up to
 * `returnSellerDebitMinor(a)`: escrow before release; after release seller available up to its
 * balance and the rest `seller_receivable`.
 */
export function returnRefundJournal(
  refundId: string,
  /** `return:<number>` or `box:<number>`, in the description. */
  source: string,
  a: ReturnRefundAmounts,
  sellerSide: readonly SellerSidePart[],
  wallet: WalletBack | null = null,
): JournalDraft {
  const sellerTotal = sellerSide.reduce((s, p) => s + p.debitMinor, 0n);
  if (sellerTotal !== returnSellerDebitMinor(a)) {
    throw new LedgerError('INVALID_AMOUNT', 'Seller side does not match the return refund');
  }
  const shippingRevenue = a.shippingGrossMinor - a.buyerPickupFeeMinor - a.sellerPickupFeeMinor;
  const promotion = a.platformDiscountMinor - a.pointsMinor + a.platformShippingDiscountMinor;
  return {
    type: 'refund',
    refType: 'refund',
    refId: refundId,
    description: source,
    lines: [
      ...sellerSide.map((p) => signed(p.account, p.debitMinor)),
      debit(ledgerAccounts.taxPayable, a.itemTaxMinor + a.shippingTaxMinor),
      signed(ledgerAccounts.shippingRevenue, shippingRevenue),
      ...paidBack(a.totalMinor, wallet),
      signed(ledgerAccounts.promotionExpense, -promotion),
      credit(ledgerAccounts.pointsLiability, a.pointsMinor),
    ],
  };
}

/**
 * Commission given back on a return refund: the returned lines' commission minus the admin fee
 * (RT-D13), which stays in `commission_revenue`. `null` when nothing goes back.
 */
export function returnCommissionReversalJournal(
  refundId: string,
  source: string,
  commissionBackMinor: bigint,
  sellerAccount: AccountRef,
): JournalDraft | null {
  if (commissionBackMinor < 0n)
    throw new LedgerError('INVALID_AMOUNT', 'Commission back is negative');
  if (commissionBackMinor === 0n) return null;
  return {
    type: 'commission_reversal',
    refType: 'refund',
    refId: refundId,
    description: source,
    lines: [
      debit(ledgerAccounts.commissionRevenue, commissionBackMinor),
      credit(sellerAccount, commissionBackMinor),
    ],
  };
}

/** Wallet money reserved by a placed parcel (plan/47 RT4): still the buyer's until the paid moment. */
export function walletSpendJournal(
  subOrderId: string,
  buyerAccountId: string,
  minor: bigint,
): JournalDraft {
  const amount = positive(minor, 'Wallet spend');
  return {
    type: 'wallet_spend',
    refType: SUB_ORDER,
    refId: subOrderId,
    lines: [
      debit(ledgerAccounts.buyerWallet(buyerAccountId), amount),
      credit(ledgerAccounts.walletReserved, amount),
    ],
  };
}

/** A parcel cancelled before its paid moment gives its reserved wallet money back. */
export function walletSpendReversalJournal(
  subOrderId: string,
  buyerAccountId: string,
  minor: bigint,
): JournalDraft {
  const amount = positive(minor, 'Wallet spend reversal');
  return {
    type: 'wallet_spend_reversal',
    refType: SUB_ORDER,
    refId: subOrderId,
    lines: [
      debit(ledgerAccounts.walletReserved, amount),
      credit(ledgerAccounts.buyerWallet(buyerAccountId), amount),
    ],
  };
}

/** A cash-out paid by hand outside Shopnetic (plan/47 RT-P4). */
export function walletCashoutJournal(
  cashoutId: string,
  buyerAccountId: string,
  minor: bigint,
): JournalDraft {
  const amount = positive(minor, 'Cash-out');
  return {
    type: 'wallet_cashout',
    refType: 'wallet_cashout',
    refId: cashoutId,
    lines: [
      debit(ledgerAccounts.buyerWallet(buyerAccountId), amount),
      credit(ledgerAccounts.walletCashoutClearing, amount),
    ],
  };
}

// ─── Carrier labels (plan/50 SH-T50, SH-T51) ────────────────────────────────
// Shopnetic buys the labels; sellers and buyers are never part of these journals.

/** Reference of the label journals: one purchase and one void per label. */
export const LABEL_REF = 'label';

/** A label was bought: Dr carrier cost / Cr owed to the carrier service. */
export function carrierLabelJournal(labelId: string, costMinor: bigint): JournalDraft {
  const amount = positive(costMinor, 'Label cost');
  return {
    type: 'carrier_label',
    refType: LABEL_REF,
    refId: labelId,
    lines: [
      debit(ledgerAccounts.carrierCostExpense, amount),
      credit(ledgerAccounts.carrierPayable, amount),
    ],
  };
}

/** The carrier gave the label money back (void succeeded): the purchase the other way round. */
export function carrierLabelVoidJournal(labelId: string, costMinor: bigint): JournalDraft {
  const amount = positive(costMinor, 'Label cost');
  return {
    type: 'carrier_label_void',
    refType: LABEL_REF,
    refId: labelId,
    lines: [
      debit(ledgerAccounts.carrierPayable, amount),
      credit(ledgerAccounts.carrierCostExpense, amount),
    ],
  };
}

/**
 * A weight correction entered by hand (SH-T51): positive = the carrier charges more, negative =
 * money back. `adjustmentId` is new for each one; the label and the reference are in the text.
 */
export function carrierAdjustmentJournal(
  adjustmentId: string,
  amountMinor: bigint,
  description: string,
): JournalDraft {
  if (amountMinor === 0n) throw new LedgerError('INVALID_AMOUNT', 'Correction must not be 0');
  const amount = amountMinor < 0n ? -amountMinor : amountMinor;
  const more = amountMinor > 0n;
  return {
    type: 'carrier_adjustment',
    refType: 'carrier_adjustment',
    refId: adjustmentId,
    description,
    lines: [
      more
        ? debit(ledgerAccounts.carrierCostExpense, amount)
        : debit(ledgerAccounts.carrierPayable, amount),
      more
        ? credit(ledgerAccounts.carrierPayable, amount)
        : credit(ledgerAccounts.carrierCostExpense, amount),
    ],
  };
}

/** A carrier bill paid outside Shopnetic (SH-T51): Dr owed to the carrier / Cr paid clearing. */
export function carrierBillPaidJournal(
  billId: string,
  amountMinor: bigint,
  description: string,
): JournalDraft {
  const amount = positive(amountMinor, 'Carrier bill');
  return {
    type: 'carrier_bill_paid',
    refType: 'carrier_bill',
    refId: billId,
    description,
    lines: [
      debit(ledgerAccounts.carrierPayable, amount),
      credit(ledgerAccounts.carrierPaidClearing, amount),
    ],
  };
}

/**
 * Carrier lost or ruined a box (plan/50 SH-D7, SH-T66): Shopnetic pays the seller what the box
 * refund took from the seller's balance directly to `seller_available`, so the seller ends as if
 * the box had been delivered and released.
 */
/**
 * plan/50 SH-D8: a carrier return lost on its way to the seller. Shopnetic pays the seller what
 * the buyer's refund took from them (to seller available, as SH-D7 after SH5a-fix H1).
 */
export function carrierReturnLossJournal(
  returnId: string,
  sellerId: string,
  amountMinor: bigint,
  description: string,
): JournalDraft {
  const amount = positive(amountMinor, 'Carrier loss');
  return {
    type: 'carrier_loss',
    refType: 'return_request',
    refId: returnId,
    description,
    lines: [
      debit(ledgerAccounts.carrierLossExpense, amount),
      credit(ledgerAccounts.sellerAvailable(sellerId), amount),
    ],
  };
}

export function carrierLossJournal(
  boxId: string,
  sellerId: string,
  amountMinor: bigint,
  description: string,
): JournalDraft {
  const amount = positive(amountMinor, 'Carrier loss');
  return {
    type: 'carrier_loss',
    refType: 'parcel',
    refId: boxId,
    description,
    lines: [
      debit(ledgerAccounts.carrierLossExpense, amount),
      credit(ledgerAccounts.sellerAvailable(sellerId), amount),
    ],
  };
}

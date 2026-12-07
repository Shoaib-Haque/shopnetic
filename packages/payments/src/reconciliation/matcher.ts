/**
 * Pure daily Stripe reconciliation matcher (plan/44 SP-T31, SP-T32, S5).
 *
 * Compares Stripe balance transactions for a single UTC day against our
 * succeeded Stripe captures, refunds, and chargebacks. Fake-provider records
 * must be filtered out by the caller before invoking `reconcileStripeDay`.
 */

export const IGNORED_STRIPE_BALANCE_TX_TYPES = new Set<string>([
  'payout',
  'payout_cancel',
  'payout_failure',
  'stripe_fee',
  'transfer',
  'transfer_cancel',
  'transfer_failure',
  // Reversed payout transfers: matched by `reconcilePayoutDay` (plan/45 PO-T23).
  'transfer_refund',
  'application_fee',
  'application_fee_refund',
  'topup',
  'topup_reversal',
  'reserve_transaction',
  'stripe_balance',
  'stripe_fx_fee',
  'network_cost',
  'tax_fee',
  'issuing_authorization_hold',
  'issuing_authorization_release',
  'issuing_transaction',
  'issuing_dispute',
]);

export interface ReconBalanceTx {
  id: string;
  type: string;
  sourceId: string | null;
  amountMinor: bigint;
  feeMinor: bigint;
  currency: string;
  created: number;
}

export interface ReconCapture {
  id: string;
  chargeRef: string | null;
  providerRef: string | null;
  amountMinor: bigint;
  feeMinor: bigint | null;
  currency: string;
}

export interface ReconRefund {
  id: string;
  providerRef: string | null;
  amountMinor: bigint;
  currency: string;
}

export interface ReconChargeback {
  id: string;
  disputeRef: string;
  amountMinor: bigint;
  feeMinor: bigint;
  currency: string;
  status: string;
}

export interface ReconFeeToPost {
  captureId: string;
  chargeRef: string;
  feeMinor: bigint;
}

export interface ReconMismatchIssue {
  kind: 'amount_mismatch' | 'fee_mismatch' | 'other';
  providerRef: string;
  ourRef: string;
  expectedMinor: bigint;
  actualMinor: bigint;
  currency: string;
}

export interface ReconMissingHereCandidate {
  sourceId: string;
  txType: string;
  amountMinor: bigint;
  signedAmountMinor: bigint;
  feeMinor: bigint;
  currency: string;
}

export interface ReconMissingAtStripeCandidate {
  entityKind: 'capture' | 'refund' | 'chargeback';
  ourRef: string;
  providerRef: string;
  expectedMinor: bigint;
  currency: string;
}

export interface ReconcileDayInput {
  txs: ReconBalanceTx[];
  captures: ReconCapture[];
  refunds: ReconRefund[];
  chargebacks: ReconChargeback[];
}

export interface ReconcileDayOutput {
  matchedCount: number;
  feesToPost: ReconFeeToPost[];
  issues: ReconMismatchIssue[];
  candidateMissingHere: ReconMissingHereCandidate[];
  candidateMissingAtStripe: ReconMissingAtStripeCandidate[];
}

function absBigInt(n: bigint): bigint {
  return n < 0n ? -n : n;
}

/**
 * Shared dispute adjustment matching rule (S5-fix M1):
 * - withdrawal (`txAmountMinor <= 0`): compare `|amount|` vs `chargeback.amountMinor` and fee vs `chargeback.feeMinor`;
 * - reversal (`txAmountMinor > 0`): must belong to a `won` chargeback (else `other` with both refs);
 *   compare `|amount|` vs `chargeback.amountMinor` only, never a fee check.
 */
export function matchDisputeAdjustment(params: {
  sourceId: string;
  txAmountMinor: bigint;
  txFeeMinor: bigint;
  chargeback: ReconChargeback;
}): ReconMismatchIssue[] {
  const { sourceId, txAmountMinor, txFeeMinor, chargeback } = params;
  const issues: ReconMismatchIssue[] = [];
  const absAmount = absBigInt(txAmountMinor);
  const currency = chargeback.currency.toUpperCase();

  if (txAmountMinor > 0n) {
    if (chargeback.status !== 'won') {
      issues.push({
        kind: 'other',
        providerRef: sourceId,
        ourRef: chargeback.id,
        expectedMinor: chargeback.amountMinor,
        actualMinor: absAmount,
        currency,
      });
      return issues;
    }
    if (absAmount !== chargeback.amountMinor) {
      issues.push({
        kind: 'amount_mismatch',
        providerRef: sourceId,
        ourRef: chargeback.id,
        expectedMinor: chargeback.amountMinor,
        actualMinor: absAmount,
        currency,
      });
    }
    return issues;
  }

  if (absAmount !== chargeback.amountMinor) {
    issues.push({
      kind: 'amount_mismatch',
      providerRef: sourceId,
      ourRef: chargeback.id,
      expectedMinor: chargeback.amountMinor,
      actualMinor: absAmount,
      currency,
    });
  }
  if (txFeeMinor !== chargeback.feeMinor) {
    issues.push({
      kind: 'fee_mismatch',
      providerRef: sourceId,
      ourRef: chargeback.id,
      expectedMinor: chargeback.feeMinor,
      actualMinor: txFeeMinor,
      currency,
    });
  }
  return issues;
}

export function reconcileStripeDay(input: ReconcileDayInput): ReconcileDayOutput {
  const captureByChargeRef = new Map<string, ReconCapture>();
  const matchedCaptureIds = new Set<string>();
  for (const c of input.captures) {
    if (c.chargeRef) captureByChargeRef.set(c.chargeRef, c);
  }

  const refundByRef = new Map<string, ReconRefund>();
  const matchedRefundIds = new Set<string>();
  for (const r of input.refunds) {
    if (r.providerRef) refundByRef.set(r.providerRef, r);
  }

  const chargebackByRef = new Map<string, ReconChargeback>();
  const matchedChargebackIds = new Set<string>();
  for (const cb of input.chargebacks) {
    chargebackByRef.set(cb.disputeRef, cb);
  }

  let matchedCount = 0;
  const feesToPost: ReconFeeToPost[] = [];
  const issues: ReconMismatchIssue[] = [];
  const candidateMissingHere: ReconMissingHereCandidate[] = [];

  for (const bt of input.txs) {
    if (IGNORED_STRIPE_BALANCE_TX_TYPES.has(bt.type)) {
      continue;
    }

    const sourceId = bt.sourceId;
    if (!sourceId) {
      continue;
    }

    if (bt.type === 'charge' || bt.type === 'payment') {
      const cap = captureByChargeRef.get(sourceId);
      if (!cap) {
        candidateMissingHere.push({
          sourceId,
          txType: bt.type,
          amountMinor: bt.amountMinor,
          signedAmountMinor: bt.amountMinor,
          feeMinor: bt.feeMinor,
          currency: bt.currency.toUpperCase(),
        });
        continue;
      }
      matchedCaptureIds.add(cap.id);
      matchedCount += 1;

      if (bt.amountMinor !== cap.amountMinor) {
        issues.push({
          kind: 'amount_mismatch',
          providerRef: sourceId,
          ourRef: cap.id,
          expectedMinor: cap.amountMinor,
          actualMinor: bt.amountMinor,
          currency: cap.currency.toUpperCase(),
        });
      }
      if (cap.feeMinor === null) {
        feesToPost.push({
          captureId: cap.id,
          chargeRef: sourceId,
          feeMinor: bt.feeMinor,
        });
      } else if (bt.feeMinor !== cap.feeMinor) {
        issues.push({
          kind: 'fee_mismatch',
          providerRef: sourceId,
          ourRef: cap.id,
          expectedMinor: cap.feeMinor,
          actualMinor: bt.feeMinor,
          currency: cap.currency.toUpperCase(),
        });
      }
      continue;
    }

    if (bt.type === 'refund' || bt.type === 'payment_refund') {
      const ref = refundByRef.get(sourceId);
      if (!ref) {
        candidateMissingHere.push({
          sourceId,
          txType: bt.type,
          amountMinor: absBigInt(bt.amountMinor),
          signedAmountMinor: bt.amountMinor,
          feeMinor: bt.feeMinor,
          currency: bt.currency.toUpperCase(),
        });
        continue;
      }
      matchedRefundIds.add(ref.id);
      matchedCount += 1;

      const actualRefund = absBigInt(bt.amountMinor);
      if (actualRefund !== ref.amountMinor) {
        issues.push({
          kind: 'amount_mismatch',
          providerRef: sourceId,
          ourRef: ref.id,
          expectedMinor: ref.amountMinor,
          actualMinor: actualRefund,
          currency: ref.currency.toUpperCase(),
        });
      }
      continue;
    }

    if (bt.type === 'adjustment') {
      const cb = chargebackByRef.get(sourceId);
      if (!cb) {
        candidateMissingHere.push({
          sourceId,
          txType: bt.type,
          amountMinor: absBigInt(bt.amountMinor),
          signedAmountMinor: bt.amountMinor,
          feeMinor: bt.feeMinor,
          currency: bt.currency.toUpperCase(),
        });
        continue;
      }
      matchedChargebackIds.add(cb.id);
      matchedCount += 1;

      issues.push(
        ...matchDisputeAdjustment({
          sourceId,
          txAmountMinor: bt.amountMinor,
          txFeeMinor: bt.feeMinor,
          chargeback: cb,
        }),
      );
      continue;
    }

    // Any other non-ignored balance transaction type with a sourceId is unmatched.
    candidateMissingHere.push({
      sourceId,
      txType: bt.type,
      amountMinor: absBigInt(bt.amountMinor),
      signedAmountMinor: bt.amountMinor,
      feeMinor: bt.feeMinor,
      currency: bt.currency.toUpperCase(),
    });
  }

  const candidateMissingAtStripe: ReconMissingAtStripeCandidate[] = [];
  for (const c of input.captures) {
    if (!matchedCaptureIds.has(c.id)) {
      candidateMissingAtStripe.push({
        entityKind: 'capture',
        ourRef: c.id,
        providerRef: c.chargeRef ?? c.providerRef ?? '',
        expectedMinor: c.amountMinor,
        currency: c.currency.toUpperCase(),
      });
    }
  }
  for (const r of input.refunds) {
    if (!matchedRefundIds.has(r.id)) {
      candidateMissingAtStripe.push({
        entityKind: 'refund',
        ourRef: r.id,
        providerRef: r.providerRef ?? '',
        expectedMinor: r.amountMinor,
        currency: r.currency.toUpperCase(),
      });
    }
  }
  for (const cb of input.chargebacks) {
    if (!matchedChargebackIds.has(cb.id)) {
      candidateMissingAtStripe.push({
        entityKind: 'chargeback',
        ourRef: cb.id,
        providerRef: cb.disputeRef,
        expectedMinor: cb.amountMinor,
        currency: cb.currency.toUpperCase(),
      });
    }
  }

  return {
    matchedCount,
    feesToPost,
    issues,
    candidateMissingHere,
    candidateMissingAtStripe,
  };
}

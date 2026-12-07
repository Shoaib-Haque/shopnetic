import { stripeRefUuid } from '../payouts/state.js';
import type { ReconBalanceTx } from './matcher.js';

/** Balance transaction types the payout matcher owns (plan/45 PO-T23). */
export const PAYOUT_BALANCE_TX_TYPES = new Set<string>(['transfer', 'transfer_refund', 'topup']);

export interface ReconPayout {
  id: string;
  transferRef: string;
  amountMinor: bigint;
}

export interface ReconcilePayoutDayInput {
  txs: ReconBalanceTx[];
  /** Our `seller_payout` rows with a transfer, looked up by the transfer ids of the day. */
  payoutsByTransferRef: Map<string, ReconPayout>;
  /** Our `stripe_transfer` rows marked sent that day (to find ones Stripe does not have). */
  sentThatDay: ReconPayout[];
  /** Journal ref ids (`stripeRefUuid`) of reversal journals already posted. */
  postedReversalRefIds: Set<string>;
}

export interface ReconPayoutIssue {
  kind: 'missing_at_stripe' | 'missing_here' | 'amount_mismatch';
  providerRef: string;
  ourRef: string | null;
  expectedMinor: bigint | null;
  actualMinor: bigint | null;
  currency: string;
}

export interface ReconcilePayoutDayOutput {
  matchedCount: number;
  issues: ReconPayoutIssue[];
  /** Top-ups to post once (PO-T8). */
  topups: Array<{ ref: string; amountMinor: bigint }>;
}

function abs(n: bigint): bigint {
  return n < 0n ? -n : n;
}

/**
 * Pure (PO-T23): `transfer` ↔ our sent payouts, `transfer_refund` ↔ reversal journals, `topup` →
 * journal. Transfers we sent that Stripe does not list are `missing_at_stripe`.
 */
export function reconcilePayoutDay(input: ReconcilePayoutDayInput): ReconcilePayoutDayOutput {
  const issues: ReconPayoutIssue[] = [];
  const topups: Array<{ ref: string; amountMinor: bigint }> = [];
  const seenTransfers = new Set<string>();
  let matchedCount = 0;

  for (const bt of input.txs) {
    if (!PAYOUT_BALANCE_TX_TYPES.has(bt.type) || !bt.sourceId) continue;
    const currency = bt.currency.toUpperCase();

    if (bt.type === 'transfer') {
      seenTransfers.add(bt.sourceId);
      const ours = input.payoutsByTransferRef.get(bt.sourceId);
      if (!ours) {
        issues.push({
          kind: 'missing_here',
          providerRef: bt.sourceId,
          ourRef: null,
          expectedMinor: null,
          actualMinor: abs(bt.amountMinor),
          currency,
        });
        continue;
      }
      matchedCount += 1;
      if (abs(bt.amountMinor) !== ours.amountMinor) {
        issues.push({
          kind: 'amount_mismatch',
          providerRef: bt.sourceId,
          ourRef: ours.id,
          expectedMinor: ours.amountMinor,
          actualMinor: abs(bt.amountMinor),
          currency,
        });
      }
      continue;
    }

    if (bt.type === 'transfer_refund') {
      if (input.postedReversalRefIds.has(stripeRefUuid(bt.sourceId))) {
        matchedCount += 1;
      } else {
        issues.push({
          kind: 'missing_here',
          providerRef: bt.sourceId,
          ourRef: null,
          expectedMinor: null,
          actualMinor: abs(bt.amountMinor),
          currency,
        });
      }
      continue;
    }

    // topup
    if (bt.amountMinor > 0n) topups.push({ ref: bt.sourceId, amountMinor: bt.amountMinor });
    matchedCount += 1;
  }

  for (const p of input.sentThatDay) {
    if (seenTransfers.has(p.transferRef)) continue;
    issues.push({
      kind: 'missing_at_stripe',
      providerRef: p.transferRef,
      ourRef: p.id,
      expectedMinor: p.amountMinor,
      actualMinor: null,
      currency: 'USD',
    });
  }

  return { matchedCount, issues, topups };
}

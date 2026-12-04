import { describe, expect, it } from 'vitest';
import { reconcileStripeDay } from './matcher.js';

describe('reconcileStripeDay (S5)', () => {
  it('returns no issues when captures, refunds, and chargebacks match', () => {
    const out = reconcileStripeDay({
      txs: [
        {
          id: 'txn_1',
          type: 'charge',
          sourceId: 'ch_1',
          amountMinor: 2704n,
          feeMinor: 108n,
          currency: 'usd',
          created: 1700000100,
        },
        {
          id: 'txn_2',
          type: 'refund',
          sourceId: 're_1',
          amountMinor: -1000n,
          feeMinor: 0n,
          currency: 'usd',
          created: 1700000200,
        },
        {
          id: 'txn_3',
          type: 'adjustment',
          sourceId: 'du_1',
          amountMinor: -2704n,
          feeMinor: 1500n,
          currency: 'usd',
          created: 1700000300,
        },
      ],
      captures: [
        {
          id: 'cap_1',
          chargeRef: 'ch_1',
          providerRef: 'pi_1',
          amountMinor: 2704n,
          feeMinor: 108n,
          currency: 'USD',
        },
      ],
      refunds: [
        {
          id: 'ref_1',
          providerRef: 're_1',
          amountMinor: 1000n,
          currency: 'USD',
        },
      ],
      chargebacks: [
        {
          id: 'cb_1',
          disputeRef: 'du_1',
          amountMinor: 2704n,
          feeMinor: 1500n,
          currency: 'USD',
          status: 'warning_needs_response',
        },
      ],
    });

    expect(out.matchedCount).toBe(3);
    expect(out.issues).toEqual([]);
    expect(out.feesToPost).toEqual([]);
    expect(out.candidateMissingHere).toEqual([]);
    expect(out.candidateMissingAtStripe).toEqual([]);
  });

  it('detects amount and fee mismatches and returns feesToPost when capture.feeMinor is null', () => {
    const out = reconcileStripeDay({
      txs: [
        {
          id: 'txn_1',
          type: 'charge',
          sourceId: 'ch_1',
          amountMinor: 2800n,
          feeMinor: 112n,
          currency: 'usd',
          created: 1700000100,
        },
        {
          id: 'txn_2',
          type: 'charge',
          sourceId: 'ch_null_fee',
          amountMinor: 1500n,
          feeMinor: 74n,
          currency: 'usd',
          created: 1700000150,
        },
      ],
      captures: [
        {
          id: 'cap_1',
          chargeRef: 'ch_1',
          providerRef: 'pi_1',
          amountMinor: 2704n,
          feeMinor: 108n,
          currency: 'USD',
        },
        {
          id: 'cap_2',
          chargeRef: 'ch_null_fee',
          providerRef: 'pi_2',
          amountMinor: 1500n,
          feeMinor: null,
          currency: 'USD',
        },
      ],
      refunds: [],
      chargebacks: [],
    });

    expect(out.issues).toEqual([
      {
        kind: 'amount_mismatch',
        providerRef: 'ch_1',
        ourRef: 'cap_1',
        expectedMinor: 2704n,
        actualMinor: 2800n,
        currency: 'USD',
      },
      {
        kind: 'fee_mismatch',
        providerRef: 'ch_1',
        ourRef: 'cap_1',
        expectedMinor: 108n,
        actualMinor: 112n,
        currency: 'USD',
      },
    ]);
    expect(out.feesToPost).toEqual([
      {
        captureId: 'cap_2',
        chargeRef: 'ch_null_fee',
        feeMinor: 74n,
      },
    ]);
  });

  it('flags refund only at Stripe as candidateMissingHere and unmatched capture as candidateMissingAtStripe', () => {
    const out = reconcileStripeDay({
      txs: [
        {
          id: 'txn_ref_only',
          type: 'refund',
          sourceId: 're_stripe_only',
          amountMinor: -500n,
          feeMinor: 0n,
          currency: 'usd',
          created: 1700000100,
        },
      ],
      captures: [
        {
          id: 'cap_ours_only',
          chargeRef: 'ch_ours_only',
          providerRef: 'pi_ours_only',
          amountMinor: 1999n,
          feeMinor: 88n,
          currency: 'USD',
        },
      ],
      refunds: [],
      chargebacks: [],
    });

    expect(out.candidateMissingHere).toEqual([
      {
        sourceId: 're_stripe_only',
        txType: 'refund',
        amountMinor: 500n,
        signedAmountMinor: -500n,
        feeMinor: 0n,
        currency: 'USD',
      },
    ]);
    expect(out.candidateMissingAtStripe).toEqual([
      {
        entityKind: 'capture',
        ourRef: 'cap_ours_only',
        providerRef: 'ch_ours_only',
        expectedMinor: 1999n,
        currency: 'USD',
      },
    ]);
  });

  it('ignores non-order Stripe balance transaction types', () => {
    const out = reconcileStripeDay({
      txs: [
        {
          id: 'txn_po',
          type: 'payout',
          sourceId: 'po_1',
          amountMinor: -5000n,
          feeMinor: 0n,
          currency: 'usd',
          created: 1700000100,
        },
        {
          id: 'txn_fee',
          type: 'stripe_fee',
          sourceId: 'fee_1',
          amountMinor: -100n,
          feeMinor: 0n,
          currency: 'usd',
          created: 1700000101,
        },
        {
          id: 'txn_tr',
          type: 'transfer',
          sourceId: 'tr_1',
          amountMinor: -1000n,
          feeMinor: 0n,
          currency: 'usd',
          created: 1700000102,
        },
        {
          id: 'txn_af',
          type: 'application_fee',
          sourceId: 'fee_2',
          amountMinor: 200n,
          feeMinor: 0n,
          currency: 'usd',
          created: 1700000103,
        },
        {
          id: 'txn_tu',
          type: 'topup',
          sourceId: 'tu_1',
          amountMinor: 10000n,
          feeMinor: 0n,
          currency: 'usd',
          created: 1700000104,
        },
      ],
      captures: [],
      refunds: [],
      chargebacks: [],
    });

    expect(out.matchedCount).toBe(0);
    expect(out.issues).toEqual([]);
    expect(out.candidateMissingHere).toEqual([]);
    expect(out.candidateMissingAtStripe).toEqual([]);
  });

  it('handles won dispute withdrawal (-2059/1500) + reversal (+2059/0) without fee_mismatch, and flags non-won reversal as other (S5-fix M1)', () => {
    const wonOut = reconcileStripeDay({
      txs: [
        {
          id: 'txn_cb_withdraw',
          type: 'adjustment',
          sourceId: 'du_1UiBY2',
          amountMinor: -2059n,
          feeMinor: 1500n,
          currency: 'usd',
          created: 1700000200,
        },
        {
          id: 'txn_cb_reversal',
          type: 'adjustment',
          sourceId: 'du_1UiBY2',
          amountMinor: 2059n,
          feeMinor: 0n,
          currency: 'usd',
          created: 1700000300,
        },
      ],
      captures: [],
      refunds: [],
      chargebacks: [
        {
          id: 'cb_won',
          disputeRef: 'du_1UiBY2',
          amountMinor: 2059n,
          feeMinor: 1500n,
          currency: 'USD',
          status: 'won',
        },
      ],
    });
    expect(wonOut.matchedCount).toBe(2);
    expect(wonOut.issues).toEqual([]);

    const lostOut = reconcileStripeDay({
      txs: [
        {
          id: 'txn_cb_reversal',
          type: 'adjustment',
          sourceId: 'du_1UiBY2',
          amountMinor: 2059n,
          feeMinor: 0n,
          currency: 'usd',
          created: 1700000300,
        },
      ],
      captures: [],
      refunds: [],
      chargebacks: [
        {
          id: 'cb_lost',
          disputeRef: 'du_1UiBY2',
          amountMinor: 2059n,
          feeMinor: 1500n,
          currency: 'USD',
          status: 'lost',
        },
      ],
    });
    expect(lostOut.matchedCount).toBe(1);
    expect(lostOut.issues).toEqual([
      {
        kind: 'other',
        providerRef: 'du_1UiBY2',
        ourRef: 'cb_lost',
        expectedMinor: 2059n,
        actualMinor: 2059n,
        currency: 'USD',
      },
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { reconcilePayoutDay, type ReconcilePayoutDayInput } from '../reconciliation/payouts.js';
import { payoutRunDue, payoutWeekOf, stripeRefUuid } from './state.js';

describe('payout week (PO-T12)', () => {
  it('is the Monday 00:00 UTC of the week', () => {
    expect(payoutWeekOf(new Date('2026-12-14T00:00:00Z')).toISOString()).toBe(
      '2026-12-14T00:00:00.000Z',
    );
    expect(payoutWeekOf(new Date('2026-12-20T23:59:59Z')).toISOString()).toBe(
      '2026-12-14T00:00:00.000Z',
    );
    expect(payoutWeekOf(new Date('2026-12-07T09:00:00Z')).toISOString()).toBe(
      '2026-12-07T00:00:00.000Z',
    );
  });

  it('is due from Monday 03:00 UTC', () => {
    expect(payoutRunDue(new Date('2026-12-14T02:59:59Z'))).toBe(false);
    expect(payoutRunDue(new Date('2026-12-14T03:00:00Z'))).toBe(true);
    expect(payoutRunDue(new Date('2026-12-16T10:00:00Z'))).toBe(true);
  });
});

describe('stripeRefUuid (PO-T6, PO-T8)', () => {
  it('maps one Stripe id to one stable UUID', () => {
    const a = stripeRefUuid('trr_123');
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(stripeRefUuid('trr_123')).toBe(a);
    expect(stripeRefUuid('trr_124')).not.toBe(a);
  });
});

describe('reconcilePayoutDay (PO-T23)', () => {
  const bt = (type: string, sourceId: string, amount: bigint) => ({
    id: `txn_${sourceId}`,
    type,
    sourceId,
    amountMinor: amount,
    feeMinor: 0n,
    currency: 'usd',
    created: 0,
  });
  const base: ReconcilePayoutDayInput = {
    txs: [],
    payoutsByTransferRef: new Map(),
    sentThatDay: [],
    postedReversalRefIds: new Set(),
  };

  it('matches our transfer and flags a different amount', () => {
    const p = { id: 'p1', transferRef: 'tr_1', amountMinor: 3120n };
    const ok = reconcilePayoutDay({
      ...base,
      txs: [bt('transfer', 'tr_1', -3120n)],
      payoutsByTransferRef: new Map([['tr_1', p]]),
      sentThatDay: [p],
    });
    expect(ok).toEqual({ matchedCount: 1, issues: [], topups: [] });
    const bad = reconcilePayoutDay({
      ...base,
      txs: [bt('transfer', 'tr_1', -3000n)],
      payoutsByTransferRef: new Map([['tr_1', p]]),
    });
    expect(bad.issues).toEqual([
      {
        kind: 'amount_mismatch',
        providerRef: 'tr_1',
        ourRef: 'p1',
        expectedMinor: 3120n,
        actualMinor: 3000n,
        currency: 'USD',
      },
    ]);
  });

  it('a Stripe transfer we do not know is missing_here; our sent transfer Stripe lacks is missing_at_stripe', () => {
    const r = reconcilePayoutDay({
      ...base,
      txs: [bt('transfer', 'tr_x', -500n)],
      sentThatDay: [{ id: 'p2', transferRef: 'tr_2', amountMinor: 1000n }],
    });
    expect(r.issues.map((i) => [i.kind, i.providerRef])).toEqual([
      ['missing_here', 'tr_x'],
      ['missing_at_stripe', 'tr_2'],
    ]);
  });

  it('a reversal matches its posted journal, else missing_here', () => {
    const posted = reconcilePayoutDay({
      ...base,
      txs: [bt('transfer_refund', 'trr_1', 2000n)],
      postedReversalRefIds: new Set([stripeRefUuid('trr_1')]),
    });
    expect(posted).toEqual({ matchedCount: 1, issues: [], topups: [] });
    const missing = reconcilePayoutDay({ ...base, txs: [bt('transfer_refund', 'trr_2', 2000n)] });
    expect(missing.issues[0]).toMatchObject({
      kind: 'missing_here',
      providerRef: 'trr_2',
      actualMinor: 2000n,
    });
  });

  it('top-ups are returned to post; card types are left to the card matcher', () => {
    const r = reconcilePayoutDay({
      ...base,
      txs: [bt('topup', 'tu_1', 10000n), bt('charge', 'ch_1', 2700n)],
    });
    expect(r).toEqual({
      matchedCount: 1,
      issues: [],
      topups: [{ ref: 'tu_1', amountMinor: 10000n }],
    });
  });
});

import { PAYOUT_INELIGIBLE_REASONS } from '@shopnetic/contracts';
import { describe, expect, it } from 'vitest';
import {
  owedOffsetJournal,
  payoutOutsideJournal,
  payoutTransferJournal,
  payoutTransferReversalJournal,
  reserveHoldJournal,
  reserveReleaseJournal,
  stripeTopupJournal,
  type JournalDraft,
} from '../ledger/journals.js';
import { LedgerError } from '../ledger/errors.js';
import { payoutEligibility, type PayoutEligibilityInput } from './eligibility.js';
import { reserveAmount } from './reserve.js';

const S = 'seller-1';
const REF = '00000000-0000-4000-8000-000000000001';

/** account code → signed amount (debit +, credit −). */
function sides(d: JournalDraft): Record<string, bigint> {
  const out: Record<string, bigint> = {};
  for (const l of d.lines)
    out[l.account.code] = (out[l.account.code] ?? 0n) + l.debitMinor - l.creditMinor;
  return out;
}

function balanced(d: JournalDraft): boolean {
  return d.lines.reduce((s, l) => s + l.debitMinor - l.creditMinor, 0n) === 0n;
}

describe('payout journals (plan/45 PO-T2 – PO-T8)', () => {
  it.each([
    [
      'reserve_hold',
      reserveHoldJournal(REF, S, 179n),
      'reserve_hold',
      { [`seller_available:${S}`]: 179n, [`seller_reserve:${S}`]: -179n },
    ],
    [
      'reserve_release',
      reserveReleaseJournal(REF, S, 179n),
      'reserve_hold',
      { [`seller_reserve:${S}`]: 179n, [`seller_available:${S}`]: -179n },
    ],
    [
      'owed_offset',
      owedOffsetJournal(REF, S, 500n),
      'seller_payout',
      { [`seller_available:${S}`]: 500n, [`seller_receivable:${S}`]: -500n },
    ],
    [
      'payout_transfer',
      payoutTransferJournal(REF, S, 3120n),
      'seller_payout',
      { [`seller_available:${S}`]: 3120n, gateway_clearing: -3120n },
    ],
    [
      'payout_transfer_reversal',
      payoutTransferReversalJournal(REF, S, 2000n),
      'payout_reversal',
      { gateway_clearing: 2000n, [`seller_available:${S}`]: -2000n },
    ],
    [
      'payout_outside',
      payoutOutsideJournal(REF, S, 1500n),
      'seller_payout',
      { [`seller_available:${S}`]: 1500n, cash_office: -1500n },
    ],
    [
      'stripe_topup',
      stripeTopupJournal(REF, 10000n),
      'stripe_topup',
      { gateway_clearing: 10000n, cash_office: -10000n },
    ],
  ] as const)('%s moves money between the right accounts', (type, draft, refType, expected) => {
    expect(draft.type).toBe(type);
    expect(draft.refType).toBe(refType);
    expect(draft.refId).toBe(REF);
    expect(balanced(draft)).toBe(true);
    expect(sides(draft)).toEqual(expected);
  });

  it('seller_reserve is a seller-owned liability', () => {
    const line = reserveHoldJournal(REF, S, 1n).lines[1];
    expect(line?.account).toEqual({
      code: `seller_reserve:${S}`,
      type: 'liability',
      ownerType: 'seller',
      ownerId: S,
    });
  });

  it.each([0n, -5n])('refuses an amount of %s', (minor) => {
    expect(() => payoutTransferJournal(REF, S, minor)).toThrow(LedgerError);
    expect(() => reserveHoldJournal(REF, S, minor)).toThrow(LedgerError);
    expect(() => stripeTopupJournal(REF, minor)).toThrow(LedgerError);
  });
});

describe('reserveAmount (PO-T3)', () => {
  it('rounds down in the seller’s favour', () => {
    expect(reserveAmount(1799n, 10)).toBe(179n);
    expect(reserveAmount(1001n, 50)).toBe(500n);
    expect(reserveAmount(9n, 10)).toBe(0n);
  });

  it('is 0 without a percent or without money released', () => {
    expect(reserveAmount(1799n, 0)).toBe(0n);
    expect(reserveAmount(0n, 10)).toBe(0n);
    expect(reserveAmount(-100n, 10)).toBe(0n);
  });
});

describe('payoutEligibility (PO-T9, PO-T10)', () => {
  const now = new Date('2026-12-14T03:00:00Z');
  const base: PayoutEligibilityInput = {
    sellerStatus: 'approved',
    stripePayoutsEnabled: true,
    availableMinor: 3620n,
    owedMinor: 500n,
    setting: null,
    paused: false,
    termsAccepted: true,
    now,
  };
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

  it('pays available minus owed when nothing stops it (worked example, plan/45 section 2)', () => {
    expect(payoutEligibility(base)).toEqual({ payableMinor: 3120n, eligible: true, reasons: [] });
  });

  it('never counts escrow or reserve: only available and owed are inputs', () => {
    expect(payoutEligibility({ ...base, availableMinor: 0n, owedMinor: 0n }).payableMinor).toBe(0n);
  });

  it.each([
    ['payouts_paused', { paused: true }],
    ['seller_held', { setting: { hold: true, owedSince: null, bankChangedAt: null } }],
    ['seller_suspended', { sellerStatus: 'suspended' }],
    ['owed_overdue', { setting: { hold: false, owedSince: daysAgo(31), bankChangedAt: null } }],
    ['stripe_not_ready', { stripePayoutsEnabled: false }],
    ['terms_not_accepted', { termsAccepted: false }],
    [
      'bank_changed_recently',
      { setting: { hold: false, owedSince: null, bankChangedAt: hoursAgo(71) } },
    ],
    ['below_minimum', { availableMinor: 1499n }],
    ['nothing_to_pay', { availableMinor: 500n }],
  ] as const)('%s alone stops the payout', (reason, patch) => {
    const r = payoutEligibility({ ...base, ...patch });
    expect(r.eligible).toBe(false);
    expect(r.reasons).toEqual([reason]);
  });

  it('plan/53 SD-P11: staff allowance pays a suspended seller', () => {
    const r = payoutEligibility({
      ...base,
      sellerStatus: 'suspended',
      setting: { hold: false, owedSince: null, bankChangedAt: null, payWhileSuspended: true },
    });
    expect(r.reasons).toEqual([]);
  });

  it('boundaries: exactly $10.00 pays; owed 30 days is not overdue; bank change 72 h ago is over', () => {
    expect(payoutEligibility({ ...base, availableMinor: 1500n }).reasons).toEqual([]);
    expect(
      payoutEligibility({
        ...base,
        setting: { hold: false, owedSince: daysAgo(30), bankChangedAt: hoursAgo(72) },
      }).reasons,
    ).toEqual([]);
  });

  it('owed_overdue needs money still owed', () => {
    const r = payoutEligibility({
      ...base,
      owedMinor: 0n,
      setting: { hold: false, owedSince: daysAgo(90), bankChangedAt: null },
    });
    expect(r.reasons).toEqual([]);
  });

  it('negative available (seller-paid shipping on a refused parcel) is nothing to pay', () => {
    const r = payoutEligibility({ ...base, availableMinor: -300n, owedMinor: 0n });
    expect(r).toEqual({ payableMinor: -300n, eligible: false, reasons: ['nothing_to_pay'] });
  });

  it('offboarding and closed sellers are still paid (PO-T10)', () => {
    expect(payoutEligibility({ ...base, sellerStatus: 'offboarding' }).eligible).toBe(true);
    expect(payoutEligibility({ ...base, sellerStatus: 'closed' }).eligible).toBe(true);
  });

  it('returns every reason that applies, in the contract order', () => {
    const r = payoutEligibility({
      ...base,
      paused: true,
      sellerStatus: 'suspended',
      stripePayoutsEnabled: false,
      termsAccepted: false,
      availableMinor: 0n,
      owedMinor: 0n,
    });
    expect(r.reasons).toEqual([
      'payouts_paused',
      'seller_suspended',
      'stripe_not_ready',
      'terms_not_accepted',
      'nothing_to_pay',
    ]);
    const order = r.reasons.map((x) => PAYOUT_INELIGIBLE_REASONS.indexOf(x));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});

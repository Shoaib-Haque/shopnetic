import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { mayUseDatabase } from '../scratch-database.js';
import { ledgerAccounts } from '../ledger/accounts.js';
import type { JournalDraft } from '../ledger/journals.js';
import { postJournal } from '../ledger/ledger.js';
import { sellerPayoutBalances } from './balances.js';
import { payoutEligibility } from './eligibility.js';
import { retryFailedPayouts, runPayoutWeek, type PayoutGateway } from './run.js';
import { loadSellerPayoutState } from './state.js';
import { applyTransferReversals, markBankChanged, postStripeTopup } from './stripe-events.js';

const hasDb = mayUseDatabase();
const DAY = 86_400_000;

/** A Stripe stand-in (plan/45 PO-T33): records every call, never touches the network. */
function fakeGateway(balance: bigint) {
  const state = { balance, fail: null as Error | null };
  const creates: Array<Parameters<PayoutGateway['createTransfer']>[0]> = [];
  const byGroup = new Map<string, { id: string; amountMinor: bigint }>();
  const gateway: PayoutGateway = {
    platformAvailableMinor: async () => state.balance,
    createTransfer: async (args) => {
      creates.push(args);
      if (state.fail) throw state.fail;
      const t = { id: `tr_${randomUUID().replace(/-/g, '')}`, amountMinor: args.amountMinor };
      byGroup.set(args.transferGroup, t);
      return { id: t.id };
    },
    findTransferByGroup: async (group) => byGroup.get(group) ?? null,
  };
  return { gateway, state, creates, byGroup };
}

function stripeError(code: string): Error {
  return Object.assign(new Error('stripe says no'), {
    type: 'StripeInvalidRequestError',
    rawType: 'invalid_request_error',
    code,
  });
}

/**
 * Each test has its own Monday, after every week already in the database (the scratch DB is
 * reused between runs and a `done` week is never claimed again); `now` is that Monday 04:00 UTC.
 */
async function nextWeek(): Promise<{ week: Date; now: Date }> {
  const prisma = getPrismaClient();
  const last = await prisma.payoutRun.aggregate({ _max: { week: true } });
  const floor = Date.UTC(2027, 0, 4);
  const lastMs = last._max.week?.getTime() ?? floor - 7 * DAY;
  const week = new Date(Math.max(lastMs + 7 * DAY, floor));
  return { week, now: new Date(week.getTime() + 4 * 3_600_000) };
}

describe.skipIf(!hasDb)('payout run P2 (integration)', () => {
  const prisma = getPrismaClient();
  const created: string[] = [];

  /** Runs see every seller in the database: hold this test's sellers when it ends. */
  afterEach(async () => {
    for (const sellerId of created.splice(0)) {
      await prisma.sellerPayoutSetting.upsert({
        where: { sellerId },
        create: { sellerId, hold: true, holdReason: 'itest done' },
        update: { hold: true, holdReason: 'itest done' },
      });
    }
  });

  async function seller(opts: { availableMinor: bigint; acceptTerms?: boolean; ready?: boolean }) {
    const stamp = randomUUID().slice(0, 8);
    const account = await prisma.account.create({
      data: { email: `po-${stamp}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    const s = await prisma.seller.create({
      data: {
        accountId: account.id,
        legalName: `Payout Seller ${stamp}`,
        country: 'US',
        status: 'approved',
        stripeAccountRef: `acct_itest_${stamp}`,
        stripePayoutsEnabled: opts.ready ?? true,
      },
    });
    created.push(s.id);
    if (opts.acceptTerms ?? true) {
      await prisma.payoutTermsAcceptance.create({
        data: { sellerId: s.id, version: 1, acceptedBy: account.id },
      });
    }
    if (opts.availableMinor > 0n) await fund(s.id, opts.availableMinor);
    return { sellerId: s.id, accountId: account.id };
  }

  async function fund(sellerId: string, minor: bigint) {
    await prisma.$transaction((tx) =>
      postJournal(tx, {
        type: 'release',
        refType: 'sub_order',
        refId: randomUUID(),
        lines: [
          { account: ledgerAccounts.escrow(sellerId), debitMinor: minor, creditMinor: 0n },
          { account: ledgerAccounts.sellerAvailable(sellerId), debitMinor: 0n, creditMinor: minor },
        ],
      }),
    );
  }

  async function owe(sellerId: string, minor: bigint, since: Date) {
    const draft: JournalDraft = {
      type: 'chargeback_lost',
      refType: 'chargeback',
      refId: randomUUID(),
      lines: [
        { account: ledgerAccounts.sellerReceivable(sellerId), debitMinor: minor, creditMinor: 0n },
        { account: ledgerAccounts.gatewayClearing, debitMinor: 0n, creditMinor: minor },
      ],
    };
    await prisma.$transaction((tx) => postJournal(tx, draft));
    await prisma.sellerPayoutSetting.upsert({
      where: { sellerId },
      create: { sellerId, owedSince: since },
      update: { owedSince: since },
    });
  }

  const rowsOf = (sellerId: string) =>
    prisma.sellerPayout.findMany({ where: { sellerId }, orderBy: { createdAt: 'asc' } });

  it('pays the payable amount once; a second run of the week sends nothing new (PO-T14, PO-T34)', async () => {
    const { week, now } = await nextWeek();
    const a = await seller({ availableMinor: 3620n });
    const g = fakeGateway(1_000_000n);

    const first = await runPayoutWeek({ prisma, gateway: g.gateway, week, now });
    expect(first.status).toBe('done');
    const mine = first.sent.filter((s) => s.sellerId === a.sellerId);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.amountMinor).toBe(3620n);
    expect(mine[0]?.accountId).toBe(a.accountId);

    const [row] = await rowsOf(a.sellerId);
    expect(row?.status).toBe('sent');
    expect(row?.idempotencyKey).toBe(`payout:${row?.id}`);
    const call = g.creates.find((c) => c.sellerPayoutId === row?.id);
    expect(call).toMatchObject({
      amountMinor: 3620n,
      transferGroup: row?.id,
      idempotencyKey: `payout:${row?.id}`,
    });
    expect(call?.destination).toMatch(/^acct_itest_/);
    expect((await sellerPayoutBalances(prisma, a.sellerId)).availableMinor).toBe(0n);
    const journal = await prisma.ledgerJournal.findFirst({
      where: { type: 'payout_transfer', refType: 'seller_payout', refId: row?.id ?? '' },
    });
    expect(journal?.description).toContain('Stripe transfer tr_');

    const run = await prisma.payoutRun.findUniqueOrThrow({ where: { week } });
    expect(run.status).toBe('done');
    expect(run.sellersPaid).toBeGreaterThanOrEqual(1);

    // More money arrives, the same week runs again: nothing new.
    await fund(a.sellerId, 5000n);
    const again = await runPayoutWeek({ prisma, gateway: g.gateway, week, now });
    expect(again.status).toBe('skipped');
    expect(await rowsOf(a.sellerId)).toHaveLength(1);
    expect(g.creates.filter((c) => c.sellerPayoutId === row?.id)).toHaveLength(1);
  });

  it('settles owed money first, then transfers the rest (PO-T5, worked example)', async () => {
    const { week, now } = await nextWeek();
    const a = await seller({ availableMinor: 3620n });
    await owe(a.sellerId, 500n, new Date(now.getTime() - 3 * DAY));
    const g = fakeGateway(1_000_000n);

    const res = await runPayoutWeek({ prisma, gateway: g.gateway, week, now });
    expect(res.sent.find((s) => s.sellerId === a.sellerId)?.amountMinor).toBe(3120n);
    const [row] = await rowsOf(a.sellerId);
    const offset = await prisma.ledgerJournal.findFirst({
      where: { type: 'owed_offset', refType: 'seller_payout', refId: row?.id ?? '' },
    });
    expect(offset).not.toBeNull();
    const b = await sellerPayoutBalances(prisma, a.sellerId);
    expect(b).toMatchObject({ availableMinor: 0n, owedMinor: 0n });
    const setting = await prisma.sellerPayoutSetting.findUniqueOrThrow({
      where: { sellerId: a.sellerId },
    });
    expect(setting.owedSince).toBeNull();
  });

  it('owed for more than 30 days: no transfer, listed for the admin bell (PO-D6)', async () => {
    const { week, now } = await nextWeek();
    const a = await seller({ availableMinor: 5000n });
    await owe(a.sellerId, 500n, new Date(now.getTime() - 31 * DAY));
    const g = fakeGateway(1_000_000n);

    const res = await runPayoutWeek({ prisma, gateway: g.gateway, week, now });
    expect(res.owedOverdue).toContain(a.sellerId);
    expect(res.skipped.find((s) => s.sellerId === a.sellerId)?.reasons).toEqual(['owed_overdue']);
    expect(await rowsOf(a.sellerId)).toHaveLength(0);
  });

  it('below $10 waits quietly; terms not accepted or Stripe not ready is a skip with a reason', async () => {
    const { week, now } = await nextWeek();
    const small = await seller({ availableMinor: 999n });
    const noTerms = await seller({ availableMinor: 5000n, acceptTerms: false });
    const notReady = await seller({ availableMinor: 5000n, ready: false });
    const g = fakeGateway(1_000_000n);

    const res = await runPayoutWeek({ prisma, gateway: g.gateway, week, now });
    expect(res.skipped.find((s) => s.sellerId === small.sellerId)).toBeUndefined();
    expect(res.skipped.find((s) => s.sellerId === noTerms.sellerId)?.reasons).toEqual([
      'terms_not_accepted',
    ]);
    expect(res.skipped.find((s) => s.sellerId === notReady.sellerId)?.reasons).toEqual([
      'stripe_not_ready',
    ]);
    for (const s of [small, noTerms, notReady]) expect(await rowsOf(s.sellerId)).toHaveLength(0);

    // P3: the run stores why, for the admin run page; below-$10 sellers are not listed.
    const run = await prisma.payoutRun.findUniqueOrThrow({ where: { week } });
    const detail = run.skippedDetail as Array<{
      sellerId: string;
      payableMinor: number;
      reasons: string[];
    }>;
    expect(detail.find((d) => d.sellerId === noTerms.sellerId)).toEqual({
      sellerId: noTerms.sellerId,
      payableMinor: 5000,
      reasons: ['terms_not_accepted'],
    });
    expect(detail.find((d) => d.sellerId === small.sellerId)).toBeUndefined();
    expect(run.skipped).toBe(detail.length);
  });

  it('the pause switch stops the run; after resume the same week pays (PO-D9)', async () => {
    const { week, now } = await nextWeek();
    const a = await seller({ availableMinor: 2000n });
    const g = fakeGateway(1_000_000n);
    await prisma.payoutControl.update({
      where: { id: 1 },
      data: { paused: true, pausedReason: 'itest' },
    });
    try {
      const paused = await runPayoutWeek({ prisma, gateway: g.gateway, week, now });
      expect(paused.status).toBe('paused');
      expect(g.creates).toHaveLength(0);
      expect((await prisma.payoutRun.findUniqueOrThrow({ where: { week } })).status).toBe('paused');
      const retry = await retryFailedPayouts({ prisma, gateway: g.gateway, week, now });
      expect(retry.status).toBe('paused');
    } finally {
      await prisma.payoutControl.update({
        where: { id: 1 },
        data: { paused: false, pausedReason: null },
      });
    }
    const resumed = await runPayoutWeek({ prisma, gateway: g.gateway, week, now });
    expect(resumed.status).toBe('done');
    expect(resumed.sent.some((s) => s.sellerId === a.sellerId)).toBe(true);
  });

  it('platform balance too low: row failed, then "Retry failed" pays it with the same key (PO-D7, PO-T16)', async () => {
    const { week, now } = await nextWeek();
    const a = await seller({ availableMinor: 4000n });
    const g = fakeGateway(0n);

    const res = await runPayoutWeek({ prisma, gateway: g.gateway, week, now });
    expect(res.failed.find((f) => f.sellerId === a.sellerId)?.failureCode).toBe(
      'platform_balance_low',
    );
    const [row] = await rowsOf(a.sellerId);
    expect(row).toMatchObject({
      status: 'failed',
      failureCode: 'platform_balance_low',
      amountMinor: 4000n,
    });
    expect(g.creates.filter((c) => c.sellerPayoutId === row?.id)).toHaveLength(0);
    // The promised amount is not offered twice.
    const state = await prisma.$transaction((tx) => loadSellerPayoutState(tx, a.sellerId, now));
    expect(state && payoutEligibility(state.eligibility).payableMinor).toBe(0n);

    g.state.balance = 1_000_000n;
    const retry = await retryFailedPayouts({ prisma, gateway: g.gateway, week, now });
    expect(retry.sent.find((s) => s.sellerId === a.sellerId)?.amountMinor).toBe(4000n);
    const calls = g.creates.filter((c) => c.sellerPayoutId === row?.id);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.idempotencyKey).toBe(`payout:${row?.id}`);
    expect((await rowsOf(a.sellerId))[0]?.status).toBe('sent');
    expect((await prisma.payoutRun.findUniqueOrThrow({ where: { week } })).failed).toBe(0);
  });

  it('a Stripe error fails the row with its code; the next run retries it with the same key and pays nothing twice', async () => {
    const w1 = await nextWeek();
    const a = await seller({ availableMinor: 2500n });
    const g = fakeGateway(1_000_000n);
    g.state.fail = stripeError('account_invalid');

    const res = await runPayoutWeek({ prisma, gateway: g.gateway, week: w1.week, now: w1.now });
    expect(res.failed.find((f) => f.sellerId === a.sellerId)?.failureCode).toBe('account_invalid');
    const [row] = await rowsOf(a.sellerId);
    expect(row?.status).toBe('failed');

    g.state.fail = null;
    const w2 = await nextWeek();
    const next = await runPayoutWeek({ prisma, gateway: g.gateway, week: w2.week, now: w2.now });
    const mine = next.sent.filter((s) => s.sellerId === a.sellerId);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.payoutId).toBe(row?.id);
    const calls = g.creates.filter((c) => c.sellerPayoutId === row?.id);
    expect(calls.map((c) => c.idempotencyKey)).toEqual([`payout:${row?.id}`, `payout:${row?.id}`]);
    expect(await rowsOf(a.sellerId)).toHaveLength(1);
    expect((await sellerPayoutBalances(prisma, a.sellerId)).availableMinor).toBe(0n);
  });

  it('a retry after a refund sends only what the balance still covers, under a new key (RV-65)', async () => {
    const { week, now } = await nextWeek();
    const a = await seller({ availableMinor: 4000n });
    const b = await seller({ availableMinor: 4000n });
    const g = fakeGateway(0n);
    await runPayoutWeek({ prisma, gateway: g.gateway, week, now });
    // Refunds after the row was written: the sellers now owe part of what was promised.
    await owe(a.sellerId, 1500n, now);
    await owe(b.sellerId, 3500n, now);

    g.state.balance = 1_000_000n;
    const retry = await retryFailedPayouts({ prisma, gateway: g.gateway, week, now });
    expect(retry.sent.find((s) => s.sellerId === a.sellerId)?.amountMinor).toBe(2500n);
    const [row] = await rowsOf(a.sellerId);
    expect(row).toMatchObject({ status: 'sent', amountMinor: 2500n });
    const calls = g.creates.filter((c) => c.sellerPayoutId === row?.id);
    expect(calls.map((c) => [c.amountMinor, c.idempotencyKey])).toEqual([
      [2500n, `payout:${row?.id}:2500`],
    ]);
    expect((await sellerPayoutBalances(prisma, a.sellerId)).payableMinor).toBe(0n);

    // $5 left is under the minimum: nothing is sent, the row waits.
    expect(retry.sent.some((s) => s.sellerId === b.sellerId)).toBe(false);
    expect(retry.skipped.find((s) => s.sellerId === b.sellerId)?.reasons).toEqual([
      'below_minimum',
    ]);
    expect((await rowsOf(b.sellerId))[0]).toMatchObject({ status: 'failed', amountMinor: 4000n });
  });

  it('a crash after Stripe (row still pending) is repaired from the transfer group, without a new transfer', async () => {
    const { week, now } = await nextWeek();
    const a = await seller({ availableMinor: 1800n });
    const g = fakeGateway(1_000_000n);
    const payoutId = randomUUID();
    const crashedRef = `tr_crashed_${randomUUID().slice(0, 8)}`;
    await prisma.sellerPayout.create({
      data: {
        id: payoutId,
        sellerId: a.sellerId,
        method: 'stripe_transfer',
        amountMinor: 1800n,
        status: 'pending',
        idempotencyKey: `payout:${payoutId}`,
      },
    });
    g.byGroup.set(payoutId, { id: crashedRef, amountMinor: 1800n });

    const res = await runPayoutWeek({ prisma, gateway: g.gateway, week, now });
    expect(res.sent.find((s) => s.payoutId === payoutId)?.transferRef).toBe(crashedRef);
    expect(g.creates.filter((c) => c.sellerPayoutId === payoutId)).toHaveLength(0);
    expect(await rowsOf(a.sellerId)).toHaveLength(1);
    expect((await sellerPayoutBalances(prisma, a.sellerId)).availableMinor).toBe(0n);
  });

  it('a reversed transfer gives the money back once per reversal; the row is reversed when all of it is (PO-T6)', async () => {
    const { week, now } = await nextWeek();
    const a = await seller({ availableMinor: 3000n });
    const g = fakeGateway(1_000_000n);
    const res = await runPayoutWeek({ prisma, gateway: g.gateway, week, now });
    const sent = res.sent.find((s) => s.sellerId === a.sellerId);
    const transferRef = sent?.transferRef ?? '';
    const firstReversal = `trr_itest_${randomUUID().slice(0, 8)}`;
    const apply = (reversals: Array<{ id: string; amountMinor: bigint }>, reversed: bigint) =>
      prisma.$transaction((tx) =>
        applyTransferReversals(
          tx,
          { transferRef, transferAmountMinor: 3000n, amountReversedMinor: reversed, reversals },
          now,
        ),
      );

    const part = await apply([{ id: firstReversal, amountMinor: 1000n }], 1000n);
    expect(part).toMatchObject({ journalsPosted: 1, fullyReversed: false });
    expect((await rowsOf(a.sellerId))[0]?.status).toBe('sent');
    const full = await apply(
      [
        { id: firstReversal, amountMinor: 1000n },
        { id: `trr_itest_${randomUUID().slice(0, 6)}`, amountMinor: 2000n },
      ],
      3000n,
    );
    expect(full).toMatchObject({ journalsPosted: 1, fullyReversed: true });
    expect((await rowsOf(a.sellerId))[0]?.status).toBe('reversed');
    expect((await sellerPayoutBalances(prisma, a.sellerId)).availableMinor).toBe(3000n);

    const unknown = await prisma.$transaction((tx) =>
      applyTransferReversals(
        tx,
        {
          transferRef: 'tr_not_ours',
          transferAmountMinor: 1n,
          amountReversedMinor: 1n,
          reversals: [],
        },
        now,
      ),
    );
    expect(unknown.payoutId).toBeNull();
  });

  it('a bank change holds payouts for 72 h (PO-T21); a top-up posts one journal (PO-T8)', async () => {
    const { now } = await nextWeek();
    const a = await seller({ availableMinor: 5000n });
    const s = await prisma.seller.findUniqueOrThrow({ where: { id: a.sellerId } });
    const id = await prisma.$transaction((tx) =>
      markBankChanged(tx, s.stripeAccountRef ?? '', now),
    );
    expect(id).toBe(a.sellerId);
    const state = await prisma.$transaction((tx) => loadSellerPayoutState(tx, a.sellerId, now));
    expect(state && payoutEligibility(state.eligibility).reasons).toEqual([
      'bank_changed_recently',
    ]);
    const later = new Date(now.getTime() + 73 * 3_600_000);
    const state2 = await prisma.$transaction((tx) => loadSellerPayoutState(tx, a.sellerId, later));
    expect(state2 && payoutEligibility(state2.eligibility).eligible).toBe(true);
    expect(await prisma.$transaction((tx) => markBankChanged(tx, 'acct_nobody', now))).toBeNull();

    const ref = `tu_itest_${randomUUID().slice(0, 8)}`;
    expect(await prisma.$transaction((tx) => postStripeTopup(tx, ref, 10000n))).toBe(true);
    expect(await prisma.$transaction((tx) => postStripeTopup(tx, ref, 10000n))).toBe(false);
  });
});

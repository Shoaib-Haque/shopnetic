import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import {
  ledgerAccounts,
  postJournal,
  StripePaymentProvider,
  stripeRefUuid,
  type StripeClient,
} from '@shopnetic/payments';
import { runStripeReconcile } from '../payments/stripe-reconcile.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

describe.skipIf(!runDb)('reconciliation of payouts (plan/45 PO-T23, integration)', () => {
  const prisma = getPrismaClient();

  it('matches our transfer and its reversal, flags an unknown transfer, posts a top-up once', async () => {
    // A day before 2026 that no other run or issue used: other specs delete run rows, so the
    // issues table is the lasting record of the days taken.
    const before2026 = { day: { lt: new Date('2026-01-01T00:00:00Z') } };
    const [runMin, issueMin] = await Promise.all([
      prisma.reconciliationRun.aggregate({ _min: { day: true }, where: before2026 }),
      prisma.reconciliationIssue.aggregate({ _min: { day: true }, where: before2026 }),
    ]);
    const earliest = Math.min(
      runMin._min.day?.getTime() ?? Date.UTC(2026, 0, 1),
      issueMin._min.day?.getTime() ?? Date.UTC(2026, 0, 1),
    );
    const day = new Date(earliest - 86_400_000);
    const dayStr = day.toISOString().slice(0, 10);
    const created = Math.floor(day.getTime() / 1000) + 3600;
    const stamp = randomUUID().slice(0, 8);
    const sellerId = randomUUID();
    const payoutId = randomUUID();
    const transferRef = `tr_rc_${stamp}`;
    const reversalRef = `trr_rc_${stamp}`;
    const topupRef = `tu_rc_${stamp}`;
    const unknownRef = `tr_rc_unknown_${stamp}`;

    await prisma.sellerPayout.create({
      data: {
        id: payoutId,
        sellerId,
        method: 'stripe_transfer',
        amountMinor: 3120n,
        status: 'sent',
        stripeTransferRef: transferRef,
        idempotencyKey: `payout:${payoutId}`,
      },
    });
    await prisma.$transaction((tx) =>
      postJournal(tx, {
        type: 'payout_transfer_reversal',
        refType: 'payout_reversal',
        refId: stripeRefUuid(reversalRef),
        lines: [
          { account: ledgerAccounts.gatewayClearing, debitMinor: 1000n, creditMinor: 0n },
          { account: ledgerAccounts.sellerAvailable(sellerId), debitMinor: 0n, creditMinor: 1000n },
        ],
      }),
    );

    const bt = (id: string, type: string, source: string, amount: number) =>
      ({ id, type, source, amount, fee: 0, currency: 'usd', created }) as Stripe.BalanceTransaction;
    const listTxs = vi.fn(async () => [
      bt(`txn_a_${stamp}`, 'transfer', transferRef, -3120),
      bt(`txn_b_${stamp}`, 'transfer_refund', reversalRef, 1000),
      bt(`txn_c_${stamp}`, 'topup', topupRef, 50000),
      bt(`txn_d_${stamp}`, 'transfer', unknownRef, -700),
    ]);
    const client: StripeClient = {
      customers: { create: vi.fn(), del: vi.fn() },
      paymentMethods: { attach: vi.fn(), detach: vi.fn() },
      paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
      refunds: { create: vi.fn(), retrieve: vi.fn() },
      balanceTransactions: { list: listTxs as never },
    };
    const stripeProvider = new StripePaymentProvider(client);

    const run1 = await runStripeReconcile({ prisma, stripeProvider, day: dayStr });
    expect(run1.matched).toBe(3);
    expect(run1.issuesNew).toBe(1);
    const issues = await prisma.reconciliationIssue.findMany({ where: { day } });
    expect(issues.map((i) => [i.kind, i.providerRef])).toEqual([['missing_here', unknownRef]]);
    const topups = await prisma.ledgerJournal.findMany({
      where: { type: 'stripe_topup', refId: stripeRefUuid(topupRef) },
    });
    expect(topups).toHaveLength(1);
    expect(topups[0]?.description).toBe(`Stripe top-up ${topupRef}`);

    // Run the day again: no second top-up, no new issue.
    const run2 = await runStripeReconcile({ prisma, stripeProvider, day: dayStr });
    expect(run2.issuesNew).toBe(0);
    expect(
      await prisma.ledgerJournal.count({
        where: { type: 'stripe_topup', refId: stripeRefUuid(topupRef) },
      }),
    ).toBe(1);

    // An old `ok` run widens the S5 catch-up window of other specs; leave none behind.
    await prisma.reconciliationRun.deleteMany({ where: { day } });
  });
});

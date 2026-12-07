import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type Prisma } from '@shopnetic/db';
import type { NotificationDispatchJob } from '@shopnetic/events';
import { ledgerAccounts, postJournal, sellerPayoutBalances } from '@shopnetic/payments';
import { processStripeEvent } from '../payments/stripe-events-processor.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

describe.skipIf(!runDb)('payout Stripe events (plan/45 PO-T21, PO-T22, integration)', () => {
  const prisma = getPrismaClient();
  const now = new Date('2027-02-01T10:00:00Z');

  async function sellerWithSentPayout(amount: bigint) {
    const stamp = randomUUID().slice(0, 8);
    const account = await prisma.account.create({
      data: { email: `pe-${stamp}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    const acct = `acct_pe_${stamp}`;
    const seller = await prisma.seller.create({
      data: {
        accountId: account.id,
        legalName: `PE ${stamp}`,
        country: 'US',
        status: 'approved',
        stripeAccountRef: acct,
        stripePayoutsEnabled: true,
      },
    });
    // A payout already sent: available went to 0 through the transfer journal.
    const payoutId = randomUUID();
    const transferRef = `tr_pe_${stamp}`;
    await prisma.$transaction(async (tx) => {
      await postJournal(tx, {
        type: 'release',
        refType: 'sub_order',
        refId: randomUUID(),
        lines: [
          { account: ledgerAccounts.escrow(seller.id), debitMinor: amount, creditMinor: 0n },
          {
            account: ledgerAccounts.sellerAvailable(seller.id),
            debitMinor: 0n,
            creditMinor: amount,
          },
        ],
      });
      await tx.sellerPayout.create({
        data: {
          id: payoutId,
          sellerId: seller.id,
          method: 'stripe_transfer',
          amountMinor: amount,
          status: 'sent',
          stripeTransferRef: transferRef,
          idempotencyKey: `payout:${payoutId}`,
        },
      });
      await postJournal(tx, {
        type: 'payout_transfer',
        refType: 'seller_payout',
        refId: payoutId,
        lines: [
          {
            account: ledgerAccounts.sellerAvailable(seller.id),
            debitMinor: amount,
            creditMinor: 0n,
          },
          { account: ledgerAccounts.gatewayClearing, debitMinor: 0n, creditMinor: amount },
        ],
      });
    });
    return { sellerId: seller.id, accountId: account.id, acct, payoutId, transferRef };
  }

  async function event(type: string, object: Prisma.InputJsonObject, accountRef?: string) {
    const ev = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_pe_${randomUUID().slice(0, 12)}`,
        type,
        livemode: false,
        ...(accountRef ? { accountRef } : {}),
        payload: { id: 'evt', data: { object } },
      },
    });
    return ev;
  }

  it('transfer.reversed (payload only, no Stripe client): money back to available, row reversed, replay posts nothing', async () => {
    const s = await sellerWithSentPayout(3000n);
    const object = {
      id: s.transferRef,
      amount: 3000,
      amount_reversed: 3000,
      reversals: { data: [{ id: `trr_pe_${randomUUID().slice(0, 8)}`, amount: 3000 }] },
    };
    const ev = await event('transfer.reversed', object);
    await processStripeEvent({ prisma, providerEventId: ev.id, now });

    expect((await sellerPayoutBalances(prisma, s.sellerId)).availableMinor).toBe(3000n);
    expect(
      (await prisma.sellerPayout.findUniqueOrThrow({ where: { id: s.payoutId } })).status,
    ).toBe('reversed');
    const done = await prisma.providerEvent.findUniqueOrThrow({ where: { id: ev.id } });
    expect(done.processedAt).not.toBeNull();
    expect(done.error).toBeNull();

    const replay = await event('transfer.reversed', object);
    await processStripeEvent({ prisma, providerEventId: replay.id, now });
    expect((await sellerPayoutBalances(prisma, s.sellerId)).availableMinor).toBe(3000n);
  });

  it('transfer.reversed for a transfer that is not a payout is marked processed with a note', async () => {
    const ev = await event('transfer.reversed', {
      id: 'tr_probe_unknown',
      amount: 100,
      amount_reversed: 100,
      reversals: { data: [{ id: 'trr_probe_unknown', amount: 100 }] },
    });
    await processStripeEvent({ prisma, providerEventId: ev.id, now });
    const done = await prisma.providerEvent.findUniqueOrThrow({ where: { id: ev.id } });
    expect(done.processedAt).not.toBeNull();
    expect(done.error).toBe('transfer is not a seller payout');
  });

  it('account.external_account.updated sets bank_changed_at for that seller only', async () => {
    const s = await sellerWithSentPayout(1000n);
    const ev = await event('account.external_account.updated', { id: 'ba_1' }, s.acct);
    await processStripeEvent({ prisma, providerEventId: ev.id, now });
    const setting = await prisma.sellerPayoutSetting.findUniqueOrThrow({
      where: { sellerId: s.sellerId },
    });
    expect(setting.bankChangedAt?.toISOString()).toBe(now.toISOString());

    const other = await event('account.external_account.created', { id: 'ba_2' }, 'acct_nobody');
    await processStripeEvent({ prisma, providerEventId: other.id, now });
    expect((await prisma.providerEvent.findUniqueOrThrow({ where: { id: other.id } })).error).toBe(
      'no seller for this Stripe account',
    );
  });

  it('payout.failed on a connected account sends the seller one "bank payout failed" notification', async () => {
    const s = await sellerWithSentPayout(1000n);
    const dispatch = vi.fn(async (_job: NotificationDispatchJob) => undefined);
    const ev = await event('payout.failed', { id: 'po_1', failure_code: 'account_closed' }, s.acct);
    await processStripeEvent({
      prisma,
      providerEventId: ev.id,
      now,
      dispatch,
      sellerWebUrl: 'https://seller.test',
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
    const job = dispatch.mock.calls[0]?.[0];
    expect(job).toMatchObject({
      eventId: `bank_payout_failed:${ev.eventRef}`,
      eventKey: 'seller.bank_payout_failed',
      accountIds: [s.accountId],
    });
    expect(job?.payload['balanceLink']).toBe('https://seller.test/en/balance');
  });
});

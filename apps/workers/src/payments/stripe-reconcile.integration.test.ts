import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { REALTIME_GATEWAY_CHANNEL, realtimeGatewayEventSchema } from '@shopnetic/contracts';
import { PrismaClient } from '@shopnetic/db';
import { StripePaymentProvider, type StripeClient } from '@shopnetic/payments';
import Stripe from 'stripe';
import { runStripeReconcile, runStripeReconcileCatchup } from './stripe-reconcile.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('runStripeReconcile (S5 integration)', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('posts missing fees once, handles midnight fallback, upserts issues idempotently, and never reopens resolved issues', async () => {
    const dayStr = '2026-11-15';
    const dayStart = new Date(`${dayStr}T00:00:00.000Z`);
    const dayMid = new Date(`${dayStr}T12:00:00.000Z`);
    const dayEndMinus1s = new Date(`${dayStr}T23:59:59.000Z`);

    // Ensure clean state for this test day if re-run against the same scratch DB
    await prisma.reconciliationIssue.deleteMany({ where: { day: dayStart } });
    await prisma.paymentCapture.deleteMany({
      where: { succeededAt: { gte: dayStart, lte: dayEndMinus1s } },
    });

    const buyerId = randomUUID();
    const sellerAcctId = randomUUID();
    const sellerId = randomUUID();
    const orderId = randomUUID();
    const sub1Id = randomUUID();
    const sub2Id = randomUUID();
    const sub3Id = randomUUID();
    const subFakeId = randomUUID();

    await prisma.account.createMany({
      data: [
        {
          id: buyerId,
          email: `s5-buyer-${buyerId.slice(0, 8)}@shopnetic.test`,
          plane: 'marketplace',
          status: 'active',
        },
        {
          id: sellerAcctId,
          email: `s5-seller-${sellerAcctId.slice(0, 8)}@shopnetic.test`,
          plane: 'marketplace',
          status: 'active',
        },
      ],
    });
    await prisma.seller.create({
      data: {
        id: sellerId,
        accountId: sellerAcctId,
        legalName: 'S5 Recon Seller',
        type: 'business',
        country: 'US',
        status: 'approved',
      },
    });
    await prisma.order.create({
      data: {
        id: orderId,
        orderNumber: `SN-S5-${orderId.slice(0, 8)}`,
        accountId: buyerId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        status: 'delivered',
        paymentMethodType: 'card',
        shippingAddress: {
          fullName: 'Buyer',
          phone: '+15550100',
          line1: '1 Main',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
        currency: 'USD',
        itemsSubtotalMinor: 6000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 6000n,
      },
    });
    const shipBy = new Date(dayMid.getTime() + 2 * 86_400_000);
    await prisma.subOrder.createMany({
      data: [
        {
          id: sub1Id,
          orderId,
          sellerId,
          sellerNameSnapshot: 'S5 Recon Seller',
          status: 'picked_up',
          itemsSubtotalMinor: 2000n,
          shippingMinor: 0n,
          taxMinor: 0n,
          totalMinor: 2000n,
          commissionBps: 1000,
          commissionMinor: 200n,
          shipBy,
        },
        {
          id: sub2Id,
          orderId,
          sellerId,
          sellerNameSnapshot: 'S5 Recon Seller',
          status: 'picked_up',
          itemsSubtotalMinor: 1500n,
          shippingMinor: 0n,
          taxMinor: 0n,
          totalMinor: 1500n,
          commissionBps: 1000,
          commissionMinor: 150n,
          shipBy,
        },
        {
          id: sub3Id,
          orderId,
          sellerId,
          sellerNameSnapshot: 'S5 Recon Seller',
          status: 'picked_up',
          itemsSubtotalMinor: 1500n,
          shippingMinor: 0n,
          taxMinor: 0n,
          totalMinor: 1500n,
          commissionBps: 1000,
          commissionMinor: 150n,
          shipBy,
        },
        {
          id: subFakeId,
          orderId,
          sellerId,
          sellerNameSnapshot: 'S5 Recon Seller',
          status: 'picked_up',
          itemsSubtotalMinor: 1000n,
          shippingMinor: 0n,
          taxMinor: 0n,
          totalMinor: 1000n,
          commissionBps: 1000,
          commissionMinor: 100n,
          shipBy,
        },
      ],
    });

    const authStripe1 = randomUUID();
    const authStripe2 = randomUUID();
    const authStripe3 = randomUUID();
    const authFake = randomUUID();
    await prisma.paymentAuthorization.createMany({
      data: [
        {
          id: authStripe1,
          subOrderId: sub1Id,
          provider: 'stripe',
          providerRef: `pi_s5_1_${sub1Id.slice(0, 6)}`,
          amountMinor: 2000n,
          status: 'captured',
        },
        {
          id: authStripe2,
          subOrderId: sub2Id,
          provider: 'stripe',
          providerRef: `pi_s5_2_${sub2Id.slice(0, 6)}`,
          amountMinor: 1500n,
          status: 'captured',
        },
        {
          id: authStripe3,
          subOrderId: sub3Id,
          provider: 'stripe',
          providerRef: `pi_s5_3_${sub3Id.slice(0, 6)}`,
          amountMinor: 1500n,
          status: 'captured',
        },
        {
          id: authFake,
          subOrderId: subFakeId,
          provider: 'fake',
          providerRef: `fake_auth_${subFakeId.slice(0, 6)}`,
          amountMinor: 1000n,
          status: 'captured',
        },
      ],
    });

    const ch1 = `ch_s5_1_${sub1Id.slice(0, 8)}`;
    const ch2 = `ch_s5_2_${sub2Id.slice(0, 8)}`;
    const ch3Midnight = `ch_s5_mid_${sub3Id.slice(0, 8)}`;
    const chFake = `ch_fake_${subFakeId.slice(0, 8)}`;

    const cap1 = await prisma.paymentCapture.create({
      data: {
        subOrderId: sub1Id,
        authorizationId: authStripe1,
        amountMinor: 2000n,
        status: 'succeeded',
        succeededAt: dayMid,
        providerRef: `pi_s5_1_${sub1Id.slice(0, 6)}`,
        chargeRef: ch1,
        feeMinor: null, // missing fee -> backfilled once
        idempotencyKey: `cap:${sub1Id}`,
      },
    });
    const cap2 = await prisma.paymentCapture.create({
      data: {
        subOrderId: sub2Id,
        authorizationId: authStripe2,
        amountMinor: 1500n,
        status: 'succeeded',
        succeededAt: dayMid,
        providerRef: `pi_s5_2_${sub2Id.slice(0, 6)}`,
        chargeRef: ch2,
        feeMinor: 74n, // amount mismatch (Stripe says 1400n)
        idempotencyKey: `cap:${sub2Id}`,
      },
    });
    await prisma.paymentCapture.create({
      data: {
        subOrderId: sub3Id,
        authorizationId: authStripe3,
        amountMinor: 1500n,
        status: 'succeeded',
        succeededAt: dayEndMinus1s,
        providerRef: `pi_s5_3_${sub3Id.slice(0, 6)}`,
        chargeRef: ch3Midnight,
        feeMinor: 74n,
        idempotencyKey: `cap:${sub3Id}`,
      },
    });
    await prisma.paymentCapture.create({
      data: {
        subOrderId: subFakeId,
        authorizationId: authFake,
        amountMinor: 1000n,
        status: 'succeeded',
        succeededAt: dayMid,
        providerRef: `fake_cap_${subFakeId.slice(0, 6)}`,
        chargeRef: chFake,
        feeMinor: 50n,
        idempotencyKey: `cap:${subFakeId}`,
      },
    });

    const reOnlyStripe = `re_s5_only_${randomUUID().slice(0, 8)}`;
    const listTxs = vi.fn(async () => [
      {
        id: 'txn_1',
        type: 'charge',
        source: ch1,
        amount: 2000,
        fee: 88,
        currency: 'usd',
        created: 1700000000,
      },
      {
        id: 'txn_2',
        type: 'charge',
        source: ch2,
        amount: 1400,
        fee: 74,
        currency: 'usd',
        created: 1700000100,
      },
      {
        id: 'txn_3',
        type: 'refund',
        source: reOnlyStripe,
        amount: -450,
        fee: 0,
        currency: 'usd',
        created: 1700000200,
      },
      {
        id: 'txn_4',
        type: 'payout',
        source: 'po_ignore',
        amount: -5000,
        fee: 0,
        currency: 'usd',
        created: 1700000300,
      },
    ]);
    const retrieveCharge = vi.fn(async (id: string) => {
      if (id === ch3Midnight) {
        return {
          id: ch3Midnight,
          paid: true,
          amount: 1500,
          balance_transaction: { fee: 74 },
        };
      }
      throw new Error(`unexpected retrieveCharge(${id})`);
    });

    const client: StripeClient = {
      customers: { create: vi.fn(), del: vi.fn() },
      paymentMethods: { attach: vi.fn(), detach: vi.fn() },
      paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
      refunds: { create: vi.fn(), retrieve: vi.fn() },
      charges: { retrieve: retrieveCharge as never },
      balanceTransactions: { list: listTxs as never },
    };
    const stripeProvider = new StripePaymentProvider(client);
    const publish = vi.fn(async (_channel: string, _message: string) => 1);
    const pubRedis = { publish };

    const run1 = await runStripeReconcile({
      prisma,
      stripeProvider,
      day: dayStr,
      pubRedis,
    });
    expect(run1.transactionsRead).toBe(4);
    expect(run1.matched).toBe(3); // ch1, ch2, ch3Midnight
    expect(run1.feesPosted).toBe(1);
    expect(run1.issuesNew).toBe(2); // amount_mismatch(cap2) + missing_here(reOnlyStripe)
    expect(run1.issuesExisting).toBe(0);
    expect(publish).toHaveBeenCalledTimes(1);
    const firstCall = publish.mock.calls[0];
    expect(firstCall?.[0]).toBe(REALTIME_GATEWAY_CHANNEL);
    const bellParsed = realtimeGatewayEventSchema.safeParse(JSON.parse(firstCall?.[1] ?? ''));
    expect(bellParsed.success).toBe(true);
    if (bellParsed.success) {
      expect(bellParsed.data).toMatchObject({
        namespace: '/admin',
        room: 'queue:disputes',
        event: 'system.alert',
        data: {
          link: '/payments/reconciliation',
        },
      });
    }

    const updatedCap1 = await prisma.paymentCapture.findUniqueOrThrow({ where: { id: cap1.id } });
    expect(updatedCap1.feeMinor).toBe(88n);
    const feeJournals = await prisma.ledgerJournal.findMany({
      where: { type: 'card_fee', refType: 'capture', refId: cap1.id },
    });
    expect(feeJournals).toHaveLength(1);

    const issuesAfter1 = await prisma.reconciliationIssue.findMany({
      where: { day: dayStart },
      orderBy: { kind: 'asc' },
    });
    expect(issuesAfter1.map((i) => i.kind)).toEqual(['missing_here', 'amount_mismatch']);

    // Resolve one issue and re-run the same day
    const mismatchIssue = issuesAfter1.find((i) => i.ourRef === cap2.id)!;
    const resolvedAt = new Date();
    await prisma.reconciliationIssue.update({
      where: { id: mismatchIssue.id },
      data: { resolvedAt, note: 'Checked with Stripe' },
    });

    const run2 = await runStripeReconcile({
      prisma,
      stripeProvider,
      day: dayStr,
      pubRedis,
    });
    expect(run2.feesPosted).toBe(0);
    expect(run2.issuesNew).toBe(0);
    expect(run2.issuesExisting).toBe(2);
    expect(publish).toHaveBeenCalledTimes(1); // no second bell when issuesNew === 0

    const feeJournalsAfter2 = await prisma.ledgerJournal.findMany({
      where: { type: 'card_fee', refType: 'capture', refId: cap1.id },
    });
    expect(feeJournalsAfter2).toHaveLength(1);

    const mismatchAfter2 = await prisma.reconciliationIssue.findUniqueOrThrow({
      where: { id: mismatchIssue.id },
    });
    expect(mismatchAfter2.resolvedAt?.getTime()).toBe(resolvedAt.getTime());
  });

  it('catches up missed days (D-3 -> D-2, D-1), retries failed days, serializes parallel runs, handles empty table, and caps at 7 days (S5-fix2 M2)', async () => {
    const now = new Date('2026-11-10T04:00:00.000Z'); // yesterday = 2026-11-09
    const clearRuns = () => prisma.reconciliationRun.deleteMany({});
    await clearRuns();

    const makeProvider = (
      impl?: (params: { created: { gte: number; lt: number } }) => Promise<unknown>,
    ) => {
      const daysSeen: string[] = [];
      const listTxs = vi.fn(async (params: { created: { gte: number; lt: number } }) => {
        const day = new Date(params.created.gte * 1000).toISOString().slice(0, 10);
        daysSeen.push(day);
        if (impl) {
          await impl(params);
        }
        return [];
      });
      const client: StripeClient = {
        customers: { create: vi.fn(), del: vi.fn() },
        paymentMethods: { attach: vi.fn(), detach: vi.fn() },
        paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
        refunds: { create: vi.fn(), retrieve: vi.fn() },
        charges: { retrieve: vi.fn() as never },
        balanceTransactions: { list: listTxs as never },
      };
      return { provider: new StripePaymentProvider(client), listTxs, daysSeen };
    };

    // 1. No rows at all -> reconciles only yesterday (2026-11-09)
    {
      const { provider, daysSeen } = makeProvider();
      const res = await runStripeReconcileCatchup({ prisma, stripeProvider: provider, now });
      expect(daysSeen).toEqual(['2026-11-09']);
      expect(res).toHaveLength(1);
      const row = await prisma.reconciliationRun.findUniqueOrThrow({
        where: { day: new Date('2026-11-09T00:00:00.000Z') },
      });
      expect(row.status).toBe('ok');
    }

    // 2. Last ok = D-3 (2026-11-07) -> reconciles D-2 (2026-11-08) then D-1 (2026-11-09) in order
    await clearRuns();
    await prisma.reconciliationRun.create({
      data: { day: new Date('2026-11-07T00:00:00.000Z'), status: 'ok', finishedAt: now },
    });
    {
      const { provider, daysSeen } = makeProvider();
      const res = await runStripeReconcileCatchup({ prisma, stripeProvider: provider, now });
      expect(daysSeen).toEqual(['2026-11-08', '2026-11-09']);
      expect(res.map((r) => r.day)).toEqual(['2026-11-08', '2026-11-09']);
      const rows = await prisma.reconciliationRun.findMany({ orderBy: { day: 'asc' } });
      expect(
        rows.map((r) => ({ day: r.day.toISOString().slice(0, 10), status: r.status })),
      ).toEqual([
        { day: '2026-11-07', status: 'ok' },
        { day: '2026-11-08', status: 'ok' },
        { day: '2026-11-09', status: 'ok' },
      ]);
    }

    // 3. Failed day stays 'failed' and D-1 still runs; next run retries failed day
    await clearRuns();
    await prisma.reconciliationRun.create({
      data: { day: new Date('2026-11-07T00:00:00.000Z'), status: 'ok', finishedAt: now },
    });
    {
      let failNov08 = true;
      const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const { provider, daysSeen } = makeProvider(async (params) => {
        const day = new Date(params.created.gte * 1000).toISOString().slice(0, 10);
        if (day === '2026-11-08' && failNov08) {
          throw new Stripe.errors.StripeAPIError({
            message: 'Temporary Stripe error',
            type: 'api_error',
            code: 'rate_limit',
          });
        }
      });
      await expect(
        runStripeReconcileCatchup({ prisma, stripeProvider: provider, now, logger }),
      ).rejects.toThrow('stripe reconciliation failed for 1 day(s): 2026-11-08');
      expect(daysSeen).toEqual(['2026-11-08', '2026-11-09']);
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ day: '2026-11-08', stripeErrorCode: 'rate_limit' }),
        'stripe reconciliation failed for day',
      );
      const nov08Failed = await prisma.reconciliationRun.findUniqueOrThrow({
        where: { day: new Date('2026-11-08T00:00:00.000Z') },
      });
      expect(nov08Failed.status).toBe('failed');
      expect(nov08Failed.errorCode).toBe('rate_limit');
      const nov09Ok = await prisma.reconciliationRun.findUniqueOrThrow({
        where: { day: new Date('2026-11-09T00:00:00.000Z') },
      });
      expect(nov09Ok.status).toBe('ok');

      // Retry next run -> 2026-11-08 is retried and becomes ok
      failNov08 = false;
      daysSeen.length = 0;
      await runStripeReconcileCatchup({ prisma, stripeProvider: provider, now, logger });
      expect(daysSeen).toEqual(['2026-11-08']);
      const nov08Ok = await prisma.reconciliationRun.findUniqueOrThrow({
        where: { day: new Date('2026-11-08T00:00:00.000Z') },
      });
      expect(nov08Ok.status).toBe('ok');
      expect(nov08Ok.errorCode).toBeNull();
    }

    // 4. Two parallel runs -> each day reconciled once; stale 'running' > 1h is reclaimed
    await clearRuns();
    await prisma.reconciliationRun.create({
      data: { day: new Date('2026-11-08T00:00:00.000Z'), status: 'ok', finishedAt: now },
    });
    {
      const { provider, listTxs } = makeProvider(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
      await Promise.all([
        runStripeReconcileCatchup({ prisma, stripeProvider: provider, now }),
        runStripeReconcileCatchup({ prisma, stripeProvider: provider, now }),
      ]);
      expect(listTxs).toHaveBeenCalledTimes(1);

      // Stale 'running' (> 1 h old) is reclaimed
      await prisma.reconciliationRun.update({
        where: { day: new Date('2026-11-09T00:00:00.000Z') },
        data: {
          status: 'running',
          startedAt: new Date(now.getTime() - 2 * 3_600_000),
          finishedAt: null,
        },
      });
      await runStripeReconcileCatchup({ prisma, stripeProvider: provider, now });
      expect(listTxs).toHaveBeenCalledTimes(2);
      const reclaimed = await prisma.reconciliationRun.findUniqueOrThrow({
        where: { day: new Date('2026-11-09T00:00:00.000Z') },
      });
      expect(reclaimed.status).toBe('ok');
    }

    // 5. More than 7 missing -> 7 done (oldest first) + warn
    await clearRuns();
    await prisma.reconciliationRun.create({
      data: { day: new Date('2026-10-30T00:00:00.000Z'), status: 'ok', finishedAt: now },
    });
    {
      const { provider, daysSeen } = makeProvider();
      const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      await runStripeReconcileCatchup({ prisma, stripeProvider: provider, now, logger });
      expect(daysSeen).toEqual([
        '2026-10-31',
        '2026-11-01',
        '2026-11-02',
        '2026-11-03',
        '2026-11-04',
        '2026-11-05',
        '2026-11-06',
      ]);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith({ missingDays: 10, cap: 7 }, expect.any(String));
    }

    await clearRuns();
  });

  it('refuses today and tomorrow without writing a run row, and catches up missed gaps within the 14-day window bounded by first ok (S5-fix3 M1/L1)', async () => {
    const now = new Date('2026-11-10T10:00:00.000Z'); // today = 2026-11-10, yesterday = 2026-11-09
    const clearRuns = () => prisma.reconciliationRun.deleteMany({});
    await clearRuns();

    const daysSeen: string[] = [];
    const listTxs = vi.fn(async (params: { created: { gte: number; lt: number } }) => {
      daysSeen.push(new Date(params.created.gte * 1000).toISOString().slice(0, 10));
      return [];
    });
    const client: StripeClient = {
      customers: { create: vi.fn(), del: vi.fn() },
      paymentMethods: { attach: vi.fn(), detach: vi.fn() },
      paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
      refunds: { create: vi.fn(), retrieve: vi.fn() },
      charges: { retrieve: vi.fn() as never },
      balanceTransactions: { list: listTxs as never },
    };
    const provider = new StripePaymentProvider(client);

    // M1: today and tomorrow refused before claiming any row
    await expect(
      runStripeReconcile({ prisma, stripeProvider: provider, day: '2026-11-10', now }),
    ).rejects.toThrow('Day 2026-11-10 is not over yet (UTC); pick a past day.');
    await expect(
      runStripeReconcile({ prisma, stripeProvider: provider, day: '2026-11-11', now }),
    ).rejects.toThrow('Day 2026-11-11 is not over yet (UTC); pick a past day.');
    expect(await prisma.reconciliationRun.count()).toBe(0);
    expect(listTxs).not.toHaveBeenCalled();

    // L1: first ok at D-10 (2026-10-31), D-9..D-4 ok, D-3 (2026-11-07) & D-2 (2026-11-08) missing,
    // and D-1 (2026-11-09) already ok (simulating manual --day=D-1).
    // Also days before D-10 and >14 days old (e.g. 2026-10-25, 2026-10-30) must NOT run.
    const okDays = [
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
      '2026-11-03',
      '2026-11-04',
      '2026-11-05',
      '2026-11-06',
      '2026-11-09',
    ];
    await prisma.reconciliationRun.createMany({
      data: okDays.map((d) => ({
        day: new Date(`${d}T00:00:00.000Z`),
        status: 'ok' as const,
        finishedAt: now,
      })),
    });

    await runStripeReconcileCatchup({ prisma, stripeProvider: provider, now });
    expect(daysSeen).toEqual(['2026-11-07', '2026-11-08']);

    await clearRuns();
  });
});

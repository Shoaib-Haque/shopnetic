import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@shopnetic/db';
import { addUtcDays, enumerateUtcDays, formatUtcDay } from '@shopnetic/payments';
import { runReportRollup } from './report-rollup.js';
import { runReportRebuild } from '../scripts/report-rebuild.js';

/** Truncates orders, sellers and accounts: only on a database whose name contains "scratch". */
const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');

describe.skipIf(!scratch)('report-rollup & report-rebuild (integration)', () => {
  const prisma = new PrismaClient();

  beforeAll(async () => {
    await prisma.$connect();
  });

  const testDaysForCleanup = enumerateUtcDays('2026-11-09', '2026-12-20');

  afterAll(async () => {
    const dayDates = testDaysForCleanup.map((b) => b.dayDate);
    const dayIsos = testDaysForCleanup.map((b) => b.dayIso);
    await prisma.$transaction([
      prisma.dailySellerReport.deleteMany({ where: { day: { in: dayDates } } }),
      prisma.dailyProductReport.deleteMany({ where: { day: { in: dayDates } } }),
      prisma.dailyPlatformReport.deleteMany({ where: { day: { in: dayDates } } }),
      prisma.dailySellerMoneyReport.deleteMany({ where: { day: { in: dayDates } } }),
      prisma.dailyOpsReport.deleteMany({ where: { day: { in: dayDates } } }),
      prisma.reportRollupDay.deleteMany({ where: { day: { in: dayDates } } }),
      prisma.reconciliationIssue.deleteMany({
        where: { kind: 'report_ledger_mismatch', ourRef: { in: dayIsos } },
      }),
    ]);
    await prisma.$disconnect();
  });

  it('backfills 40 missing days oldest-first (31 then 9) and supports dry-run + real rebuild', async () => {
    const now = new Date('2026-12-20T12:00:00.000Z');
    const todayIso = formatUtcDay(now); // 2026-12-20
    const yesterdayIso = addUtcDays(todayIso, -1).dayIso; // 2026-12-19
    // 40 missing days before yesterday: 2026-11-09 .. 2026-12-18 (inclusive = 40 days)
    const firstDayIso = addUtcDays(yesterdayIso, -40).dayIso; // 2026-11-09
    const testDayDates = enumerateUtcDays(firstDayIso, todayIso).map((b) => b.dayDate);

    await prisma.$transaction([
      prisma.dailySellerReport.deleteMany({ where: { day: { in: testDayDates } } }),
      prisma.dailyProductReport.deleteMany({ where: { day: { in: testDayDates } } }),
      prisma.dailyPlatformReport.deleteMany({ where: { day: { in: testDayDates } } }),
      prisma.dailySellerMoneyReport.deleteMany({ where: { day: { in: testDayDates } } }),
      prisma.dailyOpsReport.deleteMany({ where: { day: { in: testDayDates } } }),
      prisma.reportRollupDay.deleteMany({ where: { day: { in: testDayDates } } }),
      prisma.reconciliationIssue.deleteMany({
        where: {
          kind: 'report_ledger_mismatch',
          ourRef: { in: enumerateUtcDays(firstDayIso, todayIso).map((b) => b.dayIso) },
        },
      }),
    ]);

    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "payment"."cash_collection",
        "payment"."capture",
        "orders"."order_line",
        "orders"."sub_order",
        "orders"."order",
        "seller"."seller",
        "identity"."account"
      CASCADE
    `);

    const buyerId = randomUUID();
    const sellerAccountId = randomUUID();
    const sellerId = randomUUID();
    await prisma.account.createMany({
      data: [
        { id: buyerId, email: `b-${buyerId}@rp1w.test`, plane: 'marketplace' },
        { id: sellerAccountId, email: `s-${sellerId}@rp1w.test`, plane: 'marketplace' },
      ],
    });
    await prisma.seller.create({
      data: {
        id: sellerId,
        accountId: sellerAccountId,
        legalName: 'Backfill Shop LLC',
        country: 'US',
        status: 'approved',
      },
    });

    const orderId = randomUUID();
    const subId = randomUUID();
    const firstAt = new Date(`${firstDayIso}T10:00:00.000Z`);
    await prisma.order.create({
      data: {
        id: orderId,
        accountId: buyerId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: `o-${orderId}`,
        orderNumber: 'ORD-RP1-BF',
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        discountTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: {},
        placedAt: firstAt,
        subOrders: {
          create: {
            id: subId,
            sellerId,
            sellerNameSnapshot: 'Backfill Shop',
            status: 'picked_up',
            itemsSubtotalMinor: 1000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 1000n,
            commissionBps: 1000,
            commissionMinor: 100n,
            shipBy: firstAt,
          },
        },
      },
    });
    await prisma.paymentCapture.create({
      data: {
        id: randomUUID(),
        subOrderId: subId,
        amountMinor: 1000n,
        feeMinor: 0n,
        currency: 'USD',
        status: 'succeeded',
        idempotencyKey: `cap-${subId}`,
        succeededAt: firstAt,
      },
    });

    // Run 1: today + yesterday (2) + 31 oldest missing = 33
    const run1 = await runReportRollup(prisma, now);
    expect(run1.daysComputed).toBe(33);
    expect(run1.mismatchedDays).toBeGreaterThanOrEqual(1);
    expect(run1.mismatchedMeasures).toBeGreaterThanOrEqual(run1.mismatchedDays);
    // 2026-11-09 .. 2026-12-09 (31 days) + 2026-12-19 + 2026-12-20
    const allAfterRun1 = await prisma.reportRollupDay.findMany({
      orderBy: { day: 'asc' },
      select: { day: true, final: true },
    });
    expect(allAfterRun1).toHaveLength(33);
    expect(formatUtcDay(allAfterRun1[0]!.day)).toBe(firstDayIso);
    expect(formatUtcDay(allAfterRun1[30]!.day)).toBe(addUtcDays(firstDayIso, 30).dayIso);

    // Run 2: today + yesterday (2) + remaining 9 missing = 11
    const run2 = await runReportRollup(prisma, now);
    expect(run2.daysComputed).toBe(11);

    const allDaysExpected = enumerateUtcDays(firstDayIso, todayIso).map((b) => b.dayIso);
    expect(allDaysExpected).toHaveLength(42);
    const allAfterRun2 = await prisma.reportRollupDay.findMany({
      orderBy: { day: 'asc' },
      select: { day: true, final: true },
    });
    expect(allAfterRun2.map((r) => formatUtcDay(r.day))).toEqual(allDaysExpected);

    // Dry-run rebuild does not touch final=true on 2026-11-09
    // Dry-run rebuild does not touch final=true on a quiet finalized day (day+1)
    const quietDayIso = addUtcDays(firstDayIso, 1).dayIso;
    const quietDayDate = new Date(`${quietDayIso}T00:00:00.000Z`);
    const beforeDry = await prisma.reportRollupDay.findUniqueOrThrow({
      where: { day: quietDayDate },
    });
    expect(beforeDry.final).toBe(true);

    const dryLogs = await runReportRebuild(prisma, {
      from: firstDayIso,
      to: quietDayIso,
      dryRun: true,
    });
    expect(dryLogs[0]).toMatchObject({
      day: firstDayIso,
      dryRun: true,
      grossMinor: '1000',
      paidParcels: 1,
    });
    const afterDry = await prisma.reportRollupDay.findUniqueOrThrow({
      where: { day: quietDayDate },
    });
    expect(afterDry.final).toBe(true);

    // Real rebuild clears final and rewrites the row
    await runReportRebuild(prisma, {
      from: quietDayIso,
      to: quietDayIso,
      dryRun: false,
    });
    const afterReal = await prisma.reportRollupDay.findUniqueOrThrow({
      where: { day: quietDayDate },
    });
    expect(afterReal.final).toBe(false);
    expect(afterReal.ledgerOk).toBeNull();
  });
});

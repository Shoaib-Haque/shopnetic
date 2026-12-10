import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  REPORT_CSV_COLUMNS,
  reportRangeQuerySchema,
  sellerMoneyReportSchema,
  sellerProductsReportSchema,
  sellerSalesReportSchema,
} from '@shopnetic/contracts';
import {
  commissionJournal,
  commissionReversalJournal,
  enumerateUtcDays,
  payoutTransferJournal,
  postJournal,
  refundJournal,
  releaseJournal,
  saleJournal,
  sellerPayoutBalances,
} from '@shopnetic/payments';
import { PrismaService } from '../prisma/prisma.service.js';
import { SellerReportsService } from './seller-reports.service.js';

const RUN = process.env.DATABASE_URL ? describe : describe.skip;

RUN('SellerReportsService (plan/30 RP2, integration)', () => {
  const prisma = new PrismaService();
  const service = new SellerReportsService(prisma);

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function cleanDays(days: string[]): Promise<void> {
    const dates = days.map((d) => new Date(`${d}T00:00:00.000Z`));
    await prisma.$transaction([
      prisma.dailySellerReport.deleteMany({ where: { day: { in: dates } } }),
      prisma.dailyProductReport.deleteMany({ where: { day: { in: dates } } }),
      prisma.dailyPlatformReport.deleteMany({ where: { day: { in: dates } } }),
      prisma.dailySellerMoneyReport.deleteMany({ where: { day: { in: dates } } }),
      prisma.dailyOpsReport.deleteMany({ where: { day: { in: dates } } }),
      prisma.reportRollupDay.deleteMany({ where: { day: { in: dates } } }),
    ]);
  }

  it('serves worked example, enforces seller isolation, fills zero buckets, checks lastYear null, and streams matching CSV', async () => {
    const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
    await cleanDays(days);

    const sellerAccountId = randomUUID();
    const otherAccountId = randomUUID();
    const sellerId = randomUUID();
    const otherSellerId = randomUUID();
    await prisma.account.createMany({
      data: [
        { id: sellerAccountId, email: `rp2-s1-${sellerId}@test.local`, plane: 'marketplace' },
        { id: otherAccountId, email: `rp2-s2-${otherSellerId}@test.local`, plane: 'marketplace' },
      ],
    });
    await prisma.seller.createMany({
      data: [
        {
          id: sellerId,
          accountId: sellerAccountId,
          legalName: 'Apex Legal',
          country: 'US',
          status: 'approved',
        },
        {
          id: otherSellerId,
          accountId: otherAccountId,
          legalName: 'Rival Legal',
          country: 'US',
          status: 'approved',
        },
      ],
    });

    const catId = randomUUID();
    const prodA = randomUUID();
    const prodB = randomUUID();
    const varA = randomUUID();
    const varB = randomUUID();
    await prisma.category.create({
      data: { id: catId, slug: `rp2-cat-${catId}`, nameI18n: { en: 'Apparel' } },
    });
    await prisma.product.createMany({
      data: [
        { id: prodA, categoryId: catId, titleI18n: { en: 'Classic Tee' }, slug: `p-${prodA}` },
        { id: prodB, categoryId: catId, titleI18n: { en: 'Canvas Tote' }, slug: `p-${prodB}` },
      ],
    });
    await prisma.variant.createMany({
      data: [
        { id: varA, productId: prodA, skuCode: 'TEE-01', comboSignature: 'a' },
        { id: varB, productId: prodB, skuCode: 'TOTE-01', comboSignature: 'b' },
      ],
    });

    // Mark Dec 1-4 final
    await prisma.reportRollupDay.createMany({
      data: days.map((d) => ({
        day: new Date(`${d}T00:00:00.000Z`),
        computedAt: new Date('2026-12-09T00:00:00.000Z'),
        final: true,
        finalAt: new Date('2026-12-09T00:00:00.000Z'),
        ledgerOk: true,
      })),
    });

    // Seed worked-example daily_seller rows for sellerId + a rival row for otherSellerId
    await prisma.dailySellerReport.createMany({
      data: [
        {
          day: new Date('2026-12-02T00:00:00.000Z'),
          sellerId,
          currency: 'USD',
          paidParcels: 1,
          units: 2,
          placedParcels: 1,
          itemSalesMinor: 4000n,
          shippingChargedMinor: 500n,
          grossSalesMinor: 4500n,
          sellerDiscountMinor: 400n,
          platformDiscountMinor: 0n,
          taxCollectedMinor: 328n,
          buyerPaidMinor: 4428n,
          commissionMinor: 400n,
          refundsCount: 0,
          refundsMinor: 0n,
          refundedWithoutTaxMinor: 0n,
          refundedTaxMinor: 0n,
          refundedUnits: 0,
          netSalesMinor: 4100n,
        },
        {
          day: new Date('2026-12-03T00:00:00.000Z'),
          sellerId,
          currency: 'USD',
          paidParcels: 1,
          units: 1,
          placedParcels: 0,
          itemSalesMinor: 2000n,
          shippingChargedMinor: 500n,
          grossSalesMinor: 2500n,
          sellerDiscountMinor: 0n,
          platformDiscountMinor: 0n,
          taxCollectedMinor: 180n,
          buyerPaidMinor: 2680n,
          commissionMinor: 200n,
          refundsCount: 0,
          refundsMinor: 0n,
          refundedWithoutTaxMinor: 0n,
          refundedTaxMinor: 0n,
          refundedUnits: 0,
          netSalesMinor: 2500n,
        },
        {
          day: new Date('2026-12-04T00:00:00.000Z'),
          sellerId,
          currency: 'USD',
          paidParcels: 0,
          units: 0,
          placedParcels: 0,
          itemSalesMinor: 0n,
          shippingChargedMinor: 0n,
          grossSalesMinor: 0n,
          sellerDiscountMinor: 0n,
          platformDiscountMinor: 0n,
          taxCollectedMinor: 0n,
          buyerPaidMinor: 0n,
          commissionMinor: 0n,
          refundsCount: 1,
          refundsMinor: 4428n,
          refundedWithoutTaxMinor: 4100n,
          refundedTaxMinor: 328n,
          refundedUnits: 2,
          netSalesMinor: -4100n,
        },
        {
          day: new Date('2026-12-02T00:00:00.000Z'),
          sellerId: otherSellerId,
          currency: 'USD',
          paidParcels: 9,
          units: 9,
          placedParcels: 9,
          itemSalesMinor: 99900n,
          shippingChargedMinor: 0n,
          grossSalesMinor: 99900n,
          sellerDiscountMinor: 0n,
          platformDiscountMinor: 0n,
          taxCollectedMinor: 0n,
          buyerPaidMinor: 99900n,
          commissionMinor: 9990n,
          refundsCount: 0,
          refundsMinor: 0n,
          refundedWithoutTaxMinor: 0n,
          refundedTaxMinor: 0n,
          refundedUnits: 0,
          netSalesMinor: 99900n,
        },
      ],
    });

    await prisma.dailyProductReport.createMany({
      data: [
        {
          day: new Date('2026-12-02T00:00:00.000Z'),
          sellerId,
          productId: prodA,
          variantId: varA,
          categoryId: catId,
          currency: 'USD',
          units: 2,
          itemSalesMinor: 4000n,
          refundedUnits: 0,
          refundedItemMinor: 0n,
        },
        {
          day: new Date('2026-12-04T00:00:00.000Z'),
          sellerId,
          productId: prodA,
          variantId: varA,
          categoryId: catId,
          currency: 'USD',
          units: 0,
          itemSalesMinor: 0n,
          refundedUnits: 2,
          refundedItemMinor: 4000n,
        },
        {
          day: new Date('2026-12-03T00:00:00.000Z'),
          sellerId,
          productId: prodB,
          variantId: varB,
          categoryId: catId,
          currency: 'USD',
          units: 1,
          itemSalesMinor: 2000n,
          refundedUnits: 0,
          refundedItemMinor: 0n,
        },
        {
          day: new Date('2026-12-02T00:00:00.000Z'),
          sellerId: otherSellerId,
          productId: prodB,
          variantId: varB,
          categoryId: catId,
          currency: 'USD',
          units: 5,
          itemSalesMinor: 10000n,
          refundedUnits: 0,
          refundedItemMinor: 0n,
        },
      ],
    });

    await prisma.dailySellerMoneyReport.createMany({
      data: [
        {
          day: new Date('2026-12-02T00:00:00.000Z'),
          sellerId,
          currency: 'USD',
          commissionMinor: 400n,
          refundMinor: 0n,
          reserveHoldMinor: 0n,
          reserveReleaseMinor: 0n,
          owedOffsetMinor: 0n,
          payoutTransferMinor: 0n,
          payoutTransferReversalMinor: 0n,
          payoutOutsideMinor: 0n,
          releaseMinor: 4100n,
          commissionReversalMinor: 0n,
          chargebackLostMinor: 0n,
        },
        {
          day: new Date('2026-12-04T00:00:00.000Z'),
          sellerId,
          currency: 'USD',
          commissionMinor: 0n,
          refundMinor: 4428n,
          reserveHoldMinor: 0n,
          reserveReleaseMinor: 0n,
          owedOffsetMinor: 0n,
          payoutTransferMinor: 0n,
          payoutTransferReversalMinor: 0n,
          payoutOutsideMinor: 0n,
          releaseMinor: 0n,
          commissionReversalMinor: 400n,
          chargebackLostMinor: 0n,
        },
      ],
    });

    // Post ledger entries for closing balance verification
    await prisma.$transaction(async (tx) => {
      const subId = randomUUID();
      const post = async (draft: ReturnType<typeof commissionJournal>) => {
        if (draft) await postJournal(tx, draft);
      };
      await post(
        saleJournal(
          { subOrderId: subId, sellerId },
          { itemsMinor: 2000n, shippingMinor: 500n, taxMinor: 180n, totalMinor: 2680n },
        ),
      );
      await post(
        commissionJournal(
          { subOrderId: subId, sellerId },
          { itemsMinor: 2000n, shippingMinor: 500n, taxMinor: 180n, totalMinor: 2680n },
          200n,
        ),
      );
      await post(
        releaseJournal(
          { subOrderId: subId, sellerId },
          { itemsMinor: 2000n, shippingMinor: 500n, taxMinor: 180n, totalMinor: 2680n },
          200n,
        ),
      );
      await post(
        refundJournal(
          { subOrderId: subId, sellerId },
          { itemsMinor: 1000n, shippingMinor: 0n, taxMinor: 0n, totalMinor: 1000n },
          'full',
        ),
      );
      await post(
        commissionReversalJournal(
          { subOrderId: subId, sellerId },
          { itemsMinor: 2000n, shippingMinor: 500n, taxMinor: 180n, totalMinor: 2680n },
          100n,
        ),
      );
      await post(payoutTransferJournal(randomUUID(), sellerId, 500n));
    });

    // 1. Sales report (worked example + zero bucket 2026-12-01 + lastYear null)
    const sales = await service.getSales(sellerId, {
      from: '2026-12-01',
      to: '2026-12-04',
      granularity: 'day',
    });
    expect(sellerSalesReportSchema.safeParse(sales).success).toBe(true);
    expect(sales.meta.provisional).toBe(false);
    expect(sales.series.map((s) => s.bucket)).toEqual(days);
    expect(sales.series[0]?.grossSalesMinor).toBe('0'); // zero bucket Dec 1
    const grossTile = sales.tiles.find((t) => t.key === 'grossSales')!;
    const netTile = sales.tiles.find((t) => t.key === 'netSales')!;
    const refundsTile = sales.tiles.find((t) => t.key === 'refunds')!;
    expect(grossTile.value).toBe('7000');
    expect(netTile.value).toBe('2500');
    expect(refundsTile.value).toBe('4428');
    expect(grossTile.previous).toBeNull();
    expect(grossTile.lastYear).toBeNull();

    // Verify sellerId isolation: caller uses approvedSellerIdOf(actor)
    const resolved = await service.approvedSellerIdOf({
      accountId: sellerAccountId,
      plane: 'marketplace',
      grants: [],
    });
    expect(resolved).toBe(sellerId);

    // 2. Weekly bucket check (Monday-Sunday): 2026-12-01 is Tuesday -> week bucket 2026-11-30
    const weekly = await service.getSales(sellerId, {
      from: '2026-12-01',
      to: '2026-12-04',
      granularity: 'week',
    });
    expect(weekly.series.map((s) => s.bucket)).toEqual(['2026-11-30']);
    expect(weekly.series[0]?.grossSalesMinor).toBe('7000');

    // 3. Products report with cursor pagination (limit: 1) -> sorted by itemSalesMinor DESC
    const p1 = await service.getProducts(sellerId, {
      from: '2026-12-01',
      to: '2026-12-04',
      granularity: 'day',
      limit: 1,
    });
    expect(sellerProductsReportSchema.safeParse(p1).success).toBe(true);
    expect(p1.rows).toHaveLength(1);
    expect(p1.rows[0]?.title).toBe('Classic Tee');
    expect(p1.rows[0]?.itemSalesMinor).toBe('4000');
    expect(p1.rows[0]?.refundedUnits).toBe(2);
    expect(p1.nextCursor).not.toBeNull();

    const p2 = await service.getProducts(sellerId, {
      from: '2026-12-01',
      to: '2026-12-04',
      granularity: 'day',
      limit: 1,
      cursor: p1.nextCursor!,
    });
    expect(p2.rows).toHaveLength(1);
    expect(p2.rows[0]?.title).toBe('Canvas Tote');
    expect(p2.nextCursor).toBeNull();

    // 4. Money report + closing balances
    const money = await service.getMoney(sellerId, {
      from: '2026-12-01',
      to: '2026-12-04',
      granularity: 'day',
    });
    expect(sellerMoneyReportSchema.safeParse(money).success).toBe(true);
    expect(money.tiles.find((t) => t.key === 'commission')?.value).toBe('400');
    expect(money.tiles.find((t) => t.key === 'commissionReversal')?.value).toBe('400');
    // Escrow: 0 (released 2480 -> available 2480; refund 1000 + commRev 100 + payout 500 = 1600 -> available 880? Wait: sale 2680 - comm 200 = 2480 released; refund 1000 debits available? Wait: let's check non-negative/exact)
    const directBalances = await prisma.$transaction((tx) => sellerPayoutBalances(tx, sellerId));
    expect(money.closingBalances).toEqual({
      pendingMinor: directBalances.escrowMinor.toString(),
      availableMinor: directBalances.availableMinor.toString(),
      reserveMinor: directBalances.reserveMinor.toString(),
    });

    // 5. CSV streams match JSON
    let salesCsv = '';
    await service.streamSalesCsv(
      sellerId,
      reportRangeQuerySchema.parse({ from: '2026-12-01', to: '2026-12-04' }),
      (c) => {
        salesCsv += c;
      },
    );
    const salesLines = salesCsv.trim().split('\n');
    expect(salesLines[0]).toBe(REPORT_CSV_COLUMNS.sellerSales.join(','));
    expect(salesLines).toHaveLength(1 + enumerateUtcDays('2026-12-01', '2026-12-04').length);
    expect(salesLines[2]).toContain('45.00'); // Dec 2 gross

    let prodCsv = '';
    await service.streamProductsCsv(
      sellerId,
      reportRangeQuerySchema.parse({ from: '2026-12-01', to: '2026-12-04' }),
      (c) => {
        prodCsv += c;
      },
    );
    expect(prodCsv.trim().split('\n')[0]).toBe(REPORT_CSV_COLUMNS.sellerProducts.join(','));
    expect(prodCsv).toContain('Classic Tee');
    expect(prodCsv).toContain('40.00');

    let moneyCsv = '';
    await service.streamMoneyCsv(
      sellerId,
      reportRangeQuerySchema.parse({ from: '2026-12-01', to: '2026-12-04' }),
      (c) => {
        moneyCsv += c;
      },
    );
    expect(moneyCsv.trim().split('\n')[0]).toBe(REPORT_CSV_COLUMNS.sellerMoney.join(','));
    expect(moneyCsv).toContain('44.28');
  });
});

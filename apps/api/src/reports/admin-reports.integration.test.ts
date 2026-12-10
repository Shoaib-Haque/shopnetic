import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  REPORT_CSV_COLUMNS,
  adminCategoriesReportSchema,
  adminListReportQuerySchema,
  adminMoneyReportSchema,
  adminOperationsReportSchema,
  adminProductsReportSchema,
  adminSalesReportQuerySchema,
  adminSalesReportSchema,
  adminSellersReportSchema,
  reportRangeQuerySchema,
} from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import {
  commissionJournal,
  enumerateUtcDays,
  ledgerAccounts,
  payoutTransferJournal,
  saleJournal,
  type JournalDraft,
} from '@shopnetic/payments';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminReportsService } from './admin-reports.service.js';
import { SellerReportsService } from './seller-reports.service.js';

const RUN = process.env.DATABASE_URL ? describe : describe.skip;

RUN('AdminReportsService (plan/30 RP3, integration)', () => {
  const prisma = new PrismaService();
  const service = new AdminReportsService(prisma);
  const sellerService = new SellerReportsService(prisma);

  const testDays = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04'];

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

  let createdIds: {
    accountIds: string[];
    sellerIds: string[];
    categoryIds: string[];
    productIds: string[];
    variantIds: string[];
    orderIds: string[];
    subOrderIds: string[];
  } | null = null;

  async function cleanCreatedRows(): Promise<void> {
    if (!createdIds) return;
    const ids = createdIds;
    createdIds = null;
    await prisma.$transaction([
      prisma.disputeCase.deleteMany({ where: { orderId: { in: ids.orderIds } } }),
      prisma.misinformationReport.deleteMany({
        where: { reporterAccountId: { in: ids.accountIds } },
      }),
      prisma.productShadowDraft.deleteMany({ where: { productId: { in: ids.productIds } } }),
      prisma.kycDocument.deleteMany({ where: { sellerId: { in: ids.sellerIds } } }),
      prisma.subOrder.deleteMany({ where: { id: { in: ids.subOrderIds } } }),
      prisma.order.deleteMany({ where: { id: { in: ids.orderIds } } }),
      prisma.variant.deleteMany({ where: { id: { in: ids.variantIds } } }),
      prisma.product.deleteMany({ where: { id: { in: ids.productIds } } }),
      prisma.category.deleteMany({ where: { id: { in: ids.categoryIds } } }),
      prisma.shop.deleteMany({ where: { sellerId: { in: ids.sellerIds } } }),
      prisma.seller.deleteMany({ where: { id: { in: ids.sellerIds } } }),
      prisma.account.deleteMany({ where: { id: { in: ids.accountIds } } }),
    ]);
  }

  async function postAt(at: Date, draft: JournalDraft | null): Promise<void> {
    if (!draft) return;
    await prisma.$transaction(async (tx) => {
      for (const l of draft.lines) {
        await tx.$executeRaw`INSERT INTO "ledger"."account" ("id","code","type","owner_type","owner_id")
          VALUES (${randomUUID()}::uuid, ${l.account.code}, ${l.account.type}::"ledger"."LedgerAccountType", ${l.account.ownerType}::"ledger"."LedgerOwnerType", ${l.account.ownerId}::uuid)
          ON CONFLICT ("code") DO NOTHING`;
      }
      const accounts = await tx.ledgerAccount.findMany({
        where: { code: { in: draft.lines.map((l) => l.account.code) } },
      });
      const idOf = new Map(accounts.map((a) => [a.code, a.id]));
      const jId = randomUUID();
      await tx.$executeRaw`INSERT INTO "ledger"."journal" ("id","type","ref_type","ref_id","created_at")
        VALUES (${jId}::uuid, ${draft.type}::"ledger"."LedgerJournalType", ${draft.refType}, ${draft.refId}::uuid, ${at})`;
      for (const l of draft.lines) {
        if (l.debitMinor === 0n && l.creditMinor === 0n) continue;
        await tx.$executeRaw`INSERT INTO "ledger"."entry" ("id","journal_id","account_id","debit_minor","credit_minor","created_at")
          VALUES (${randomUUID()}::uuid, ${jId}::uuid, ${idOf.get(l.account.code)}::uuid, ${l.debitMinor}, ${l.creditMinor}, ${at})`;
      }
    });
  }

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await cleanCreatedRows();
    await cleanDays(testDays);
    await prisma.$disconnect();
  });

  it('aggregates platform, seller, ltree category subtree, products, ops rightNow, money vs ledger, and CSV', async () => {
    await cleanDays(testDays);
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "seller"."kyc_document",
        "catalog"."product_shadow_draft",
        "review"."misinformation_report",
        "review"."dispute_case",
        "orders"."sub_order",
        "orders"."order",
        "catalog"."variant",
        "catalog"."product",
        "catalog"."category",
        "seller"."shop",
        "seller"."seller",
        "identity"."account"
      CASCADE
    `);

    const buyerId = randomUUID();
    const s1Acc = randomUUID();
    const s2Acc = randomUUID();
    const seller1 = randomUUID();
    const seller2 = randomUUID();

    await prisma.account.createMany({
      data: [
        { id: buyerId, email: `rp3-b-${buyerId}@test.local`, plane: 'marketplace' },
        { id: s1Acc, email: `rp3-s1-${seller1}@test.local`, plane: 'marketplace' },
        { id: s2Acc, email: `rp3-s2-${seller2}@test.local`, plane: 'marketplace' },
      ],
    });
    await prisma.seller.createMany({
      data: [
        {
          id: seller1,
          accountId: s1Acc,
          legalName: 'Alpha Legal',
          country: 'US',
          status: 'approved',
        },
        {
          id: seller2,
          accountId: s2Acc,
          legalName: 'Beta Legal LLC',
          country: 'US',
          status: 'approved',
        },
      ],
    });
    await prisma.shop.create({
      data: { sellerId: seller1, slug: `alpha-${seller1}`, displayName: 'Alpha Shop' },
    });

    const rootCat = randomUUID();
    const childCat = randomUUID();
    const rootSlug = `rp3_root_${rootCat.slice(0, 8)}`;
    const childSlug = `rp3_child_${childCat.slice(0, 8)}`;
    await prisma.category.create({
      data: { id: rootCat, slug: rootSlug, nameI18n: { en: 'Electronics' } },
    });
    await prisma.category.create({
      data: { id: childCat, slug: childSlug, nameI18n: { en: 'Phones' }, parentId: rootCat },
    });
    await prisma.$executeRaw(Prisma.sql`
      UPDATE "catalog"."category"
      SET path = CASE
        WHEN id = ${rootCat}::uuid THEN text2ltree(${rootSlug})
        WHEN id = ${childCat}::uuid THEN text2ltree(${`${rootSlug}.${childSlug}`})
      END
      WHERE id IN (${rootCat}::uuid, ${childCat}::uuid)
    `);

    const prod1 = randomUUID();
    const prod2 = randomUUID();
    const var1 = randomUUID();
    const var2 = randomUUID();
    await prisma.product.createMany({
      data: [
        { id: prod1, categoryId: rootCat, titleI18n: { en: 'USB Hub' }, slug: `p-${prod1}` },
        { id: prod2, categoryId: childCat, titleI18n: { en: 'Smart Phone' }, slug: `p-${prod2}` },
      ],
    });
    await prisma.variant.createMany({
      data: [
        { id: var1, productId: prod1, skuCode: 'HUB-1', comboSignature: 'a' },
        { id: var2, productId: prod2, skuCode: 'PHN-1', comboSignature: 'b' },
      ],
    });

    await prisma.reportRollupDay.createMany({
      data: testDays.map((d) => ({
        day: new Date(`${d}T00:00:00.000Z`),
        computedAt: new Date('2026-10-09T00:00:00.000Z'),
        final: true,
        finalAt: new Date('2026-10-09T00:00:00.000Z'),
        ledgerOk: true,
      })),
    });

    // Day 2026-10-02: seller1 sells 1 Phone ($50.00, fee $5.00), seller2 sells 1 Hub ($20.00, fee $2.00)
    await prisma.dailyPlatformReport.create({
      data: {
        day: new Date('2026-10-02T00:00:00.000Z'),
        orders: 2,
        paidParcels: 2,
        units: 2,
        placedOrders: 2,
        placedParcels: 2,
        itemSalesMinor: 7000n,
        shippingChargedMinor: 500n,
        grossSalesMinor: 7500n,
        sellerDiscountMinor: 0n,
        platformDiscountMinor: 200n,
        taxCollectedMinor: 300n,
        buyerPaidMinor: 7600n,
        commissionMinor: 700n,
        refundsCount: 0,
        refundsMinor: 0n,
        refundedWithoutTaxMinor: 0n,
        refundedTaxMinor: 0n,
        refundedUnits: 0,
        netSalesMinor: 7500n,
        cardFeesMinor: 150n,
        payoutsSentMinor: 1000n,
        platformNetMinor: 350n, // 700 - 200 - 150
      },
    });

    await prisma.dailySellerReport.createMany({
      data: [
        {
          day: new Date('2026-10-02T00:00:00.000Z'),
          sellerId: seller1,
          paidParcels: 1,
          units: 1,
          placedParcels: 1,
          itemSalesMinor: 5000n,
          shippingChargedMinor: 500n,
          grossSalesMinor: 5500n,
          taxCollectedMinor: 200n,
          buyerPaidMinor: 5700n,
          commissionMinor: 500n,
          netSalesMinor: 5500n,
        },
        {
          day: new Date('2026-10-02T00:00:00.000Z'),
          sellerId: seller2,
          paidParcels: 1,
          units: 1,
          placedParcels: 1,
          itemSalesMinor: 2000n,
          shippingChargedMinor: 0n,
          grossSalesMinor: 2000n,
          taxCollectedMinor: 100n,
          buyerPaidMinor: 1900n,
          commissionMinor: 200n,
          netSalesMinor: 2000n,
        },
      ],
    });

    await prisma.dailyProductReport.createMany({
      data: [
        {
          day: new Date('2026-10-02T00:00:00.000Z'),
          sellerId: seller1,
          productId: prod2,
          variantId: var2,
          categoryId: childCat,
          units: 1,
          itemSalesMinor: 5000n,
        },
        {
          day: new Date('2026-10-02T00:00:00.000Z'),
          sellerId: seller2,
          productId: prod1,
          variantId: var1,
          categoryId: rootCat,
          units: 1,
          itemSalesMinor: 2000n,
        },
      ],
    });

    await prisma.dailyOpsReport.create({
      data: {
        day: new Date('2026-10-02T00:00:00.000Z'),
        sellersApplied: 3,
        sellersApproved: 2,
        sellerApprovalHours: 14n,
        kycReviewed: 4,
        kycReviewHours: 8n,
        disputesOpened: 1,
        disputesResolved: 1,
        disputeResolveHours: 12n,
        fraudReportsOpened: 2,
        fraudReportsResolved: 1,
        reviewsHidden: 1,
        parcelsFlaggedLate: 2,
      },
    });

    // Ledger entries matching daily_platform on 2026-10-02
    const dec2 = new Date('2026-10-02T12:00:00.000Z');
    const s1Sub = randomUUID();
    const s2Sub = randomUUID();
    const payoutRef = randomUUID();
    await postAt(
      dec2,
      saleJournal(
        { subOrderId: s1Sub, sellerId: seller1 },
        {
          itemsMinor: 5000n,
          shippingMinor: 500n,
          taxMinor: 200n,
          totalMinor: 5500n,
          platformDiscountMinor: 200n,
        },
      ),
    );
    await postAt(
      dec2,
      commissionJournal(
        { subOrderId: s1Sub, sellerId: seller1 },
        { itemsMinor: 5000n, shippingMinor: 500n, taxMinor: 200n, totalMinor: 5700n },
        500n,
      ),
    );
    await postAt(
      dec2,
      commissionJournal(
        { subOrderId: s2Sub, sellerId: seller2 },
        { itemsMinor: 2000n, shippingMinor: 0n, taxMinor: 100n, totalMinor: 1900n },
        200n,
      ),
    );
    await postAt(dec2, payoutTransferJournal(payoutRef, seller1, 1000n));

    // Live rightNow queue rows
    await prisma.kycDocument.create({
      data: {
        sellerId: seller1,
        kind: 'government_id',
        fileKey: 'kyc/test.png',
        status: 'pending',
      },
    });
    await prisma.productShadowDraft.create({
      data: {
        ownerType: 'product',
        ownerId: prod1,
        productId: prod1,
        status: 'pending_review',
        snapshot: {},
        changedFields: [],
        proposedBy: s2Acc,
        proposedByType: 'seller',
      },
    });
    await prisma.misinformationReport.create({
      data: {
        targetType: 'product',
        targetId: prod1,
        reporterAccountId: buyerId,
        reasonCategory: 'counterfeit',
        status: 'pending',
      },
    });
    const orderId = randomUUID();
    const subId = randomUUID();
    createdIds = {
      accountIds: [buyerId, s1Acc, s2Acc],
      sellerIds: [seller1, seller2],
      categoryIds: [childCat, rootCat],
      productIds: [prod1, prod2],
      variantIds: [var1, var2],
      orderIds: [orderId],
      subOrderIds: [subId],
    };
    await prisma.order.create({
      data: {
        id: orderId,
        accountId: buyerId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: `rp3-o-${orderId}`,
        orderNumber: 'ORD-RP3-1',
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 5000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        discountTotalMinor: 0n,
        grandTotalMinor: 5000n,
        shippingAddress: {},
        subOrders: {
          create: {
            id: subId,
            sellerId: seller1,
            sellerNameSnapshot: 'Alpha Shop',
            status: 'packed',
            shipBy: new Date(Date.now() - 3_600_000),
            itemsSubtotalMinor: 5000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 5000n,
            commissionMinor: 500n,
          },
        },
      },
    });
    await prisma.disputeCase.create({
      data: {
        caseNumber: 'DSP-RP3-1',
        orderId,
        subOrderId: subId,
        buyerAccountId: buyerId,
        sellerId: seller1,
        claimReason: 'damaged',
        disputedAmountMinor: 5000n,
        status: 'opened',
        sellerDeadlineAt: new Date(Date.now() + 86_400_000),
      },
    });

    // 1. Platform Sales === sum of Sellers list
    const sales = adminSalesReportSchema.parse(
      await service.getSales(
        adminSalesReportQuerySchema.parse({ from: '2026-10-01', to: '2026-10-04' }),
        { canReadFinance: true },
      ),
    );
    const sellers = adminSellersReportSchema.parse(
      await service.getSellers(
        adminListReportQuerySchema.parse({ from: '2026-10-01', to: '2026-10-04' }),
        { canReadFinance: true },
      ),
    );
    const sumSellersGross = sellers.rows.reduce((s, r) => s + BigInt(r.grossSalesMinor), 0n);
    const sumSellersComm = sellers.rows.reduce((s, r) => s + BigInt(r.commissionMinor ?? '0'), 0n);
    expect(sales.tiles.find((t) => t.key === 'grossSales')?.value).toBe(sumSellersGross.toString());
    expect(sales.tiles.find((t) => t.key === 'commission')?.value).toBe(sumSellersComm.toString());
    expect(sellers.rows.map((r) => r.shopName)).toEqual(['Alpha Shop', 'Beta Legal LLC']);

    // 2. sellerId filter === RP2 SellerReportsService numbers
    const filteredSellerSales = adminSalesReportSchema.parse(
      await service.getSales(
        adminSalesReportQuerySchema.parse({
          from: '2026-10-01',
          to: '2026-10-04',
          sellerId: seller1,
        }),
        { canReadFinance: true },
      ),
    );
    const rp2Sales = await sellerService.getSales(
      seller1,
      reportRangeQuerySchema.parse({ from: '2026-10-01', to: '2026-10-04' }),
    );
    expect(filteredSellerSales.tiles.find((t) => t.key === 'grossSales')?.value).toBe(
      rp2Sales.tiles.find((t) => t.key === 'grossSales')?.value,
    );
    expect(filteredSellerSales.tiles.find((t) => t.key === 'netSales')?.value).toBe(
      rp2Sales.tiles.find((t) => t.key === 'netSales')?.value,
    );
    expect(filteredSellerSales.tiles.find((t) => t.key === 'orders')).toBeUndefined();
    expect(filteredSellerSales.tiles.find((t) => t.key === 'avgOrder')).toBeUndefined();
    expect(filteredSellerSales.tiles.find((t) => t.key === 'platformNet')).toBeUndefined();

    // 3. categoryId ltree subtree includes child category and returns only item tiles
    const rootFilteredSales = adminSalesReportSchema.parse(
      await service.getSales(
        adminSalesReportQuerySchema.parse({
          from: '2026-10-01',
          to: '2026-10-04',
          categoryId: rootCat,
        }),
        { canReadFinance: true },
      ),
    );
    expect(rootFilteredSales.tiles.map((t) => t.key)).toEqual([
      'itemSales',
      'units',
      'refundedItem',
      'netItemSales',
    ]);
    expect(rootFilteredSales.tiles.find((t) => t.key === 'itemSales')?.value).toBe('7000');

    const topCats = adminCategoriesReportSchema.parse(
      await service.getCategories(
        adminListReportQuerySchema.parse({ from: '2026-10-01', to: '2026-10-04' }),
      ),
    );
    expect(topCats.rows).toHaveLength(1);
    expect(topCats.rows[0]).toMatchObject({
      categoryId: rootCat,
      name: 'Electronics',
      hasChildren: true,
      itemSalesMinor: '7000',
    });

    const childCats = adminCategoriesReportSchema.parse(
      await service.getCategories(
        adminListReportQuerySchema.parse({
          from: '2026-10-01',
          to: '2026-10-04',
          parentId: rootCat,
        }),
      ),
    );
    expect(childCats.rows).toHaveLength(1);
    expect(childCats.rows[0]).toMatchObject({
      categoryId: childCat,
      name: 'Phones',
      hasChildren: false,
      itemSalesMinor: '5000',
    });

    // Products filter by categoryId subtree
    const prods = adminProductsReportSchema.parse(
      await service.getProducts(
        adminListReportQuerySchema.parse({
          from: '2026-10-01',
          to: '2026-10-04',
          categoryId: rootCat,
        }),
      ),
    );
    expect(prods.rows.map((r) => r.sku)).toEqual(['PHN-1', 'HUB-1']);

    // 4. Unknown sellerId / categoryId / parentId -> 404
    const missingId = randomUUID();
    await expect(
      service.getSales(
        adminSalesReportQuerySchema.parse({
          from: '2026-10-01',
          to: '2026-10-04',
          sellerId: missingId,
        }),
        { canReadFinance: true },
      ),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.getSales(
        adminSalesReportQuerySchema.parse({
          from: '2026-10-01',
          to: '2026-10-04',
          categoryId: missingId,
        }),
        { canReadFinance: true },
      ),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.getCategories(
        adminListReportQuerySchema.parse({
          from: '2026-10-01',
          to: '2026-10-04',
          parentId: missingId,
        }),
      ),
    ).rejects.toMatchObject({ status: 404 });

    // 5. Money matches ledger totals
    const money = adminMoneyReportSchema.parse(
      await service.getMoney(
        reportRangeQuerySchema.parse({ from: '2026-10-01', to: '2026-10-04' }),
      ),
    );
    const ledgerComm = await prisma.ledgerEntry.aggregate({
      where: {
        account: { code: ledgerAccounts.commissionRevenue.code },
        journal: { refId: { in: [s1Sub, s2Sub] } },
      },
      _sum: { creditMinor: true, debitMinor: true },
    });
    const netLedgerComm = (ledgerComm._sum.creditMinor ?? 0n) - (ledgerComm._sum.debitMinor ?? 0n);
    expect(money.tiles.find((t) => t.key === 'commission')?.value).toBe(netLedgerComm.toString());
    expect(money.tiles.find((t) => t.key === 'payoutsSent')?.value).toBe('1000');

    // 6. Operations + live rightNow queue counts
    const ops = adminOperationsReportSchema.parse(
      await service.getOperations(
        reportRangeQuerySchema.parse({ from: '2026-10-01', to: '2026-10-04' }),
      ),
    );
    expect(ops.rightNow).toEqual({
      kycPending: 1,
      proposalsPending: 1,
      fraudReportsOpen: 1,
      disputesOpen: 1,
      parcelsLate: 1,
    });

    // 7. CSV exports match headers & values
    const collectCsv = async (fn: (w: (c: string) => void) => Promise<void>) => {
      let out = '';
      await fn((c) => {
        out += c;
      });
      return out.trim().split('\n');
    };
    const salesLines = await collectCsv((w) =>
      service.streamSalesCsv(
        adminSalesReportQuerySchema.parse({ from: '2026-10-01', to: '2026-10-04' }),
        { canReadFinance: true },
        w,
      ),
    );
    expect(salesLines[0]).toBe(REPORT_CSV_COLUMNS.adminSales.join(','));
    expect(salesLines).toHaveLength(1 + enumerateUtcDays('2026-10-01', '2026-10-04').length);
    expect(salesLines[2]).toContain('75.00');

    const catSalesLines = await collectCsv((w) =>
      service.streamSalesCsv(
        adminSalesReportQuerySchema.parse({
          from: '2026-10-01',
          to: '2026-10-04',
          categoryId: rootCat,
        }),
        { canReadFinance: true },
        w,
      ),
    );
    expect(catSalesLines[0]).toBe(REPORT_CSV_COLUMNS.adminSalesCategory.join(','));

    const sellersLines = await collectCsv((w) =>
      service.streamSellersCsv(
        adminListReportQuerySchema.parse({ from: '2026-10-01', to: '2026-10-04' }),
        { canReadFinance: true },
        w,
      ),
    );
    expect(sellersLines[0]).toBe(REPORT_CSV_COLUMNS.adminSellers.join(','));
    expect(sellersLines[1]).toContain('Alpha Shop');

    const catLines = await collectCsv((w) =>
      service.streamCategoriesCsv(
        adminListReportQuerySchema.parse({ from: '2026-10-01', to: '2026-10-04' }),
        w,
      ),
    );
    expect(catLines[0]).toBe(REPORT_CSV_COLUMNS.adminCategories.join(','));
    expect(catLines[1]).toContain('Electronics');

    const prodLines = await collectCsv((w) =>
      service.streamProductsCsv(
        adminListReportQuerySchema.parse({ from: '2026-10-01', to: '2026-10-04' }),
        w,
      ),
    );
    expect(prodLines[0]).toBe(REPORT_CSV_COLUMNS.adminProducts.join(','));
    expect(prodLines[1]).toContain('Smart Phone');

    const opsLines = await collectCsv((w) =>
      service.streamOperationsCsv(
        reportRangeQuerySchema.parse({ from: '2026-10-01', to: '2026-10-04' }),
        w,
      ),
    );
    expect(opsLines[0]).toBe(REPORT_CSV_COLUMNS.adminOperations.join(','));

    const moneyLines = await collectCsv((w) =>
      service.streamMoneyCsv(
        reportRangeQuerySchema.parse({ from: '2026-10-01', to: '2026-10-04' }),
        w,
      ),
    );
    expect(moneyLines[0]).toBe(REPORT_CSV_COLUMNS.adminMoney.join(','));
    expect(moneyLines[2]).toContain('7.00');
  });
});

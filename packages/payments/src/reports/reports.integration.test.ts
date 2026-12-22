import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { mayUseDatabase } from '../scratch-database.js';
import {
  cardFeeJournal,
  chargebackLostEscrowJournal,
  codSaleJournal,
  commissionJournal,
  commissionReversalJournal,
  owedOffsetJournal,
  payoutOutsideJournal,
  payoutTransferJournal,
  payoutTransferReversalJournal,
  refundJournal,
  releaseJournal,
  reserveHoldJournal,
  reserveReleaseJournal,
  saleJournal,
  type JournalDraft,
} from '../ledger/journals.js';
import { sellerPayoutBalances } from '../payouts/balances.js';
import { checkAndFinalizeDay } from './ledger-check.js';
import { computeDayRollup, rollupDay } from './rollup.js';

const hasDb = mayUseDatabase();
const run = hasDb ? describe : describe.skip;

async function ensureAccountsAndPostAt(
  prisma: PrismaClient,
  at: Date,
  draft: JournalDraft | null,
): Promise<string | null> {
  if (!draft) return null;
  return prisma.$transaction(async (tx) => {
    for (const l of draft.lines) {
      await tx.$executeRaw`INSERT INTO "ledger"."account" ("id","code","type","owner_type","owner_id")
        VALUES (${randomUUID()}::uuid, ${l.account.code}, ${l.account.type}::"ledger"."LedgerAccountType", ${l.account.ownerType}::"ledger"."LedgerOwnerType", ${l.account.ownerId}::uuid)
        ON CONFLICT ("code") DO NOTHING`;
    }
    const codes = draft.lines.map((l) => l.account.code);
    const accounts = await tx.ledgerAccount.findMany({ where: { code: { in: codes } } });
    const idOf = new Map(accounts.map((a) => [a.code, a.id]));
    const journalId = randomUUID();
    await tx.$executeRaw`INSERT INTO "ledger"."journal" ("id","type","ref_type","ref_id","created_at")
      VALUES (${journalId}::uuid, ${draft.type}::"ledger"."LedgerJournalType", ${draft.refType}, ${draft.refId}::uuid, ${at})`;
    for (const l of draft.lines) {
      if (l.debitMinor === 0n && l.creditMinor === 0n) continue;
      await tx.$executeRaw`INSERT INTO "ledger"."entry" ("id","journal_id","account_id","debit_minor","credit_minor","created_at")
        VALUES (${randomUUID()}::uuid, ${journalId}::uuid, ${idOf.get(l.account.code)}::uuid, ${l.debitMinor}, ${l.creditMinor}, ${at})`;
    }
    return journalId;
  });
}

async function cleanReportAndSourceTables(
  prisma: PrismaClient,
  dayIsos: readonly string[],
): Promise<void> {
  const dayDates = dayIsos.map((d) => new Date(`${d}T00:00:00.000Z`));
  await prisma.$transaction([
    prisma.dailySellerReport.deleteMany({ where: { day: { in: dayDates } } }),
    prisma.dailyProductReport.deleteMany({ where: { day: { in: dayDates } } }),
    prisma.dailyPlatformReport.deleteMany({ where: { day: { in: dayDates } } }),
    prisma.dailySellerMoneyReport.deleteMany({ where: { day: { in: dayDates } } }),
    prisma.dailyOpsReport.deleteMany({ where: { day: { in: dayDates } } }),
    prisma.reportRollupDay.deleteMany({ where: { day: { in: dayDates } } }),
    prisma.reconciliationIssue.deleteMany({
      where: { kind: 'report_ledger_mismatch', ourRef: { in: [...dayIsos] } },
    }),
  ]);
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "payment"."chargeback",
      "payment"."seller_payout",
      "payment"."cash_collection",
      "payment"."refund",
      "payment"."capture",
      "payment"."authorization",
      "orders"."order_line",
      "orders"."sub_order",
      "orders"."order",
      "review"."dispute_case",
      "review"."misinformation_report",
      "review"."product_review",
      "seller"."kyc_document"
    CASCADE
  `);
}

run('Report rollup and ledger check (plan/30 RP1, integration)', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = getPrismaClient();
  });

  afterAll(async () => {
    await cleanReportAndSourceTables(prisma, [
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ]);
    await prisma.$disconnect();
  });

  it('reproduces the worked example (plan/30 section 5), products, seller money + balances, platform, idempotency, and ledger check', async () => {
    await cleanReportAndSourceTables(prisma, [
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
    ]);

    const sellerAccountId = randomUUID();
    const buyerAccountId = randomUUID();
    const courierAccountId = randomUUID();
    const sellerId = randomUUID();
    const catId = randomUUID();
    const productId = randomUUID();
    const variantId = randomUUID();
    await prisma.category.create({
      data: {
        id: catId,
        slug: `rp1-cat-${catId}`,
        nameI18n: { en: 'RP1 Cat' },
      },
    });
    await prisma.product.create({
      data: {
        id: productId,
        categoryId: catId,
        titleI18n: { en: 'RP1 Product' },
        slug: `rp1-prod-${productId}`,
      },
    });
    await prisma.variant.create({
      data: {
        id: variantId,
        productId,
        comboSignature: 'default',
      },
    });
    const categoryId = catId;
    const offerId = randomUUID();

    await prisma.account.createMany({
      data: [
        { id: sellerAccountId, email: `seller-${sellerId}@rp1.test`, plane: 'marketplace' },
        { id: buyerAccountId, email: `buyer-${buyerAccountId}@rp1.test`, plane: 'marketplace' },
        { id: courierAccountId, email: `courier-${courierAccountId}@rp1.test`, plane: 'staff' },
      ],
    });
    await prisma.seller.create({
      data: {
        id: sellerId,
        accountId: sellerAccountId,
        legalName: 'Apex Legal LLC',
        country: 'US',
        status: 'approved',
        createdAt: new Date('2026-12-01T08:00:00.000Z'),
      },
    });

    const dec1Placed = new Date('2026-12-01T10:00:00.000Z');
    const dec2Paid = new Date('2026-12-02T12:00:00.000Z');
    const dec2PlacedB = new Date('2026-12-02T14:00:00.000Z');
    const dec3Cash = new Date('2026-12-03T15:00:00.000Z');
    const dec4Refund = new Date('2026-12-04T16:00:00.000Z');

    // Parcel A (card): placed Dec 1, captured Dec 2: items 4000, ship 500, sellerDisc 400, tax 328, total 4428, comm 400, cardFee 158
    const orderAId = randomUUID();
    const subAId = randomUUID();
    await prisma.order.create({
      data: {
        id: orderAId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: orderAId,
        orderNumber: 'SN-RP1-A',
        accountId: buyerAccountId,
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 4000n,
        shippingTotalMinor: 500n,
        taxTotalMinor: 328n,
        discountTotalMinor: 400n,
        grandTotalMinor: 4428n,
        shippingAddress: {},
        placedAt: dec1Placed,
        subOrders: {
          create: {
            id: subAId,
            sellerId,
            sellerNameSnapshot: 'Apex',
            status: 'picked_up',
            itemsSubtotalMinor: 4000n,
            shippingMinor: 500n,
            sellerDiscountMinor: 400n,
            taxMinor: 328n,
            totalMinor: 4428n,
            commissionBps: 1000,
            commissionMinor: 400n,
            pickedUpAt: dec2Paid,
            shipBy: dec3Cash,
            lines: {
              create: {
                id: randomUUID(),
                offerId,
                variantId,
                productId,
                titleSnapshot: { en: 'Classic Tee' },
                qty: 2,
                unitPriceMinor: 2000n,
                lineTotalMinor: 4000n,
                taxMinor: 328n,
              },
            },
          },
        },
      },
    });
    const capAId = randomUUID();
    await prisma.paymentCapture.create({
      data: {
        id: capAId,
        subOrderId: subAId,
        amountMinor: 4428n,
        feeMinor: 158n,
        currency: 'USD',
        status: 'succeeded',
        idempotencyKey: `cap-a-${subAId}`,
        succeededAt: dec2Paid,
      },
    });

    // Parcel B (COD): placed Dec 2, picked up Dec 2 (should NOT count Dec 2!), cash collected Dec 3: items 2000, ship 500, tax 180, total 2680, comm 200
    const orderBId = randomUUID();
    const subBId = randomUUID();
    await prisma.order.create({
      data: {
        id: orderBId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: orderBId,
        orderNumber: 'SN-RP1-B',
        accountId: buyerAccountId,
        paymentMethodType: 'cod',
        currency: 'USD',
        itemsSubtotalMinor: 2000n,
        shippingTotalMinor: 500n,
        taxTotalMinor: 180n,
        grandTotalMinor: 2680n,
        shippingAddress: {},
        placedAt: dec2PlacedB,
        subOrders: {
          create: {
            id: subBId,
            sellerId,
            sellerNameSnapshot: 'Apex',
            status: 'delivered',
            itemsSubtotalMinor: 2000n,
            shippingMinor: 500n,
            taxMinor: 180n,
            totalMinor: 2680n,
            commissionBps: 1000,
            commissionMinor: 200n,
            pickedUpAt: dec2PlacedB,
            deliveredAt: dec3Cash,
            shipBy: dec3Cash,
            lines: {
              create: {
                id: randomUUID(),
                offerId,
                variantId,
                productId,
                titleSnapshot: { en: 'Classic Tee' },
                qty: 1,
                unitPriceMinor: 2000n,
                lineTotalMinor: 2000n,
                taxMinor: 180n,
              },
            },
          },
        },
      },
    });
    await prisma.cashCollection.create({
      data: {
        id: randomUUID(),
        subOrderId: subBId,
        staffAccountId: courierAccountId,
        amountMinor: 2680n,
        currency: 'USD',
        createdAt: dec3Cash,
      },
    });

    // Parcel A full refund Dec 4: 4428n (4100 without tax, 328 tax)
    await prisma.paymentRefund.create({
      data: {
        id: randomUUID(),
        subOrderId: subAId,
        amountMinor: 4428n,
        currency: 'USD',
        status: 'succeeded',
        reason: 'full',
        idempotencyKey: `ref-a-${subAId}`,
        succeededAt: dec4Refund,
      },
    });

    // Post matching ledger journals on Dec 2, Dec 3, Dec 4
    const amountsA = {
      itemsMinor: 4000n,
      sellerDiscountMinor: 400n,
      shippingMinor: 500n,
      taxMinor: 328n,
      totalMinor: 4428n,
    };
    const amountsB = {
      itemsMinor: 2000n,
      shippingMinor: 500n,
      taxMinor: 180n,
      totalMinor: 2680n,
    };
    await ensureAccountsAndPostAt(
      prisma,
      dec2Paid,
      saleJournal({ subOrderId: subAId, sellerId }, amountsA),
    );
    await ensureAccountsAndPostAt(
      prisma,
      dec2Paid,
      commissionJournal({ subOrderId: subAId, sellerId }, amountsA, 400n),
    );
    await ensureAccountsAndPostAt(prisma, dec2Paid, cardFeeJournal(capAId, 158n));

    await ensureAccountsAndPostAt(
      prisma,
      dec3Cash,
      codSaleJournal({ subOrderId: subBId, sellerId }, amountsB, courierAccountId),
    );
    await ensureAccountsAndPostAt(
      prisma,
      dec3Cash,
      commissionJournal({ subOrderId: subBId, sellerId }, amountsB, 200n),
    );

    await ensureAccountsAndPostAt(
      prisma,
      dec4Refund,
      refundJournal({ subOrderId: subAId, sellerId }, amountsA, 'full'),
    );
    await ensureAccountsAndPostAt(
      prisma,
      dec4Refund,
      commissionReversalJournal({ subOrderId: subAId, sellerId }, amountsA, 400n),
    );

    // Dry run must write 0 rows
    const dry = await computeDayRollup(prisma, '2026-12-02');
    expect(dry.platform.grossSalesMinor).toBe(4500n);
    expect(await prisma.dailyPlatformReport.count()).toBe(0);

    // Roll up Dec 1..4 (and Dec 2 twice to verify idempotency)
    await rollupDay(prisma, '2026-12-01');
    await rollupDay(prisma, '2026-12-02');
    await rollupDay(prisma, '2026-12-02');
    await rollupDay(prisma, '2026-12-03');
    await rollupDay(prisma, '2026-12-04');

    const platRows = await prisma.dailyPlatformReport.findMany({ orderBy: { day: 'asc' } });
    expect(platRows).toHaveLength(4);

    // Dec 1: placed 1, paid 0
    expect(platRows[0]?.placedParcels).toBe(1);
    expect(platRows[0]?.paidParcels).toBe(0);
    // Dec 2: paid 1 (Parcel A), gross 4500, sellerDisc 400, tax 328, placed 1 (Parcel B), cardFee 158
    expect(platRows[1]?.paidParcels).toBe(1);
    expect(platRows[1]?.grossSalesMinor).toBe(4500n);
    expect(platRows[1]?.sellerDiscountMinor).toBe(400n);
    expect(platRows[1]?.taxCollectedMinor).toBe(328n);
    expect(platRows[1]?.cardFeesMinor).toBe(158n);
    expect(platRows[1]?.placedParcels).toBe(1);
    // Dec 3: COD paid 1 (Parcel B), gross 2500, tax 180
    expect(platRows[2]?.paidParcels).toBe(1);
    expect(platRows[2]?.grossSalesMinor).toBe(2500n);
    expect(platRows[2]?.taxCollectedMinor).toBe(180n);
    // Dec 4: refund 4428 (4100 without tax, 328 tax), netSales -4100
    expect(platRows[3]?.refundsCount).toBe(1);
    expect(platRows[3]?.refundsMinor).toBe(4428n);
    expect(platRows[3]?.refundedWithoutTaxMinor).toBe(4100n);
    expect(platRows[3]?.refundedTaxMinor).toBe(328n);

    // Range Dec 1..4 totals = gross $70.00, net $25.00, tax collected $5.08, tax refunded $3.28
    const grossSum = platRows.reduce((s, r) => s + r.grossSalesMinor, 0n);
    const netSum = platRows.reduce((s, r) => s + r.netSalesMinor, 0n);
    const taxColSum = platRows.reduce((s, r) => s + r.taxCollectedMinor, 0n);
    const taxRefSum = platRows.reduce((s, r) => s + r.refundedTaxMinor, 0n);
    expect(grossSum).toBe(7000n);
    expect(netSum).toBe(2500n);
    expect(taxColSum).toBe(508n);
    expect(taxRefSum).toBe(328n);

    // Product rollup: Dec 2 units 2 itemSales 4000, Dec 3 units 1 itemSales 2000, Dec 4 refundedUnits 2
    const prodRows = await prisma.dailyProductReport.findMany({ orderBy: { day: 'asc' } });
    expect(prodRows).toHaveLength(3);
    expect(prodRows[0]?.categoryId).toBe(categoryId);
    expect(prodRows[0]?.units).toBe(2);
    expect(prodRows[0]?.itemSalesMinor).toBe(4000n);
    expect(prodRows[2]?.refundedUnits).toBe(2);

    // Seller money vs balances.ts on Dec 4
    const smDec4 = await prisma.dailySellerMoneyReport.findUnique({
      where: {
        day_sellerId_currency: {
          day: new Date('2026-12-04T00:00:00.000Z'),
          sellerId,
          currency: 'USD',
        },
      },
    });
    expect(smDec4?.commissionReversalMinor).toBe(400n);
    const liveBal = await sellerPayoutBalances(prisma, sellerId);
    expect(liveBal.escrowMinor).toBe(2000n - 200n); // Parcel B net escrow (Parcel A refunded)

    // Ledger check: Dec 2, 3, 4 >= 2 days old relative to Dec 9 -> all finalize cleanly!
    const nowDec9 = new Date('2026-12-09T10:00:00.000Z');
    for (const d of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']) {
      const chk = await checkAndFinalizeDay(prisma, d, nowDec9);
      expect(chk.finalized).toBe(true);
      expect(chk.ledgerOk).toBe(true);
    }

    // Inject a mismatch on Dec 3 (capture without ledger journal) -> raises report_ledger_mismatch once, stays provisional
    const extraOrderId = randomUUID();
    const extraSubId = randomUUID();
    await prisma.order.create({
      data: {
        id: extraOrderId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: extraOrderId,
        orderNumber: 'SN-RP1-EXTRA',
        accountId: buyerAccountId,
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: {},
        placedAt: dec3Cash,
        subOrders: {
          create: {
            id: extraSubId,
            sellerId,
            sellerNameSnapshot: 'Apex',
            status: 'picked_up',
            itemsSubtotalMinor: 1000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 1000n,
            commissionMinor: 100n,
            pickedUpAt: dec3Cash,
            shipBy: dec3Cash,
          },
        },
      },
    });
    await prisma.paymentCapture.create({
      data: {
        id: randomUUID(),
        subOrderId: extraSubId,
        amountMinor: 1000n,
        currency: 'USD',
        status: 'succeeded',
        idempotencyKey: `cap-extra-${extraSubId}`,
        succeededAt: dec3Cash,
      },
    });
    await rollupDay(prisma, '2026-12-03');
    const mismatchChk = await checkAndFinalizeDay(prisma, '2026-12-03', nowDec9);
    expect(mismatchChk.finalized).toBe(false);
    expect(mismatchChk.ledgerOk).toBe(false);
    expect(mismatchChk.mismatches[0]?.measure).toBe('sales');
    // Re-running mismatch still keeps only 1 open issue
    await checkAndFinalizeDay(prisma, '2026-12-03', nowDec9);
    const issues = await prisma.reconciliationIssue.findMany({
      where: { kind: 'report_ledger_mismatch', ourRef: '2026-12-03' },
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.resolvedAt).toBeNull();

    // Fix the mismatch by posting the missing ledger journals (append-only) -> resolves issue and finalizes!
    const extraAmounts = { itemsMinor: 1000n, shippingMinor: 0n, taxMinor: 0n, totalMinor: 1000n };
    await ensureAccountsAndPostAt(
      prisma,
      dec3Cash,
      saleJournal({ subOrderId: extraSubId, sellerId }, extraAmounts),
    );
    await ensureAccountsAndPostAt(
      prisma,
      dec3Cash,
      commissionJournal({ subOrderId: extraSubId, sellerId }, extraAmounts, 100n),
    );
    const fixedChk = await checkAndFinalizeDay(prisma, '2026-12-03', nowDec9);
    expect(fixedChk.finalized).toBe(true);
    const resolvedIssues = await prisma.reconciliationIssue.findMany({
      where: { kind: 'report_ledger_mismatch', ourRef: '2026-12-03' },
    });
    expect(resolvedIssues[0]?.resolvedAt).not.toBeNull();

    // Refunds-only mismatch on 2026-12-04: refund row without ledger journal -> fails ledger check on 'refunds'
    const extraRefundId = randomUUID();
    await prisma.paymentRefund.create({
      data: {
        id: extraRefundId,
        subOrderId: extraSubId,
        amountMinor: 500n,
        currency: 'USD',
        reason: 'full',
        status: 'succeeded',
        idempotencyKey: `ref-extra-${extraRefundId}`,
        succeededAt: dec4Refund,
        createdAt: dec4Refund,
      },
    });
    await rollupDay(prisma, '2026-12-04');
    const refundMismatch = await checkAndFinalizeDay(prisma, '2026-12-04', nowDec9);
    expect(refundMismatch.finalized).toBe(false);
    expect(refundMismatch.mismatches.some((m) => m.measure === 'refunds')).toBe(true);
  });

  it('handles cancelled parcels, capture retry dedup, distinct orders, chargebacks, payouts, seller money, and ops', async () => {
    await cleanReportAndSourceTables(prisma, ['2026-12-05']);

    const sellerAccountId = randomUUID();
    const buyerAccountId = randomUUID();
    const staffAccountId = randomUUID();
    const sellerId = randomUUID();
    await prisma.account.createMany({
      data: [
        { id: sellerAccountId, email: `s2-${sellerId}@rp1.test`, plane: 'marketplace' },
        { id: buyerAccountId, email: `b2-${buyerAccountId}@rp1.test`, plane: 'marketplace' },
        { id: staffAccountId, email: `st2-${staffAccountId}@rp1.test`, plane: 'staff' },
      ],
    });
    await prisma.seller.create({
      data: {
        id: sellerId,
        accountId: sellerAccountId,
        legalName: 'Beta Legal',
        country: 'US',
        status: 'in_review',
        createdAt: new Date('2026-12-05T08:00:00.000Z'),
      },
    });

    const day5 = new Date('2026-12-05T10:00:00.000Z');
    const orderId = randomUUID();
    const sub1Id = randomUUID();
    const sub2Id = randomUUID();
    await prisma.order.create({
      data: {
        id: orderId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: orderId,
        orderNumber: 'SN-RP1-MULTI',
        accountId: buyerAccountId,
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 3000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 3000n,
        shippingAddress: {},
        placedAt: day5,
        subOrders: {
          create: [
            {
              id: sub1Id,
              sellerId,
              sellerNameSnapshot: 'Beta',
              status: 'picked_up',
              itemsSubtotalMinor: 2000n,
              shippingMinor: 0n,
              taxMinor: 0n,
              totalMinor: 2000n,
              commissionMinor: 200n,
              pickedUpAt: day5,
              shipBy: day5,
              lateAt: day5,
            },
            {
              id: sub2Id,
              sellerId,
              sellerNameSnapshot: 'Beta',
              status: 'cancelled',
              itemsSubtotalMinor: 1000n,
              shippingMinor: 0n,
              taxMinor: 0n,
              totalMinor: 1000n,
              cancelledAt: day5,
              cancelledBy: 'buyer',
              shipBy: day5,
            },
          ],
        },
      },
    });

    // Retried capture (tryNo 2) + matching cash row -> parcel still counts once
    const cap1Id = randomUUID();
    await prisma.paymentCapture.create({
      data: {
        id: cap1Id,
        subOrderId: sub1Id,
        amountMinor: 2000n,
        feeMinor: 88n,
        currency: 'USD',
        status: 'succeeded',
        tryNo: 2,
        attempts: 2,
        idempotencyKey: `cap-s-${sub1Id}`,
        succeededAt: day5,
      },
    });

    // Chargeback opened & lost on day5 + payouts + seller money journals
    await prisma.chargeback.create({
      data: {
        id: randomUUID(),
        captureId: cap1Id,
        subOrderId: sub1Id,
        disputeRef: `dp-${sub1Id}`,
        amountMinor: 2000n,
        feeMinor: 1500n,
        reason: 'fraudulent',
        status: 'lost',
        openedAt: day5,
        closedAt: day5,
      },
    });
    await ensureAccountsAndPostAt(
      prisma,
      day5,
      releaseJournal(
        { subOrderId: sub1Id, sellerId },
        { itemsMinor: 2000n, shippingMinor: 0n, taxMinor: 0n, totalMinor: 2000n },
        200n,
      ),
    );
    await ensureAccountsAndPostAt(prisma, day5, reserveHoldJournal(randomUUID(), sellerId, 300n));
    await ensureAccountsAndPostAt(
      prisma,
      day5,
      reserveReleaseJournal(randomUUID(), sellerId, 100n),
    );
    await ensureAccountsAndPostAt(prisma, day5, owedOffsetJournal(randomUUID(), sellerId, 50n));
    await ensureAccountsAndPostAt(
      prisma,
      day5,
      payoutTransferJournal(randomUUID(), sellerId, 700n),
    );
    await ensureAccountsAndPostAt(
      prisma,
      day5,
      payoutTransferReversalJournal(randomUUID(), sellerId, 200n),
    );
    await ensureAccountsAndPostAt(prisma, day5, payoutOutsideJournal(randomUUID(), sellerId, 150n));
    await ensureAccountsAndPostAt(
      prisma,
      day5,
      chargebackLostEscrowJournal(
        randomUUID(),
        { subOrderId: sub1Id, sellerId },
        { itemsMinor: 2000n, shippingMinor: 0n, taxMinor: 0n, totalMinor: 2000n },
        200n,
      ),
    );

    // Ops records + audit_events at known timestamps (2h approval, 3h KYC, 4h dispute)
    const kycId = randomUUID();
    await prisma.kycDocument.create({
      data: {
        id: kycId,
        sellerId,
        kind: 'business_registration',
        fileKey: 'kyc/doc.pdf',
        status: 'verified',
        createdAt: new Date('2026-12-05T07:00:00.000Z'),
      },
    });
    const dispId = randomUUID();
    await prisma.disputeCase.create({
      data: {
        id: dispId,
        caseNumber: `DSP-${dispId.slice(0, 8)}`,
        orderId,
        subOrderId: sub1Id,
        buyerAccountId,
        sellerId,
        claimReason: 'not_received',
        disputedAmountMinor: 2000n,
        status: 'resolved_refund',
        sellerDeadlineAt: day5,
        createdAt: new Date('2026-12-05T06:00:00.000Z'),
      },
    });
    await prisma.misinformationReport.create({
      data: {
        id: randomUUID(),
        targetType: 'product',
        targetId: randomUUID(),
        reporterAccountId: buyerAccountId,
        reasonCategory: 'counterfeit',
        status: 'investigating',
        createdAt: day5,
      },
    });
    await prisma.productReview.create({
      data: {
        id: randomUUID(),
        productId: randomUUID(),
        accountId: buyerAccountId,
        rating: 1,
        title: 'Bad',
        body: 'Bad',
        status: 'hidden',
        moderatedAt: day5,
      },
    });
    await prisma.auditEvent.createMany({
      data: [
        {
          id: randomUUID(),
          actorAccountId: staffAccountId,
          action: 'seller.status_change',
          targetType: 'seller',
          targetId: sellerId,
          after: { status: 'approved' },
          createdAt: new Date('2026-12-05T10:00:00.000Z'), // 2h after 08:00
        },
        {
          id: randomUUID(),
          actorAccountId: staffAccountId,
          action: 'seller.kyc_document_verified',
          targetType: 'kyc_document',
          targetId: kycId,
          createdAt: new Date('2026-12-05T10:00:00.000Z'), // 3h after 07:00
        },
        {
          id: randomUUID(),
          actorAccountId: staffAccountId,
          action: 'dispute.adjudicated',
          targetType: 'dispute_case',
          targetId: dispId,
          createdAt: new Date('2026-12-05T10:00:00.000Z'), // 4h after 06:00
        },
        {
          id: randomUUID(),
          actorAccountId: staffAccountId,
          action: 'report.resolved',
          targetType: 'misinformation_report',
          targetId: randomUUID(),
          createdAt: day5,
        },
      ],
    });

    const res = await rollupDay(prisma, '2026-12-05');
    expect(res.platform.orders).toBe(1);
    expect(res.platform.paidParcels).toBe(1);
    expect(res.platform.placedOrders).toBe(1);
    expect(res.platform.placedParcels).toBe(2);
    expect(res.platform.cancelledBuyer).toBe(1);
    expect(res.platform.chargebackOpenedCount).toBe(1);
    expect(res.platform.chargebackOpenedMinor).toBe(2000n);
    expect(res.platform.chargebackFeeMinor).toBe(1500n);
    expect(res.platform.chargebackLostCount).toBe(1);
    expect(res.platform.chargebackLostMinor).toBe(2000n);
    expect(res.platform.payoutsSentMinor).toBe(700n + 150n - 200n);

    const sm = res.sellerMoney[0];
    expect(sm?.releaseMinor).toBe(1800n);
    expect(sm?.reserveHoldMinor).toBe(300n);
    expect(sm?.reserveReleaseMinor).toBe(100n);
    expect(sm?.owedOffsetMinor).toBe(50n);
    expect(sm?.payoutTransferMinor).toBe(700n);
    expect(sm?.payoutTransferReversalMinor).toBe(200n);
    expect(sm?.payoutOutsideMinor).toBe(150n);
    expect(sm?.chargebackLostMinor).toBe(1800n);

    expect(res.ops.sellersApplied).toBe(1);
    expect(res.ops.sellersApproved).toBe(1);
    expect(res.ops.sellerApprovalHours).toBe(2n);
    expect(res.ops.kycReviewed).toBe(1);
    expect(res.ops.kycReviewHours).toBe(3n);
    expect(res.ops.disputesOpened).toBe(1);
    expect(res.ops.disputesResolved).toBe(1);
    expect(res.ops.disputeResolveHours).toBe(4n);
    expect(res.ops.fraudReportsOpened).toBe(1);
    expect(res.ops.fraudReportsResolved).toBe(1);
    expect(res.ops.reviewsHidden).toBe(1);
    expect(res.ops.parcelsFlaggedLate).toBe(1);
  });
  it('counts wallet money: a COD part paid wholly by the wallet, a card part with a wallet part, a refund to the wallet (plan/47 RT4)', async () => {
    await cleanReportAndSourceTables(prisma, ['2026-12-06']);
    const sellerAccountId = randomUUID();
    const buyerAccountId = randomUUID();
    const staffAccountId = randomUUID();
    const sellerId = randomUUID();
    await prisma.account.createMany({
      data: [
        { id: sellerAccountId, email: `s3-${sellerId}@rp1.test`, plane: 'marketplace' },
        { id: buyerAccountId, email: `b3-${buyerAccountId}@rp1.test`, plane: 'marketplace' },
        { id: staffAccountId, email: `st3-${staffAccountId}@rp1.test`, plane: 'staff' },
      ],
    });
    await prisma.seller.create({
      data: {
        id: sellerId,
        accountId: sellerAccountId,
        legalName: 'Wallet Legal',
        country: 'US',
        status: 'approved',
      },
    });
    const day6 = new Date('2026-12-06T10:00:00.000Z');
    const part = (id: string, totalMinor: bigint, walletPaidMinor: bigint) => ({
      id,
      sellerId,
      sellerNameSnapshot: 'Wallet',
      status: 'delivered' as const,
      itemsSubtotalMinor: totalMinor,
      shippingMinor: 0n,
      taxMinor: 0n,
      totalMinor,
      walletPaidMinor,
      commissionMinor: totalMinor / 10n,
      shipBy: day6,
    });
    const order = (paymentMethodType: 'cod' | 'card', sub: ReturnType<typeof part>) =>
      prisma.order.create({
        data: {
          id: randomUUID(),
          checkoutSessionId: randomUUID(),
          idempotencyKey: randomUUID(),
          orderNumber: `SN-RP1-W-${sub.id.slice(0, 8)}`,
          accountId: buyerAccountId,
          paymentMethodType,
          currency: 'USD',
          itemsSubtotalMinor: sub.totalMinor,
          shippingTotalMinor: 0n,
          taxTotalMinor: 0n,
          grandTotalMinor: sub.totalMinor,
          shippingAddress: {},
          placedAt: day6,
          subOrders: { create: [sub] },
        },
      });
    const codId = randomUUID();
    const cardId = randomUUID();
    await order('cod', part(codId, 2000n, 2000n));
    await order('card', part(cardId, 1500n, 500n));
    const amounts = (totalMinor: bigint) => ({
      itemsMinor: totalMinor,
      shippingMinor: 0n,
      taxMinor: 0n,
      totalMinor,
    });

    // The COD part takes no cash at the door (no cash_collection row), only its COD sale journal.
    await ensureAccountsAndPostAt(
      prisma,
      day6,
      codSaleJournal({ subOrderId: codId, sellerId }, amounts(2000n), staffAccountId, 2000n),
    );
    await ensureAccountsAndPostAt(
      prisma,
      day6,
      commissionJournal({ subOrderId: codId, sellerId }, amounts(2000n), 200n),
    );
    // The card part: 1000 captured, 500 from the wallet.
    await prisma.paymentCapture.create({
      data: {
        subOrderId: cardId,
        amountMinor: 1000n,
        currency: 'USD',
        status: 'succeeded',
        idempotencyKey: `cap-w-${cardId}`,
        succeededAt: day6,
      },
    });
    await ensureAccountsAndPostAt(
      prisma,
      day6,
      saleJournal({ subOrderId: cardId, sellerId }, amounts(1500n), 500n),
    );
    await ensureAccountsAndPostAt(
      prisma,
      day6,
      commissionJournal({ subOrderId: cardId, sellerId }, amounts(1500n), 150n),
    );
    // The COD part refunded in full: all of it goes back to the wallet.
    await prisma.paymentRefund.create({
      data: {
        subOrderId: codId,
        amountMinor: 2000n,
        currency: 'USD',
        status: 'succeeded',
        reason: 'full',
        idempotencyKey: `ref-w-${codId}`,
        succeededAt: day6,
      },
    });
    await ensureAccountsAndPostAt(
      prisma,
      day6,
      refundJournal({ subOrderId: codId, sellerId }, amounts(2000n), 'full', {
        buyerAccountId,
        minor: 2000n,
      }),
    );
    await ensureAccountsAndPostAt(
      prisma,
      day6,
      commissionReversalJournal({ subOrderId: codId, sellerId }, amounts(2000n), 200n),
    );

    const res = await rollupDay(prisma, '2026-12-06', new Date('2026-12-06T23:00:00.000Z'));
    expect(res.platform.paidParcels).toBe(2);
    expect(res.platform.buyerPaidMinor).toBe(3500n);
    expect(res.platform.refundsMinor).toBe(2000n);
    const chk = await checkAndFinalizeDay(
      prisma,
      '2026-12-06',
      new Date('2026-12-09T00:00:00.000Z'),
    );
    expect(chk.mismatches).toEqual([]);
    expect(chk).toMatchObject({ finalized: true, ledgerOk: true });
  });
});

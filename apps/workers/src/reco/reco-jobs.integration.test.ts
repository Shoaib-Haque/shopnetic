import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { runRecoHourly } from './reco-lists.js';
import { runRecoNightly } from './reco-pairs.js';
import { parseRecoRunArgs } from '../scripts/reco-run.js';
import { recordRecoJobRun } from './reco-job-run.js';

/** The jobs rewrite whole tables: only on a database whose name contains "scratch". */
const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');
const MIN = 60_000;
const DAY = 86_400_000;

/** A fixed "now" far ahead, so only this test's orders, views and report rows are in the windows. */
const NOW = new Date('2031-03-10T12:00:00Z');
const at = (msBack: number) => new Date(NOW.getTime() - msBack);

interface Item {
  productId: string;
  variantId: string;
  offerId: string;
  sellerId: string;
  categoryId: string;
}

/** plan/52 RC1: hourly lists (RC-T17) and nightly pairs (RC-T18, RC-T24) from paid orders and views. */
describe.skipIf(!scratch)('Recommendations jobs (integration, plan/52 RC1)', () => {
  const prisma = getPrismaClient();
  const accounts: string[] = [];
  const orders: string[] = [];
  const subOrders: string[] = [];
  const visitors: string[] = [];
  const reportDays: Date[] = [];
  let A: Item, B: Item, C: Item, D: Item;

  /** Active products with an active offer, so the jobs keep them. */
  beforeAll(async () => {
    const items = await prisma.$queryRaw<Item[]>`
      SELECT DISTINCT ON (p."id") p."id"::text AS "productId", v."id"::text AS "variantId",
             o."id"::text AS "offerId", o."seller_id"::text AS "sellerId",
             p."category_id"::text AS "categoryId"
      FROM "inventory"."offer" o
      JOIN "catalog"."variant" v ON v."id" = o."variant_id" AND v."deleted_at" IS NULL
      JOIN "catalog"."product" p ON p."id" = v."product_id"
      WHERE o."status"::text = 'active' AND o."deleted_at" IS NULL AND o."currency" = 'USD'
        AND p."status"::text = 'active' AND p."deleted_at" IS NULL
      ORDER BY p."id", o."id"
      LIMIT 4`;
    if (items.length < 4) throw new Error('scratch DB needs 4 active products (run the seed)');
    [A, B, C, D] = [items[0]!, items[1]!, items[2]!, items[3]!];
  });

  afterAll(async () => {
    await prisma.paymentCapture.deleteMany({ where: { subOrderId: { in: subOrders } } });
    await prisma.order.deleteMany({ where: { id: { in: orders } } });
    await prisma.recoVisitor.deleteMany({ where: { id: { in: visitors } } });
    await prisma.account.deleteMany({ where: { id: { in: accounts } } });
    await prisma.dailyProductReport.deleteMany({ where: { day: { in: reportDays } } });
    // Derived rows built from this test's data.
    await prisma.recoProductList.deleteMany({});
    await prisma.recoProductPair.deleteMany({});
    await prisma.recoTermProduct.deleteMany({});
    await prisma.recoSimilarProduct.deleteMany({});
    await prisma.$disconnect();
  });

  const buyer = async () => {
    const id = randomUUID();
    await prisma.account.create({ data: { id, email: `b-${id}@rc1.test`, plane: 'marketplace' } });
    accounts.push(id);
    return id;
  };

  /** One order with one seller part per item; `paid` adds a succeeded card capture. */
  const order = async (
    accountId: string,
    items: Item[],
    placedAt: Date,
    paid = true,
    state = 'CA',
  ) => {
    const orderId = randomUUID();
    orders.push(orderId);
    await prisma.order.create({
      data: {
        id: orderId,
        accountId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: `o-${orderId}`,
        orderNumber: `RC1-${orderId.slice(0, 8)}`,
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        discountTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: { state },
        placedAt,
      },
    });
    for (const item of items) {
      const subId = randomUUID();
      subOrders.push(subId);
      await prisma.subOrder.create({
        data: {
          id: subId,
          orderId,
          sellerId: item.sellerId,
          sellerNameSnapshot: 'RC1 shop',
          itemsSubtotalMinor: 1000n,
          shippingMinor: 0n,
          taxMinor: 0n,
          totalMinor: 1000n,
          lines: {
            create: {
              offerId: item.offerId,
              variantId: item.variantId,
              productId: item.productId,
              titleSnapshot: { en: 'RC1 item' },
              qty: 1,
              unitPriceMinor: 1000n,
              lineTotalMinor: 1000n,
              taxMinor: 0n,
            },
          },
        },
      });
      if (paid) {
        await prisma.paymentCapture.create({
          data: {
            subOrderId: subId,
            amountMinor: 1000n,
            feeMinor: 0n,
            currency: 'USD',
            status: 'succeeded',
            idempotencyKey: `cap-${subId}`,
            succeededAt: new Date(placedAt.getTime() + MIN),
          },
        });
      }
    }
  };

  const visitor = async (accountId: string | null) => {
    const v = await prisma.recoVisitor.create({
      data: { tokenHash: randomBytes(32).toString('hex'), accountId, lastSeenAt: NOW },
    });
    visitors.push(v.id);
    return v.id;
  };

  const view = (visitorId: string, visitId: string, productId: string, createdAt: Date) =>
    prisma.recoProductView.create({
      data: { visitorId, visitId, productId, source: 'direct', createdAt },
    });

  it('writes best-seller lists from the report table, refunds taken off', async () => {
    const today = new Date(Date.UTC(2031, 2, 10));
    const tenDaysAgo = new Date(Date.UTC(2031, 1, 28));
    reportDays.push(today, tenDaysAgo);
    await prisma.dailyProductReport.deleteMany({ where: { day: { in: reportDays } } });
    const row = (day: Date, item: Item, units: number, refundedUnits: number) => ({
      day,
      sellerId: item.sellerId,
      productId: item.productId,
      variantId: item.variantId,
      categoryId: item.categoryId,
      units,
      refundedUnits,
    });
    await prisma.dailyProductReport.createMany({
      data: [
        row(today, A, 5, 1),
        row(today, B, 2, 0),
        row(today, D, 3, 3), // fully refunded: not listed
        row(tenDaysAgo, C, 9, 0), // outside 7 days, inside 30
      ],
    });
    const buyerCa = await buyer();
    const buyerTx = await buyer();
    await order(buyerCa, [A], at(DAY));
    await order(buyerCa, [A, B], at(2 * DAY));
    await order(buyerTx, [B], at(3 * DAY), true, 'tx');
    await order(buyerTx, [C], at(3 * DAY), false, 'TX'); // not paid

    const result = await runRecoHourly(prisma, NOW);
    expect(result.written.trending_7d).toBe(2);

    const list = (
      list: 'trending_7d' | 'popular_now' | 'best_category_30d' | 'top_state_30d',
      scope: string,
    ) => prisma.recoProductList.findMany({ where: { list, scope }, orderBy: { rank: 'asc' } });

    expect((await list('trending_7d', 'global')).map((r) => [r.productId, r.score])).toEqual([
      [A.productId, 4],
      [B.productId, 2],
    ]);
    expect((await list('popular_now', 'global')).map((r) => r.productId)).toEqual([
      A.productId,
      B.productId,
    ]);
    // C counts in 30 days for its category and for every parent category.
    const cat = await list('best_category_30d', C.categoryId);
    expect(cat.map((r) => r.productId)).toContain(C.productId);
    const parents = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT a."id"::text AS "id" FROM "catalog"."category" a, "catalog"."category" c
      WHERE c."id" = ${C.categoryId}::uuid AND a."path" @> c."path" AND a."id" <> c."id"`;
    for (const p of parents) {
      expect((await list('best_category_30d', p.id)).map((r) => r.productId)).toContain(
        C.productId,
      );
    }
    expect((await list('top_state_30d', 'CA')).map((r) => [r.productId, r.score])).toEqual([
      [A.productId, 2],
      [B.productId, 1],
    ]);
    // The state is upper-cased; an unpaid order is left out.
    expect((await list('top_state_30d', 'TX')).map((r) => r.productId)).toEqual([B.productId]);
  });

  it('writes pairs only with enough different people, and term products from the same visit', async () => {
    const b1 = await buyer();
    const b2 = await buyer();
    const b3 = await buyer();
    // Bought together: A + B in one order by 3 buyers; A + D by 1 buyer only.
    for (const b of [b1, b2, b3]) await order(b, [A, B], at(10 * DAY));
    await order(b1, [A, D], at(11 * DAY));
    // Also bought: C in a later order by b1 and b2 (within 90 days); by b3 after 120 days.
    await order(b1, [C], at(5 * DAY));
    await order(b2, [C], at(6 * DAY));
    await order(b3, [C], at(130 * DAY));

    // Also viewed: A + D in one visit by 3 visitors; A + C by 2 visitors.
    for (let i = 0; i < 3; i++) {
      const v = await visitor(null);
      const visit = randomUUID();
      await view(v, visit, A.productId, at(DAY));
      await view(v, visit, D.productId, at(DAY - MIN));
      if (i < 2) await view(v, visit, C.productId, at(DAY - 2 * MIN));
    }

    // Term products: 3 buyers search "tee" and order B in the same visit; a 4th orders a day later.
    const termBuyers = [await buyer(), await buyer(), await buyer(), await buyer()];
    for (const [i, b] of termBuyers.entries()) {
      const v = await visitor(b);
      const visit = randomUUID();
      const searchedAt = at(20 * DAY);
      await prisma.recoSearchEvent.create({
        data: {
          visitorId: v,
          visitId: visit,
          termNorm: 'tee',
          resultCount: 4,
          createdAt: searchedAt,
        },
      });
      await view(v, visit, B.productId, new Date(searchedAt.getTime() + MIN));
      const placedAt = new Date(searchedAt.getTime() + (i < 3 ? 10 * MIN : DAY));
      await order(b, [B], placedAt);
    }

    const result = await runRecoNightly(prisma, NOW);
    expect(result.failed).toEqual([]);

    const pair = (kind: 'bought_together' | 'also_bought' | 'also_viewed', a: Item, b: Item) =>
      prisma.recoProductPair.findUnique({
        where: {
          productId_kind_relatedProductId: {
            productId: a.productId,
            kind,
            relatedProductId: b.productId,
          },
        },
      });

    // A + B together: 3 earlier buyers + the 1 buyer of the first test = at least 3.
    expect((await pair('bought_together', A, B))?.evidence).toBeGreaterThanOrEqual(3);
    expect((await pair('bought_together', B, A))?.evidence).toBeGreaterThanOrEqual(3);
    expect(await pair('bought_together', A, D)).toBeNull();
    expect((await pair('also_bought', A, C))?.evidence).toBe(2);
    expect((await pair('also_bought', C, A))?.evidence).toBe(2);

    const viewed = await pair('also_viewed', A, D);
    expect(viewed?.evidence).toBe(3);
    // 3 co-visits / sqrt(3 visits of A × 3 visits of D) = 1.
    expect(viewed?.score).toBeCloseTo(1, 5);
    expect(await pair('also_viewed', A, C)).toBeNull();

    const terms = await prisma.recoTermProduct.findMany({ where: { termNorm: 'tee' } });
    expect(terms.map((t) => [t.productId, t.evidence])).toEqual([[B.productId, 3]]);
  });

  it('keeps similar products in the same category and price band, never the product itself', async () => {
    await runRecoNightly(prisma, NOW);
    const rows = await prisma.$queryRaw<Array<{ same: boolean; inBand: boolean }>>`
      SELECT pa."category_id" = pb."category_id" AS "same",
             (SELECT MIN(b."winning_price_minor") FROM "inventory"."buybox" b
                JOIN "catalog"."variant" v ON v."id" = b."variant_id" AND v."deleted_at" IS NULL
               WHERE v."product_id" = s."similar_product_id")
             BETWEEN 0.7 * (SELECT MIN(b."winning_price_minor") FROM "inventory"."buybox" b
                JOIN "catalog"."variant" v ON v."id" = b."variant_id" AND v."deleted_at" IS NULL
               WHERE v."product_id" = s."product_id")
             AND 1.3 * (SELECT MIN(b."winning_price_minor") FROM "inventory"."buybox" b
                JOIN "catalog"."variant" v ON v."id" = b."variant_id" AND v."deleted_at" IS NULL
               WHERE v."product_id" = s."product_id") AS "inBand"
      FROM "reco"."similar_product" s
      JOIN "catalog"."product" pa ON pa."id" = s."product_id"
      JOIN "catalog"."product" pb ON pb."id" = s."similar_product_id"`;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.same && r.inBand)).toBe(true);
    const counts = await prisma.$queryRaw<Array<{ n: number }>>`
      SELECT COUNT(*)::int AS "n" FROM "reco"."similar_product" GROUP BY "product_id" ORDER BY 1 DESC LIMIT 1`;
    expect(counts[0]?.n ?? 0).toBeLessThanOrEqual(12);
  });

  it('reco:run takes --job=hourly or --job=nightly only', () => {
    expect(parseRecoRunArgs(['--job=hourly'])).toBe('hourly');
    expect(parseRecoRunArgs(['--', '--job=nightly'])).toBe('nightly');
    expect(() => parseRecoRunArgs(['--job=weekly'])).toThrow(/Usage/);
  });

  it('a new category is a repeat purchase unless staff say otherwise (RC-T30)', async () => {
    const c = await prisma.category.findFirstOrThrow({ select: { repeatPurchase: true } });
    expect(c.repeatPurchase).toBe(true);
  });

  it('records each run; a kind that drops from 100+ rows a day before to 0 raises one issue a day (RC-T20)', async () => {
    const tag = randomUUID();
    const base = {
      job: 'nightly' as const,
      failed: [],
      correlationId: `test:${tag}`,
    };
    try {
      await recordRecoJobRun(prisma, {
        ...base,
        startedAt: at(DAY + 5 * MIN),
        finishedAt: at(DAY),
        written: { bought_together: 150, also_viewed: 40 },
      });
      // Too recent to compare with (10 hours ago): never the "day before".
      await recordRecoJobRun(prisma, {
        ...base,
        startedAt: at(10 * 60 * MIN),
        finishedAt: at(10 * 60 * MIN - MIN),
        written: { bought_together: 0, also_viewed: 0 },
      });
      const now = { ...base, startedAt: at(MIN), finishedAt: NOW };
      expect(
        await recordRecoJobRun(prisma, {
          ...now,
          written: { bought_together: 0, also_viewed: 0, similar_product: 0 },
        }),
      ).toEqual(['bought_together']);
      // Same day again: still one open issue.
      await recordRecoJobRun(prisma, { ...now, written: { bought_together: 0 } });

      const issues = await prisma.reconciliationIssue.findMany({
        where: {
          kind: 'reco_job_empty',
          ourRef: { startsWith: 'nightly:' },
          day: new Date('2031-03-10'),
        },
      });
      expect(issues.map((i) => i.ourRef)).toEqual(['nightly:bought_together:2031-03-10']);
      expect(issues[0]?.expectedMinor).toBeNull();
      expect(issues[0]?.note).toContain('150');
      const runs = await prisma.recoJobRun.findMany({
        where: { correlationId: `test:${tag}` },
        orderBy: { finishedAt: 'asc' },
      });
      expect(runs).toHaveLength(4);
      expect(runs[0]?.counts).toEqual({ bought_together: 150, also_viewed: 40 });
    } finally {
      await prisma.recoJobRun.deleteMany({ where: { correlationId: `test:${tag}` } });
      await prisma.reconciliationIssue.deleteMany({
        where: { kind: 'reco_job_empty', day: new Date('2031-03-10') },
      });
    }
  });
});

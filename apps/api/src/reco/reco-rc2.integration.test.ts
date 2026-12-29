import { RECO_RAIL_MIN } from '@shopnetic/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import {
  RECO_CACHE_VERSION_KEY,
  searchDocumentSchema,
  type RecoRailItem,
  type RecoRailsQuery,
  type SearchDocument,
} from '@shopnetic/contracts';
import type { ApiEnv } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';
import type { SearchService } from '../search/search.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { hashOpaqueToken } from '../identity/opaque-token.js';
import { AuditService } from '../audit/audit.service.js';
import { RecoAdminService } from './reco-admin.service.js';
import { RecoService } from './reco.service.js';
import { RecoRailsService } from './reco-rails.service.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(dbUrl && new URL(dbUrl).pathname.includes('scratch'));

/** Its own Redis database (15), so test cache keys never mix with the dev API's (database 0). */
function testRedisUrl(): string {
  const url = new URL(process.env['REDIS_URL'] ?? 'redis://localhost:6380');
  url.pathname = '/15';
  return url.toString();
}

interface Shown {
  id: string;
  sellerId: string;
  categoryId: string;
  kind: string;
}

const DAY = 86_400_000;

/** plan/52 RC2: every rail, fallback and filter of `GET /reco/v1/rails`, and compare (RC-T22..T27). */
describe.skipIf(!runDb)('Recommendations RC2: rails (integration)', () => {
  let prisma: PrismaClient;
  let redis: RedisService;
  let service: RecoRailsService;
  let all: Shown[] = [];
  /** Products the fake search index calls out of stock. */
  const outOfStock = new Set<string>();
  const accounts: string[] = [];
  const orders: string[] = [];
  const subOrders: string[] = [];
  const visitors: string[] = [];
  let pools = new Map<string, Shown[]>();

  const card = (p: Shown): SearchDocument =>
    searchDocumentSchema.parse({
      id: p.id,
      variantId: randomUUID(),
      productId: p.id,
      sku: 'SKU',
      slug: `p-${p.id.slice(0, 8)}`,
      titleI18n: { en: 'Item' },
      title: 'Item',
      categoryId: p.categoryId,
      priceRangeMinor: { min: 100, max: 100 },
      isDigital: p.kind !== 'physical',
      productKind: p.kind,
      createdAt: 0,
      updatedAt: 0,
    });

  /** Takes `n` unused products, at most 3 of one seller; `where` narrows the choice. */
  const take = (n: number, where: (p: Shown) => boolean = () => true): string[] => {
    const out: string[] = [];
    const sellers = [...pools.keys()].sort(
      (a, b) => (pools.get(b)?.length ?? 0) - (pools.get(a)?.length ?? 0),
    );
    for (const seller of sellers) {
      const pool = pools.get(seller) ?? [];
      let fromSeller = 0;
      for (let i = 0; i < pool.length && out.length < n && fromSeller < 3; ) {
        const p = pool[i];
        if (p && where(p)) {
          out.push(p.id);
          pool.splice(i, 1);
          fromSeller++;
        } else i++;
      }
      if (out.length >= n) break;
    }
    if (out.length < n)
      throw new Error(`scratch DB has too few shown products (${out.length}/${n})`);
    return out;
  };
  const byId = (id: string): Shown => {
    const p = all.find((x) => x.id === id);
    if (!p) throw new Error('unknown product');
    return p;
  };

  const ctx = (
    over: { visitorToken?: string | null; accountId?: string | null; now?: Date } = {},
  ) => ({
    visitorToken: over.visitorToken ?? null,
    accountId: over.accountId ?? null,
    ...(over.now ? { now: over.now } : {}),
  });
  const rails = async (query: RecoRailsQuery, c = ctx()) => (await service.rails(query, c)).rails;
  const railOf = (list: RecoRailItem[], rail: RecoRailItem['rail']) =>
    list.find((r) => r.rail === rail);
  const idsOf = (r: RecoRailItem | undefined) => r?.products.map((p) => p.productId) ?? [];

  const pairs = (
    kind: 'bought_together' | 'also_bought' | 'also_viewed',
    from: string,
    to: string[],
  ) =>
    prisma.recoProductPair.createMany({
      data: to.map((id, i) => ({
        productId: from,
        relatedProductId: id,
        kind,
        score: 100 - i,
        evidence: 5,
      })),
    });
  const list = (
    kind: 'trending_7d' | 'popular_now' | 'best_category_30d' | 'top_state_30d',
    scope: string,
    ids: string[],
  ) =>
    prisma.recoProductList.createMany({
      data: ids.map((productId, i) => ({
        list: kind,
        scope,
        productId,
        rank: i + 1,
        score: 100 - i,
      })),
    });

  const account = async () => {
    const a = await prisma.account.create({
      data: { email: `rc2-${randomUUID()}@test.local`, plane: 'marketplace', status: 'active' },
    });
    accounts.push(a.id);
    return a.id;
  };
  const visitor = async (accountId: string | null, personalised = true) => {
    const token = randomBytes(32).toString('base64url');
    const v = await prisma.recoVisitor.create({
      data: { tokenHash: hashOpaqueToken(token), accountId, personalised },
    });
    visitors.push(v.id);
    return { token, id: v.id };
  };
  const views = async (visitorId: string, productIds: string[], newest: Date) => {
    const visitId = randomUUID();
    await prisma.recoProductView.createMany({
      data: productIds.map((productId, i) => ({
        visitorId,
        productId,
        visitId,
        source: 'direct' as const,
        createdAt: new Date(newest.getTime() - i * 60_000),
      })),
    });
  };

  /** A paid (captured) order of the buyer, one seller part per product. */
  const order = async (
    accountId: string,
    productIds: string[],
    placedAt: Date,
    opts: { status?: 'delivered' | 'cancelled'; paid?: boolean } = {},
  ) => {
    const orderId = randomUUID();
    orders.push(orderId);
    const orderNumber = `RC2-${orderId.slice(0, 8)}`;
    await prisma.order.create({
      data: {
        id: orderId,
        accountId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: `o-${orderId}`,
        orderNumber,
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        discountTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: { state: 'OR' },
        placedAt,
      },
    });
    for (const productId of productIds) {
      const offer = await prisma.$queryRaw<
        Array<{ offer_id: string; variant_id: string; seller_id: string }>
      >`
        SELECT o."id"::text AS "offer_id", o."variant_id"::text AS "variant_id", o."seller_id"::text AS "seller_id"
        FROM "inventory"."offer" o JOIN "catalog"."variant" v ON v."id" = o."variant_id"
        WHERE v."product_id" = ${productId}::uuid ORDER BY o."id" LIMIT 1`;
      const o = offer[0];
      if (!o) throw new Error('product without offer');
      const subId = randomUUID();
      subOrders.push(subId);
      await prisma.subOrder.create({
        data: {
          id: subId,
          orderId,
          sellerId: o.seller_id,
          sellerNameSnapshot: 'RC2 shop',
          status: opts.status ?? 'delivered',
          itemsSubtotalMinor: 1000n,
          shippingMinor: 0n,
          taxMinor: 0n,
          totalMinor: 1000n,
          lines: {
            create: {
              offerId: o.offer_id,
              variantId: o.variant_id,
              productId,
              titleSnapshot: { en: 'RC2 item' },
              qty: 1,
              unitPriceMinor: 1000n,
              lineTotalMinor: 1000n,
              taxMinor: 0n,
            },
          },
        },
      });
      if (opts.paid ?? true) {
        await prisma.paymentCapture.create({
          data: {
            subOrderId: subId,
            amountMinor: 1000n,
            feeMinor: 0n,
            currency: 'USD',
            status: 'succeeded',
            idempotencyKey: `cap-${subId}`,
            succeededAt: placedAt,
          },
        });
      }
    }
    return orderNumber;
  };

  const clearDerived = async () => {
    await prisma.recoProductPair.deleteMany({});
    await prisma.recoProductList.deleteMany({});
    await prisma.recoTermProduct.deleteMany({});
    await prisma.recoSimilarProduct.deleteMany({});
    await prisma.recoHiddenProduct.deleteMany({});
    await prisma.recoRailSetting.updateMany({ data: { enabled: true } });
  };

  beforeAll(async () => {
    prisma = getPrismaClient();
    redis = new RedisService({ REDIS_URL: testRedisUrl() } as ApiEnv);
    await redis.onModuleInit();
    const search = {
      findInStockByProductIds: async (ids: readonly string[]) =>
        ids.filter((id) => !outOfStock.has(id)).map((id) => card(byId(id))),
    } as SearchService;
    service = new RecoRailsService(
      prisma as PrismaService,
      redis,
      search,
      new ShippingPriceService(prisma as PrismaService),
    );
    all = await prisma.$queryRaw<Shown[]>`
      SELECT p."id"::text AS "id", p."category_id"::text AS "categoryId", p."kind"::text AS "kind",
             (ARRAY_AGG(b."winning_seller_id"::text ORDER BY b."winning_price_minor"))[1] AS "sellerId"
      FROM "catalog"."product" p
      JOIN "catalog"."variant" v ON v."product_id" = p."id" AND v."deleted_at" IS NULL
      JOIN "inventory"."buybox" b ON b."variant_id" = v."id"
      JOIN "inventory"."offer" o ON o."id" = b."winning_offer_id" AND o."status"::text = 'active' AND o."deleted_at" IS NULL
      WHERE p."status"::text = 'active' AND p."deleted_at" IS NULL
      GROUP BY p."id" ORDER BY p."id"`;
  });

  beforeEach(async () => {
    pools = new Map();
    for (const p of all) pools.set(p.sellerId, [...(pools.get(p.sellerId) ?? []), p]);
    outOfStock.clear();
    await clearDerived();
    await redis.client.flushdb();
  });

  afterEach(async () => {
    await clearDerived();
  });

  afterAll(async () => {
    await clearDerived();
    await prisma.paymentCapture.deleteMany({ where: { subOrderId: { in: subOrders } } });
    await prisma.order.deleteMany({ where: { id: { in: orders } } });
    await prisma.recoVisitor.deleteMany({ where: { id: { in: visitors } } });
    await prisma.recoAccountPref.deleteMany({ where: { accountId: { in: accounts } } });
    await prisma.address.deleteMany({ where: { accountId: { in: accounts } } });
    await prisma.account.deleteMany({ where: { id: { in: accounts } } });
    await redis.client.flushdb();
    await redis.onModuleDestroy();
    await prisma.$disconnect();
  });

  it('product page: each rail from its own list, the similar fallback, no page product, no repeats', async () => {
    // The page product's seller has the most products, so "More from this seller" can fill.
    const [page] = take(1);
    const P = byId(page ?? '');
    const together = take(4);
    const alsoBought = take(4);
    const alsoViewed = take(2); // too few: the rail falls back to similar
    const similar = take(4);
    const bestCat = take(4);
    await pairs('bought_together', P.id, together);
    await pairs('also_bought', P.id, alsoBought);
    await pairs('also_viewed', P.id, alsoViewed);
    await prisma.recoSimilarProduct.createMany({
      data: similar.map((id, i) => ({ productId: P.id, similarProductId: id, score: 10 - i })),
    });
    await list('best_category_30d', P.categoryId, bestCat);
    const v = await visitor(null);
    const recent = take(4);
    await views(v.id, recent, new Date());

    const out = await rails({ surface: 'pdp', productId: P.id }, ctx({ visitorToken: v.token }));
    expect(out.map((r) => r.rail)).toEqual([
      'bought_together',
      'also_bought',
      'also_viewed',
      'more_from_seller',
      'best_in_category',
      'recently_viewed',
    ]);
    expect(idsOf(railOf(out, 'bought_together'))).toEqual(together);
    expect(railOf(out, 'bought_together')?.reason).toEqual({
      source: 'bought_together',
      fallback: false,
    });
    expect(idsOf(railOf(out, 'also_bought'))).toEqual(alsoBought);
    expect(railOf(out, 'also_viewed')?.reason).toEqual({ source: 'similar', fallback: true });
    expect(idsOf(railOf(out, 'also_viewed'))).toEqual(similar);
    expect(idsOf(railOf(out, 'best_in_category'))).toEqual(bestCat);
    expect(idsOf(railOf(out, 'recently_viewed'))).toEqual(recent);
    // More from this seller: one seller, no cap of 3; the page product is never in a rail.
    const seller = railOf(out, 'more_from_seller');
    expect(seller?.products.length).toBeGreaterThanOrEqual(4);
    expect(new Set(seller?.products.map((p) => byId(p.productId).sellerId))).toEqual(
      new Set([P.sellerId]),
    );
    const shownIds = out.flatMap(idsOf);
    expect(shownIds).not.toContain(P.id);
    expect(new Set(shownIds).size).toBe(shownIds.length);
  });

  it('more from this seller leaves out a product where the seller wins only a dearer variant', async () => {
    const [page] = take(1);
    const P = byId(page ?? '');
    // A product with 2+ variants: the cheapest goes to another seller, the dearest to the page's.
    const rows = await prisma.$queryRaw<
      Array<{ product_id: string; variant_id: string; seller_id: string | null }>
    >`
      SELECT v."product_id"::text AS "product_id", b."variant_id"::text AS "variant_id",
             b."winning_seller_id"::text AS "seller_id"
      FROM "inventory"."buybox" b JOIN "catalog"."variant" v ON v."id" = b."variant_id" AND v."deleted_at" IS NULL
      WHERE b."winning_offer_id" IS NOT NULL AND v."product_id" <> ${P.id}::uuid AND v."product_id" IN (
        SELECT v2."product_id" FROM "inventory"."buybox" b2
        JOIN "catalog"."variant" v2 ON v2."id" = b2."variant_id" AND v2."deleted_at" IS NULL
        WHERE b2."winning_offer_id" IS NOT NULL GROUP BY v2."product_id" HAVING COUNT(*) >= 2)
      ORDER BY v."product_id", b."winning_price_minor" ASC NULLS LAST, b."variant_id"`;
    const productId = rows[0]?.product_id;
    const variants = rows.filter((r) => r.product_id === productId);
    const cheapest = variants[0];
    const dearest = variants[variants.length - 1];
    const other = all.find((x) => x.sellerId !== P.sellerId)?.sellerId;
    if (!productId || !cheapest || !dearest || !other || cheapest === dearest) {
      throw new Error('scratch DB needs a product with 2 or more variants and 2 sellers');
    }
    // Ranked first by sales, so the old rule would have put it at the top of the rail.
    await list('trending_7d', 'global', [productId]);
    await prisma.buybox.update({
      where: { variantId: cheapest.variant_id },
      data: { winningSellerId: other },
    });
    await prisma.buybox.update({
      where: { variantId: dearest.variant_id },
      data: { winningSellerId: P.sellerId },
    });
    try {
      const out = await rails({ surface: 'pdp', productId: P.id });
      expect(railOf(out, 'more_from_seller')).toBeDefined();
      expect(idsOf(railOf(out, 'more_from_seller'))).not.toContain(productId);
    } finally {
      for (const v of [cheapest, dearest]) {
        await prisma.buybox.update({
          where: { variantId: v.variant_id },
          data: { winningSellerId: v.seller_id },
        });
      }
    }
  });

  it('bought together falls back to also bought; then also bought falls back without repeating', async () => {
    const [page] = take(1);
    const P = byId(page ?? '');
    await pairs('bought_together', P.id, take(2));
    const alsoBought = take(4);
    await pairs('also_bought', P.id, alsoBought);
    const bestCat = take(4);
    await list('best_category_30d', P.categoryId, bestCat);

    const out = await rails({ surface: 'pdp', productId: P.id });
    expect(railOf(out, 'bought_together')).toMatchObject({
      reason: { source: 'also_bought', fallback: true },
    });
    expect(idsOf(railOf(out, 'bought_together'))).toEqual(alsoBought);
    // "Customers also bought" may not repeat them: it goes to best in category.
    expect(railOf(out, 'also_bought')?.reason).toEqual({
      source: 'best_in_category',
      fallback: true,
    });
    expect(idsOf(railOf(out, 'also_bought'))).toEqual(bestCat);
    expect(railOf(out, 'best_in_category')).toBeUndefined();
  });

  it('leaves out hidden, not shown, out-of-stock and left-out products, and switched-off rails', async () => {
    const [page] = take(1);
    const P = byId(page ?? '');
    const together = take(8);
    const [hidden, outStock, leftOut] = together;
    await pairs('bought_together', P.id, [randomUUID(), ...together]);
    await prisma.recoHiddenProduct.create({
      data: { productId: hidden ?? '', note: 'test', hiddenBy: randomUUID() },
    });
    outOfStock.add(outStock ?? '');

    const out = await rails({ surface: 'pdp', productId: P.id, exclude: [leftOut ?? ''] });
    expect(idsOf(railOf(out, 'bought_together'))).toEqual(together.slice(3));

    await prisma.recoRailSetting.update({
      where: { rail: 'bought_together' },
      data: { enabled: false },
    });
    await redis.client.flushdb();
    expect(
      railOf(await rails({ surface: 'pdp', productId: P.id }), 'bought_together'),
    ).toBeUndefined();
  });

  it('category page: best sellers, else the parent category with its name', async () => {
    const rows = await prisma.$queryRaw<
      Array<{ id: string; parent_id: string; parent_name: unknown }>
    >`
      SELECT c."id"::text AS "id", p."id"::text AS "parent_id", p."name_i18n" AS "parent_name"
      FROM "catalog"."category" c JOIN "catalog"."category" p ON p."id" = c."parent_id" AND p."deleted_at" IS NULL
      WHERE c."deleted_at" IS NULL AND c."path" IS NOT NULL
      ORDER BY c."id" LIMIT 1`;
    const row = rows[0];
    if (!row) throw new Error('no child category');
    const child = { id: row.id, parentId: row.parent_id, parentName: row.parent_name };
    const ids = take(4);
    await list('best_category_30d', child.parentId, ids);
    const [rail] = await rails({ surface: 'category', categoryId: child.id });
    expect(rail).toMatchObject({
      rail: 'best_in_category',
      reason: { source: 'best_in_parent_category', fallback: true },
      titleParams: { category: child.parentName },
    });
    expect(idsOf(rail)).toEqual(ids);

    await list('best_category_30d', child.id, take(4));
    await redis.client.flushdb();
    const [own] = await rails({ surface: 'category', categoryId: child.id });
    expect(own?.reason).toEqual({ source: 'best_in_category', fallback: false });
  });

  it('recently viewed: all browsers of the account, newest first; hidden when the switch is off', async () => {
    const [page] = take(1);
    const acc = await account();
    const phone = await visitor(acc);
    const laptop = await visitor(acc);
    const [a, b, c, d] = take(4);
    const now = new Date();
    await views(phone.id, [a ?? '', b ?? ''], new Date(now.getTime() - 10 * 60_000));
    await views(laptop.id, [c ?? '', d ?? ''], now);
    const q: RecoRailsQuery = { surface: 'pdp', productId: page ?? '' };

    const out = await rails(q, ctx({ visitorToken: laptop.token, accountId: acc }));
    expect(idsOf(railOf(out, 'recently_viewed'))).toEqual([c, d, a, b]);

    // A cookie linked to another account is not this person's history.
    const stranger = await account();
    expect(
      railOf(
        await rails(q, ctx({ visitorToken: laptop.token, accountId: stranger })),
        'recently_viewed',
      ),
    ).toBeUndefined();

    await prisma.recoAccountPref.create({ data: { accountId: acc, personalised: false } });
    expect(
      railOf(
        await rails(q, ctx({ visitorToken: laptop.token, accountId: acc })),
        'recently_viewed',
      ),
    ).toBeUndefined();
  });

  it('recently viewed has no seller cap (own history, owner 2026-12-23)', async () => {
    const [page] = take(1);
    const [seller] = [...pools.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
    const pool = pools.get(seller ?? '') ?? [];
    if (pool.length < 5) throw new Error('scratch DB needs 5 shown products of one seller');
    const mine = pool.splice(0, 5).map((p) => p.id);
    const acc = await account();
    const v = await visitor(acc);
    await views(v.id, mine, new Date());
    const out = await rails(
      { surface: 'pdp', productId: page ?? '' },
      ctx({ visitorToken: v.token, accountId: acc }),
    );
    expect(new Set(idsOf(railOf(out, 'recently_viewed')))).toEqual(new Set(mine));
  });

  it('home: a cleared history is forgotten at once, not after the cache time (RV-37)', async () => {
    const counts = new Map<string, number>();
    for (const p of all)
      if (p.kind === 'physical') counts.set(p.categoryId, (counts.get(p.categoryId) ?? 0) + 1);
    const [topCat] = [...counts].sort((x, y) => y[1] - x[1])[0] ?? [];
    const now = new Date();
    const acc = await account();
    const v = await visitor(acc);
    const inCat = all.filter((p) => p.categoryId === topCat).map((p) => p.id);
    await views(v.id, inCat.slice(0, 2), new Date(now.getTime() - DAY));
    const created = await prisma.product.findMany({
      where: { id: { in: inCat } },
      select: { id: true, createdAt: true },
    });
    try {
      await prisma.product.updateMany({
        where: { id: { in: inCat } },
        data: { createdAt: new Date(now.getTime() - 2 * DAY) },
      });
      const home = () =>
        rails({ surface: 'home' }, ctx({ visitorToken: v.token, accountId: acc, now }));
      expect((await home()).map((r) => r.rail)).toContain('new_in_categories');
      await new RecoService(prisma as PrismaService).clearAccountHistory(acc);
      expect(await home()).toEqual([]);
    } finally {
      for (const p of created) {
        await prisma.product.update({ where: { id: p.id }, data: { createdAt: p.createdAt } });
      }
    }
  });

  it('home: inspired, buy again, deals and new in categories; none with the switch off', async () => {
    // A category with enough shown physical products for the personal rails.
    const counts = new Map<string, number>();
    for (const p of all)
      if (p.kind === 'physical') counts.set(p.categoryId, (counts.get(p.categoryId) ?? 0) + 1);
    const [topCat] = [...counts].sort((x, y) => y[1] - x[1])[0] ?? [];
    if (!topCat) throw new Error('no category');
    const now = new Date();
    const acc = await account();
    const v = await visitor(acc);
    const browsed = take(2, (p) => p.categoryId === topCat);
    await views(v.id, browsed, new Date(now.getTime() - DAY));
    const inspired = take(4, (p) => p.categoryId !== topCat);
    await list('best_category_30d', topCat, inspired);

    // Buy again: 4 paid physical lines; a cancelled one and an unpaid one are left out.
    const bought = take(4, (p) => p.kind === 'physical');
    for (const [i, id] of bought.entries())
      await order(acc, [id], new Date(now.getTime() - (i + 2) * DAY));
    const [cancelled] = take(1, (p) => p.kind === 'physical');
    await order(acc, [cancelled ?? ''], new Date(now.getTime() - DAY), { status: 'cancelled' });
    const [unpaid] = take(1, (p) => p.kind === 'physical');
    await order(acc, [unpaid ?? ''], new Date(now.getTime() - DAY), { paid: false });

    // What was ordered can push the viewed category out of the top ones, so each has the same list.
    const ordered = [...bought, cancelled ?? '', unpaid ?? ''].map((id) => byId(id).categoryId);
    for (const c of new Set(ordered.filter((c) => c !== topCat)))
      await list('best_category_30d', c, inspired);

    // Deals and new: 4 products of the top category on an offer sale, added 2 days ago.
    const inCat = all
      .filter((p) => p.categoryId === topCat && !browsed.includes(p.id))
      .map((p) => p.id);
    const saved = await prisma.$queryRaw<
      Array<{ offer_id: string; sale: bigint | null; starts: Date | null; ends: Date | null }>
    >`
      SELECT o."id"::text AS "offer_id", o."sale_price_minor" AS "sale", o."sale_starts_at" AS "starts", o."sale_ends_at" AS "ends"
      FROM "inventory"."buybox" b JOIN "catalog"."variant" v ON v."id" = b."variant_id"
      JOIN "inventory"."offer" o ON o."id" = b."winning_offer_id"
      WHERE v."product_id" = ANY(${inCat}::uuid[])`;
    const created = await prisma.product.findMany({
      where: { id: { in: inCat } },
      select: { id: true, createdAt: true },
    });
    try {
      await prisma.$executeRaw`
        UPDATE "inventory"."offer" SET "sale_price_minor" = GREATEST("price_minor" / 2, 1), "sale_starts_at" = NULL, "sale_ends_at" = NULL
        WHERE "id" = ANY(${saved.map((s) => s.offer_id)}::uuid[])`;
      await prisma.product.updateMany({
        where: { id: { in: inCat } },
        data: { createdAt: new Date(now.getTime() - 2 * DAY) },
      });

      const out = await rails(
        { surface: 'home' },
        ctx({ visitorToken: v.token, accountId: acc, now }),
      );
      expect(out.map((r) => r.rail)).toEqual(
        expect.arrayContaining(['inspired_by_browsing', 'buy_again']),
      );
      expect(idsOf(railOf(out, 'inspired_by_browsing'))).toEqual(inspired);
      expect(idsOf(railOf(out, 'buy_again'))).toEqual(bought);
      // Deals and new come from the top categories (viewed or ordered from, with sub-categories).
      const touched = [...browsed, ...bought, cancelled ?? '', unpaid ?? ''].map(
        (id) => byId(id).categoryId,
      );
      const allowed = new Set(
        (
          await prisma.$queryRaw<Array<{ id: string }>>`
            SELECT DISTINCT c."id"::text AS "id" FROM "catalog"."category" t, "catalog"."category" c
            WHERE t."id" = ANY(${touched}::uuid[]) AND (c."id" = t."id" OR c."path" <@ t."path")`
        ).map((r) => r.id),
      );
      for (const rail of ['deals_for_you', 'new_in_categories'] as const) {
        for (const p of railOf(out, rail)?.products ?? []) {
          expect(allowed.has(byId(p.productId).categoryId)).toBe(true);
        }
      }
      // Shown when the category still has enough products that no row above took; small seeds do not.
      if (inCat.filter((id) => !bought.includes(id)).length >= RECO_RAIL_MIN) {
        expect(railOf(out, 'deals_for_you') ?? railOf(out, 'new_in_categories')).toBeDefined();
      }

      // A guest with no cookie gets no personal rails; nor does the buyer with the switch off.
      expect(await rails({ surface: 'home' })).toEqual([]);
      await prisma.recoAccountPref.create({ data: { accountId: acc, personalised: false } });
      expect(
        await rails({ surface: 'home' }, ctx({ visitorToken: v.token, accountId: acc, now })),
      ).toEqual([]);
    } finally {
      for (const s of saved) {
        await prisma.offer.update({
          where: { id: s.offer_id },
          data: { salePriceMinor: s.sale, saleStartsAt: s.starts, saleEndsAt: s.ends },
        });
      }
      for (const c of created)
        await prisma.product.update({ where: { id: c.id }, data: { createdAt: c.createdAt } });
    }
  });

  it('popular near you: the default address state, else the last order; never for guests', async () => {
    const acc = await account();
    const near = take(4);
    await list('top_state_30d', 'WA', near);
    await list('top_state_30d', 'OR', take(4));
    await prisma.address.create({
      data: {
        accountId: acc,
        fullName: 'RC2 Buyer',
        line1: '1 Main St',
        city: 'Seattle',
        state: 'WA',
        postalCode: '98101',
        country: 'US',
        isDefault: true,
      },
    });
    const [rail] = await rails({ surface: 'home' }, ctx({ accountId: acc }));
    expect(rail).toMatchObject({ rail: 'popular_near_you', titleParams: { state: 'WA' } });
    expect(idsOf(rail)).toEqual(near);

    // No address: the last order's state (orders in these tests ship to OR).
    const other = await account();
    await order(other, take(1), new Date(), { paid: false });
    const fromOrder = await rails({ surface: 'home' }, ctx({ accountId: other }));
    expect(railOf(fromOrder, 'popular_near_you')?.titleParams).toEqual({ state: 'OR' });
    expect(await rails({ surface: 'home' })).toEqual([]);
  });

  it('buy again (orders page) leaves out downloads and categories bought once', async () => {
    const acc = await account();
    const now = new Date();
    const physical = take(5, (p) => p.kind === 'physical');
    const [oneTime, ...repeat] = physical;
    const digital = all.filter((p) => p.kind !== 'physical').map((p) => p.id);
    for (const id of [...physical, ...digital])
      await order(acc, [id], new Date(now.getTime() - DAY));
    const cat = byId(oneTime ?? '').categoryId;
    const sharing = repeat.filter((id) => byId(id).categoryId === cat);
    await prisma.category.update({ where: { id: cat }, data: { repeatPurchase: false } });
    try {
      const [rail] = await rails({ surface: 'orders' }, ctx({ accountId: acc }));
      const shownIds = idsOf(rail);
      for (const id of [oneTime, ...sharing, ...digital]) expect(shownIds).not.toContain(id);
      if (repeat.length - sharing.length >= 4) expect(rail?.rail).toBe('buy_again');
      // No account, no rail.
      expect(await rails({ surface: 'orders' })).toEqual([]);
    } finally {
      await prisma.category.update({ where: { id: cat }, data: { repeatPurchase: true } });
    }
  });

  it('cart: pairs of the cart items, else popular now; cart items are never suggested', async () => {
    const cart = take(2);
    const [a, b] = cart;
    const related = take(2);
    await pairs('bought_together', a ?? '', [b ?? '', ...related]);
    const popular = take(4);
    await list('popular_now', 'global', [a ?? '', ...popular]);

    const [rail] = await rails({ surface: 'cart', productIds: cart });
    expect(rail).toMatchObject({
      rail: 'cart_also_like',
      reason: { source: 'popular_now', fallback: true },
    });
    expect(idsOf(rail)).toEqual(popular);

    await pairs('also_bought', b ?? '', take(4));
    const [fromPairs] = await rails({ surface: 'cart', productIds: cart });
    expect(fromPairs?.reason).toEqual({ source: 'also_bought', fallback: true });

    // RC3: the cart sends variants; the same products are used and left out.
    const variants = await prisma.variant.findMany({
      where: { productId: { in: cart }, deletedAt: null },
      select: { id: true },
    });
    const [fromVariants] = await rails({ surface: 'cart', variantIds: variants.map((v) => v.id) });
    expect(fromVariants?.reason).toEqual({ source: 'also_bought', fallback: true });
    for (const id of cart) expect(idsOf(fromVariants)).not.toContain(id);

    // RC3: `rails` keeps only the rails asked for.
    expect(await rails({ surface: 'cart', productIds: cart, rails: ['popular_now'] })).toEqual([]);
    const only = await rails({ surface: 'cart', productIds: cart, rails: ['cart_also_like'] });
    expect(only.map((r) => r.rail)).toEqual(['cart_also_like']);
  });

  it("confirmation: pairs of the order's items; another buyer's order number gives nothing", async () => {
    const acc = await account();
    const [item] = take(1);
    const number = await order(acc, [item ?? ''], new Date());
    const together = take(4);
    await pairs('bought_together', item ?? '', together);

    const [rail] = await rails(
      { surface: 'confirmation', orderNumber: number },
      ctx({ accountId: acc }),
    );
    expect(rail).toMatchObject({
      rail: 'confirmation_also_got',
      reason: { source: 'bought_together', fallback: false },
    });
    expect(idsOf(rail)).toEqual(together);

    const other = await account();
    expect(
      await rails({ surface: 'confirmation', orderNumber: number }, ctx({ accountId: other })),
    ).toEqual([]);
    expect(await rails({ surface: 'confirmation', orderNumber: number })).toEqual([]);
  });

  it('search: products bought after the same search, by the stored form of the term', async () => {
    const ids = take(4);
    await prisma.recoTermProduct.createMany({
      data: ids.map((productId, i) => ({
        termNorm: 'running shoes',
        productId,
        score: 10 - i,
        evidence: 3,
      })),
    });
    const [rail] = await rails({ surface: 'search', q: '  Running   SHOES ' });
    expect(rail).toMatchObject({
      rail: 'searched_also_bought',
      titleParams: { term: 'running shoes' },
    });
    expect(idsOf(rail)).toEqual(ids);
    expect(await rails({ surface: 'search', q: 'nothing here' })).toEqual([]);
  });

  it('empty states: popular now, else trending', async () => {
    const trending = take(4);
    await list('trending_7d', 'global', trending);
    const [rail] = await rails({ surface: 'empty' });
    expect(rail).toMatchObject({
      rail: 'popular_now',
      reason: { source: 'trending', fallback: true },
    });
    expect(idsOf(rail)).toEqual(trending);
  });

  it('caches lists 10 minutes until a job bumps the version', async () => {
    const first = take(4);
    await list('popular_now', 'global', first);
    expect(idsOf((await rails({ surface: 'empty' }))[0])).toEqual(first);

    await prisma.recoProductList.deleteMany({ where: { list: 'popular_now' } });
    const second = take(4);
    await list('popular_now', 'global', second);
    expect(idsOf((await rails({ surface: 'empty' }))[0])).toEqual(first);
    expect(await redis.client.ttl(`reco:c:0:list:popular_now:global`)).toBeGreaterThan(590);

    await redis.client.incr(RECO_CACHE_VERSION_KEY);
    expect(idsOf((await rails({ surface: 'empty' }))[0])).toEqual(second);
  });

  it('compare: the product and 3 shown similar ones, attributes and delivery', async () => {
    const [page] = take(1, (p) => p.kind === 'physical');
    const P = byId(page ?? '');
    const similar = take(5);
    await prisma.recoSimilarProduct.createMany({
      data: similar.map((id, i) => ({ productId: P.id, similarProductId: id, score: 10 - i })),
    });
    await prisma.recoHiddenProduct.create({
      data: { productId: similar[0] ?? '', note: 'test', hiddenBy: randomUUID() },
    });

    const guest = await service.compare(P.id, null);
    expect(guest.products.map((p) => p.product.productId)).toEqual([P.id, ...similar.slice(1, 4)]);
    expect(guest.products[0]?.delivery).toBeNull();
    expect(guest.attributes.length).toBeLessThanOrEqual(6);
    for (const p of guest.products) {
      expect(p.delivery === 'instant').toBe(p.product.isDigital);
      for (const key of Object.keys(p.values)) {
        expect(guest.attributes.map((a) => a.optionTypeId)).toContain(key);
      }
    }

    const acc = await account();
    await prisma.address.create({
      data: {
        accountId: acc,
        fullName: 'RC2 Buyer',
        line1: '1 Main St',
        city: 'Austin',
        state: 'TX',
        postalCode: '73301',
        country: 'US',
        isDefault: true,
      },
    });
    const buyer = await service.compare(P.id, acc);
    expect(buyer.products[0]?.delivery).toMatchObject({ daysMin: expect.any(Number) });

    // Nothing to compare with, or a product that is not shown: an empty table.
    await prisma.recoSimilarProduct.deleteMany({});
    await redis.client.flushdb();
    expect(await service.compare(P.id, null)).toEqual({ products: [], attributes: [] });
    expect(await service.compare(randomUUID(), null)).toEqual({ products: [], attributes: [] });
  });

  // -----------------------------------------------------------------------------------------------
  // RC5: the admin Suggestions page (RC-T38, RC-P16, RC-T20)

  const staffActor = async () => {
    // Audit rows keep their actor (FK restrict), so this account stays in the scratch DB.
    const a = await prisma.account.create({
      data: { email: `rc5-${randomUUID()}@test.local`, plane: 'staff', status: 'active' },
    });
    return {
      actor: {
        accountId: a.id,
        plane: 'staff' as const,
        grants: [],
      },
      email: a.email,
    };
  };
  const adminService = () =>
    new RecoAdminService(prisma as PrismaService, redis, new AuditService(prisma as PrismaService));

  it('RC5: a rail switch needs the current version, is audited and takes the rail off at once', async () => {
    const [page] = take(1);
    const P = byId(page ?? '');
    await pairs('bought_together', P.id, take(4));
    const admin = adminService();
    const { actor, email } = await staffActor();
    const before = (await admin.settings()).rails.find((r) => r.rail === 'bought_together');
    expect(before).toMatchObject({ enabled: true });

    await expect(
      admin.setRail(
        'bought_together',
        { enabled: false, expectedUpdatedAt: '2020-01-01T00:00:00.000Z' },
        actor,
        {},
      ),
    ).rejects.toMatchObject({ status: 409 });
    const off = await admin.setRail(
      'bought_together',
      { enabled: false, expectedUpdatedAt: before?.updatedAt ?? '' },
      actor,
      { correlationId: 'rc5-test' },
    );
    expect(off).toMatchObject({ enabled: false, updatedByName: email });
    // The old version is stale now (E4).
    await expect(
      admin.setRail(
        'bought_together',
        { enabled: true, expectedUpdatedAt: before?.updatedAt ?? '' },
        actor,
        {},
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(railOf(await rails({ surface: 'pdp', productId: P.id }), 'bought_together')).toBe(
      undefined,
    );
    const audit = await prisma.auditEvent.findFirst({
      where: { actorAccountId: actor.accountId, action: 'reco.rail_switched' },
    });
    expect(audit).toMatchObject({ targetType: 'reco_rail', targetId: 'bought_together' });
    expect(audit?.after).toEqual({ enabled: false });
  });

  it('RC5: hide and unhide a product — gone from every rail at the next load, back after; audited', async () => {
    const [page] = take(1);
    const P = byId(page ?? '');
    const together = take(5);
    const target = together[0] ?? '';
    await pairs('bought_together', P.id, together);
    const admin = adminService();
    const { actor, email } = await staffActor();

    const hidden = await admin.hide({ productId: target, note: 'Recalled batch' }, actor, {});
    expect(hidden).toMatchObject({
      productId: target,
      note: 'Recalled batch',
      hiddenByName: email,
    });
    await expect(admin.hide({ productId: target, note: 'Again' }, actor, {})).rejects.toMatchObject(
      { status: 409, code: 'RECO_ALREADY_HIDDEN' },
    );
    await expect(
      admin.hide({ productId: randomUUID(), note: 'Nope' }, actor, {}),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      idsOf(railOf(await rails({ surface: 'pdp', productId: P.id }), 'bought_together')),
    ).not.toContain(target);
    expect((await admin.hiddenList(undefined)).items.map((i) => i.productId)).toContain(target);
    expect(await admin.hiddenOne(target)).toMatchObject({ productId: target });

    await admin.unhide(target, actor, {});
    await expect(admin.unhide(target, actor, {})).rejects.toMatchObject({ status: 404 });
    await expect(admin.hiddenOne(target)).rejects.toMatchObject({ status: 404 });
    expect(
      idsOf(railOf(await rails({ surface: 'pdp', productId: P.id }), 'bought_together')),
    ).toContain(target);
    const audit = await prisma.auditEvent.findMany({
      where: { actorAccountId: actor.accountId },
      orderBy: { createdAt: 'asc' },
      select: { action: true, targetType: true, targetId: true },
    });
    expect(audit).toEqual([
      { action: 'reco.product_hidden', targetType: 'product', targetId: target },
      { action: 'reco.product_unhidden', targetType: 'product', targetId: target },
    ]);
  });

  it('RC5: hidden list pages newest first', async () => {
    const admin = adminService();
    const ids = take(3);
    const now = Date.now();
    await prisma.recoHiddenProduct.createMany({
      data: ids.map((productId, i) => ({
        productId,
        note: `note ${i}`,
        hiddenBy: randomUUID(),
        hiddenAt: new Date(now - i * 1000),
      })),
    });
    const first = await admin.hiddenList(undefined);
    expect(first.items.map((i) => i.productId)).toEqual(ids);
    expect(first.items[0]?.hiddenByName).toBeNull();
    expect(first.nextCursor).toBeNull();
  });

  it('RC5: "Why is this suggested?" — each step counted, the one used, evidence, switched-off rails apart', async () => {
    const [page] = take(1);
    const P = byId(page ?? '');
    const together = take(2); // too few: bought together falls back to also bought
    const alsoBought = take(4);
    const bestCat = take(4);
    await pairs('bought_together', P.id, together);
    await prisma.recoProductPair.createMany({
      data: alsoBought.map((id, i) => ({
        productId: P.id,
        relatedProductId: id,
        kind: 'also_bought' as const,
        score: 50 - i,
        evidence: 7 + i,
      })),
    });
    await list('best_category_30d', P.categoryId, bestCat);
    await prisma.recoRailSetting.update({
      where: { rail: 'also_viewed' },
      data: { enabled: false },
    });
    await prisma.recoHiddenProduct.create({
      data: { productId: P.id, note: 'Looked up while hidden', hiddenBy: randomUUID() },
    });

    const out = await service.lookup(P.id);
    expect(out?.hidden).toBe(true);
    const rail = (name: string) => out?.rails.find((r) => r.rail === name);
    expect(rail('bought_together')).toMatchObject({
      enabled: true,
      used: 'also_bought',
      fallback: true,
      steps: [
        { source: 'bought_together', candidates: 2, usable: 2 },
        { source: 'also_bought', candidates: 4, usable: 4 },
      ],
    });
    expect(rail('bought_together')?.products.map((p) => [p.productId, p.evidence])).toEqual(
      alsoBought.map((id, i) => [id, 7 + i]),
    );
    // Taken by the rail above: also bought has nothing left of its own list → best in category.
    expect(rail('also_bought')).toMatchObject({ used: 'best_in_category', fallback: true });
    // A fallback step carries its own words (the category), not only the rail's.
    expect(rail('also_bought')?.steps[2]?.titleParams).toHaveProperty('category');
    expect(rail('also_bought')?.products.map((p) => p.evidence)).toEqual([100, 99, 98, 97]);
    // Off: worked out on its own, it does not take products from the rails below.
    expect(rail('also_viewed')).toMatchObject({ enabled: false });
    expect(rail('best_in_category')).toMatchObject({ used: null });
    expect(out?.rails.some((r) => r.rail === 'recently_viewed')).toBe(false);
    expect(await service.lookup(randomUUID())).toBeNull();
  });

  it('RC5: job runs newest first with open empty-job issues', async () => {
    const admin = adminService();
    const tag = randomUUID();
    const finished = new Date('2031-01-01T10:00:00Z');
    try {
      await prisma.recoJobRun.create({
        data: {
          job: 'hourly',
          startedAt: new Date(finished.getTime() - 1000),
          finishedAt: finished,
          counts: { trending_7d: 12, bad: 'x' },
          failed: [],
          correlationId: `test:${tag}`,
        },
      });
      await prisma.reconciliationIssue.create({
        data: { kind: 'reco_job_empty', ourRef: `hourly:x:${tag}`, day: finished },
      });
      const out = await admin.jobRuns();
      expect(out.runs[0]).toMatchObject({ job: 'hourly', counts: { trending_7d: 12 } });
      expect(out.openIssues).toBeGreaterThanOrEqual(1);
    } finally {
      await prisma.recoJobRun.deleteMany({ where: { correlationId: `test:${tag}` } });
      await prisma.reconciliationIssue.deleteMany({ where: { ourRef: `hourly:x:${tag}` } });
    }
  });
});

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { SELLER_TRAFFIC_KEEP_DAYS, refreshSellerTraffic } from './seller-traffic-job.js';

/** Rewrites whole days for every seller: only on a database whose name contains "scratch". */
const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');

/** Far ahead, so only this test's events fall in the counted days. */
const NOW = new Date('2032-05-20T04:40:00Z');
const D19 = new Date('2032-05-19T00:00:00Z');
const D18 = new Date('2032-05-18T00:00:00Z');

/** plan/53 SD3: nightly seller traffic counts (SD-T25) and search terms (SD-T26). */
describe.skipIf(!scratch)('Seller traffic job (integration, plan/53 SD3)', () => {
  const prisma = getPrismaClient();
  const categoryId = randomUUID();
  const products = { shared: randomUUID(), own: randomUUID() };
  const variants = { shared: randomUUID(), own: randomUUID() };
  const owner = { a: randomUUID(), b: randomUUID() };
  const seller = { a: randomUUID(), b: randomUUID() };
  const visitors: string[] = [];
  const team: string[] = [];

  const visitor = async (accountId?: string) => {
    const v = await prisma.recoVisitor.create({
      data: {
        tokenHash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
        accountId: accountId ?? null,
      },
    });
    visitors.push(v.id);
    return v.id;
  };
  const view = (
    visitorId: string,
    visitId: string,
    productId: string,
    at: string,
    source: 'direct' | 'search' = 'direct',
  ) =>
    prisma.recoProductView.create({
      data: { visitorId, visitId, productId, source, createdAt: new Date(at) },
    });
  const search = (visitorId: string, visitId: string, termNorm: string, at: string) =>
    prisma.recoSearchEvent.create({
      data: { visitorId, visitId, termNorm, resultCount: 5, createdAt: new Date(at) },
    });
  const added = (sellerId: string, variantId: string, accountId: string | null, at: string) =>
    prisma.cartOutbox.create({
      data: {
        aggregateType: 'cart',
        aggregateId: randomUUID(),
        eventType: 'cart.item_added',
        payload: { sellerId, variantId, accountId, qty: 1 },
        createdAt: new Date(at),
        publishedAt: new Date(at),
      },
    });
  const day = (sellerId: string, productId: string, d: Date) =>
    prisma.sellerTrafficDay.findUnique({
      where: { sellerId_day_productId: { sellerId, productId, day: d } },
    });

  beforeAll(async () => {
    await prisma.sellerTrafficDay.deleteMany({});
    await prisma.account.createMany({
      data: Object.values(owner).map((id) => ({
        id,
        email: `sd3-${id}@sd3.test`,
        plane: 'marketplace' as const,
      })),
    });
    await prisma.seller.createMany({
      data: (['a', 'b'] as const).map((k) => ({
        id: seller[k],
        accountId: owner[k],
        legalName: `SD3 ${k}`,
        country: 'US',
        status: 'approved' as const,
      })),
    });
    await prisma.category.create({
      data: { id: categoryId, slug: `sd3-${categoryId}`, nameI18n: { en: 'SD3' } },
    });
    await prisma.product.createMany({
      data: (['shared', 'own'] as const).map((k) => ({
        id: products[k],
        categoryId,
        titleI18n: { en: `SD3 ${k}` },
        slug: `sd3-${products[k]}`,
      })),
    });
    await prisma.variant.createMany({
      data: (['shared', 'own'] as const).map((k) => ({
        id: variants[k],
        productId: products[k],
        comboSignature: `sd3-${variants[k]}`,
      })),
    });
    const offer = (sellerId: string, variantId: string, createdAt: string, paused = false) => ({
      sellerId,
      variantId,
      priceMinor: 1000,
      currency: 'USD',
      status: paused ? ('paused' as const) : ('active' as const),
      createdAt: new Date(createdAt),
    });
    await prisma.offer.createMany({
      data: [
        offer(seller.a, variants.shared, '2032-01-01T00:00:00Z'),
        offer(seller.a, variants.own, '2032-01-01T00:00:00Z'),
        // Shop B starts selling the shared product on the 19th; its other offer is paused.
        offer(seller.b, variants.shared, '2032-05-19T10:00:00Z'),
        offer(seller.b, variants.own, '2032-01-01T00:00:00Z', true),
      ],
    });
  });

  afterAll(async () => {
    await prisma.sellerTrafficDay.deleteMany({});
    await prisma.cartOutbox.deleteMany({ where: { createdAt: { gte: new Date('2032-01-01') } } });
    await prisma.recoVisitor.deleteMany({ where: { id: { in: visitors } } });
    await prisma.offer.deleteMany({ where: { sellerId: { in: Object.values(seller) } } });
    await prisma.variant.deleteMany({ where: { id: { in: Object.values(variants) } } });
    await prisma.product.deleteMany({ where: { id: { in: Object.values(products) } } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.seller.deleteMany({ where: { id: { in: Object.values(seller) } } });
    await prisma.account.deleteMany({ where: { id: { in: [...Object.values(owner), ...team] } } });
    await prisma.$disconnect();
  });

  it('counts views per shop, skips the owner and members, takes add-to-cart from the add event', async () => {
    const v1 = await visitor();
    const v2 = await visitor();
    const ownerVisitor = await visitor(owner.a);
    // plan/53 SD5: a member of shop A counts for shop B only; a former member is a shopper again.
    const [member, former] = [randomUUID(), randomUUID()];
    await prisma.sellerMember.createMany({
      data: [
        { accountId: member, removedAt: null },
        { accountId: former, removedAt: new Date() },
      ].map((m) => ({
        ...m,
        sellerId: seller.a,
        role: 'catalog' as const,
        permissions: ['seller:catalog:manage'],
        invitedBy: owner.a,
      })),
    });
    const memberVisitor = await visitor();
    await prisma.account.createMany({
      data: [member, former].map((id) => ({
        id,
        email: `sd5-${id}@sd3.test`,
        plane: 'marketplace' as const,
      })),
    });
    team.push(member, former);
    await prisma.recoVisitor.update({
      where: { id: memberVisitor },
      data: { accountId: member },
    });
    await view(memberVisitor, randomUUID(), products.shared, '2032-05-19T08:30:00Z');
    await added(seller.a, variants.shared, member, '2032-05-19T09:08:00Z');
    await added(seller.a, variants.shared, former, '2032-05-19T09:09:00Z');
    const visit = randomUUID();
    await view(v1, visit, products.shared, '2032-05-19T08:00:00Z', 'search');
    await view(v1, visit, products.shared, '2032-05-19T08:05:00Z');
    await view(v1, randomUUID(), products.shared, '2032-05-19T20:00:00Z');
    await view(v2, randomUUID(), products.shared, '2032-05-19T23:59:59Z');
    await view(ownerVisitor, randomUUID(), products.shared, '2032-05-19T09:00:00Z');
    await view(v2, randomUUID(), products.shared, '2032-05-18T12:00:00Z');
    await view(v2, randomUUID(), products.own, '2032-05-19T12:00:00Z');
    // Today is not counted yet.
    await view(v2, randomUUID(), products.own, '2032-05-20T01:00:00Z');
    await added(seller.a, variants.shared, null, '2032-05-19T08:06:00Z');
    await added(seller.a, variants.shared, randomUUID(), '2032-05-19T09:06:00Z');
    await added(seller.a, variants.shared, owner.a, '2032-05-19T09:07:00Z');
    await added(seller.b, variants.shared, null, '2032-05-19T11:00:00Z');

    const r = await refreshSellerTraffic({ prisma, now: NOW });
    // First run: the days the 180-day raw views fully cover.
    expect(r).toMatchObject({ fromDay: '2031-11-23', toDay: '2032-05-19' });

    expect(await day(seller.a, products.shared, D19)).toMatchObject({
      views: 4,
      sessions: 3,
      visitors: 2,
      searchViews: 1,
      addToCart: 3,
    });
    // Same product page: shop B gets the views too (also those of shop A's team), own add only.
    expect(await day(seller.b, products.shared, D19)).toMatchObject({
      views: 6,
      sessions: 5,
      addToCart: 1,
    });
    // Before shop B had an offer, and for its paused offer, nothing counts.
    expect(await day(seller.b, products.shared, D18)).toBeNull();
    expect(await day(seller.b, products.own, D19)).toBeNull();
    expect(await day(seller.a, products.shared, D18)).toMatchObject({ views: 1, addToCart: 0 });
    expect(await day(seller.a, products.own, new Date('2032-05-20T00:00:00Z'))).toBeNull();
  });

  it('replaces the day on a rerun, fills missed days, drops old rows', async () => {
    const v = await visitor();
    await view(v, randomUUID(), products.own, '2032-05-19T13:00:00Z');
    await prisma.sellerTrafficDay.create({
      data: {
        sellerId: seller.a,
        productId: products.own,
        day: new Date(D19.getTime() - SELLER_TRAFFIC_KEEP_DAYS * 86_400_000 - 86_400_000),
      },
    });
    const again = await refreshSellerTraffic({ prisma, now: NOW });
    expect(again.fromDay).toBe('2032-05-19');
    expect(await day(seller.a, products.own, D19)).toMatchObject({ views: 2, sessions: 2 });

    const old = await prisma.sellerTrafficDay.count({
      where: {
        day: { lt: new Date(NOW.getTime() - SELLER_TRAFFIC_KEEP_DAYS * 86_400_000 - 86_400_000) },
      },
    });
    expect(old).toBe(0);

    // Two nights later (one run missed): both days are counted.
    const later = await refreshSellerTraffic({ prisma, now: new Date('2032-05-22T04:40:00Z') });
    expect(later).toMatchObject({ fromDay: '2032-05-20', toDay: '2032-05-21' });
    expect(await day(seller.a, products.own, new Date('2032-05-20T00:00:00Z'))).toMatchObject({
      views: 1,
    });
  });

  it('keeps only terms of 3 or more shoppers, credited to the last search before the view', async () => {
    for (let i = 0; i < 3; i += 1) {
      const v = await visitor();
      const visit = randomUUID();
      await search(v, visit, 'red shoes', '2032-05-18T10:00:00Z');
      await search(v, visit, 'blue tee', '2032-05-18T10:05:00Z');
      await view(v, visit, products.own, '2032-05-18T10:06:00Z', 'search');
    }
    for (let i = 0; i < 2; i += 1) {
      const v = await visitor();
      const visit = randomUUID();
      await search(v, visit, 'rare term', '2032-05-18T11:00:00Z');
      await view(v, visit, products.own, '2032-05-18T11:01:00Z', 'search');
      await view(v, visit, products.own, '2032-05-18T11:02:00Z', 'search');
    }
    await refreshSellerTraffic({ prisma, now: NOW });
    const terms = await prisma.sellerTrafficTerm30d.findMany({ where: { sellerId: seller.a } });
    expect(terms.map((t) => [t.termNorm, t.visitors, t.views])).toEqual([['blue tee', 3, 3]]);
  });
});

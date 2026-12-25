import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  REPORT_CSV_COLUMNS,
  sellerProductsReportQuerySchema,
  sellerTrafficReportSchema,
  sellerTrafficTermsSchema,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { SellerReportsService } from './seller-reports.service.js';
import { SellerTrafficService } from './seller-traffic.service.js';

/** Clears the traffic table: only on a scratch database. */
const RUN = (process.env.DATABASE_URL ?? '').includes('scratch') ? describe : describe.skip;
const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

RUN('SellerTrafficService (plan/53 SD3, integration)', () => {
  const prisma = new PrismaService();
  const service = new SellerTrafficService(prisma, new SellerReportsService(prisma));
  const accounts = [randomUUID(), randomUUID()];
  const [sellerId, otherId] = [randomUUID(), randomUUID()];
  const categoryId = randomUUID();
  const [p1, p2, p3] = [randomUUID(), randomUUID(), randomUUID()].sort() as [
    string,
    string,
    string,
  ];
  const query = (extra: Record<string, unknown> = {}) =>
    sellerProductsReportQuerySchema.parse({ from: '2033-03-02', to: '2033-03-04', ...extra });

  beforeAll(async () => {
    await prisma.$connect();
    await prisma.sellerTrafficDay.deleteMany({});
    await prisma.account.createMany({
      data: accounts.map((id) => ({
        id,
        email: `sd3-${id}@test.local`,
        plane: 'marketplace' as const,
      })),
    });
    await prisma.seller.createMany({
      data: [sellerId, otherId].map((id, i) => ({
        id,
        accountId: accounts[i] ?? '',
        legalName: 'SD3',
        country: 'US',
        status: 'approved' as const,
      })),
    });
    await prisma.category.create({
      data: { id: categoryId, slug: `sd3-${categoryId}`, nameI18n: { en: 'SD3' } },
    });
    await prisma.product.createMany({
      data: [p1, p2, p3].map((id, i) => ({
        id,
        categoryId,
        titleI18n: { en: i === 0 ? '=Tee, "blue"' : `Product ${i + 1}` },
        slug: `sd3-${id}`,
      })),
    });
    const t = (seller: string, day: string, productId: string, n: number[]) => ({
      sellerId: seller,
      day: d(day),
      productId,
      sessions: n[0] ?? 0,
      views: n[1] ?? 0,
      searchViews: n[2] ?? 0,
      addToCart: n[3] ?? 0,
    });
    await prisma.sellerTrafficDay.createMany({
      data: [
        t(sellerId, '2033-02-27', p1, [5, 5, 0, 0]),
        t(sellerId, '2033-03-02', p1, [10, 16, 4, 3]),
        t(sellerId, '2033-03-03', p1, [6, 8, 2, 1]),
        t(sellerId, '2033-03-03', p2, [4, 4, 4, 0]),
        t(otherId, '2033-03-02', p1, [99, 99, 99, 99]),
      ],
    });
    const u = (seller: string, day: string, productId: string, units: number) => ({
      sellerId: seller,
      day: d(day),
      productId,
      variantId: randomUUID(),
      units,
    });
    await prisma.dailyProductReport.createMany({
      data: [
        u(sellerId, '2033-03-02', p1, 1),
        u(sellerId, '2033-03-02', p1, 1),
        // Sold without tracked views.
        u(sellerId, '2033-03-03', p3, 2),
        // After the last counted traffic day: in units, not in unit session %.
        u(sellerId, '2033-03-04', p1, 7),
        u(otherId, '2033-03-02', p1, 50),
      ],
    });
  });

  afterAll(async () => {
    const sellers = { in: [sellerId, otherId] };
    await prisma.dailyProductReport.deleteMany({ where: { sellerId: sellers } });
    await prisma.product.deleteMany({ where: { categoryId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.seller.deleteMany({ where: { id: sellers } });
    await prisma.account.deleteMany({ where: { id: { in: accounts } } });
    await prisma.$disconnect();
  });

  it('adds up tiles, days and products for one shop only', async () => {
    const r = sellerTrafficReportSchema.parse(await service.getTraffic(sellerId, query()));
    const tile = (key: string) => r.tiles.find((x) => x.key === key);
    expect(r.tiles.map((x) => [x.key, x.value])).toEqual([
      ['sessions', 20],
      ['pageViews', 28],
      ['addToCart', 4],
      ['units', 11],
      // 4 covered units ÷ 20 sessions.
      ['unitSession', 2000],
    ]);
    // Previous period 02-27..03-01 is counted; last year is before counting began.
    expect(tile('sessions')).toMatchObject({
      previous: 5,
      deltaPreviousBps: 30_000,
      lastYear: null,
    });
    expect(r.coverage).toEqual({ from: '2033-02-27', to: '2033-03-03' });
    expect(r.series).toEqual([
      {
        bucket: '2033-03-02',
        sessions: 10,
        views: 16,
        addToCart: 3,
        units: 2,
        unitSessionBps: 2000,
      },
      {
        bucket: '2033-03-03',
        sessions: 10,
        views: 12,
        addToCart: 1,
        units: 2,
        unitSessionBps: 2000,
      },
      { bucket: '2033-03-04', sessions: 0, views: 0, addToCart: 0, units: 7, unitSessionBps: null },
    ]);
    expect(
      r.rows.map((x) => [x.productId, x.sessions, x.units, x.unitSessionBps, x.searchShareBps]),
    ).toEqual([
      [p1, 16, 9, 1250, 2500],
      [p2, 4, 0, 0, 10_000],
      [p3, 0, 2, null, null],
    ]);
  });

  it('gives no comparison when the previous period starts before counting began', async () => {
    const r = await service.getTraffic(sellerId, query({ from: '2033-03-01' }));
    expect(r.tiles.find((x) => x.key === 'sessions')).toMatchObject({
      previous: null,
      deltaPreviousBps: null,
    });
  });

  it('pages through all products once and refuses a broken cursor', async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 5; i += 1) {
      const r = await service.getTraffic(sellerId, query({ limit: 1, ...(cursor && { cursor }) }));
      seen.push(...r.rows.map((x) => x.productId));
      if (!r.nextCursor) break;
      cursor = r.nextCursor;
    }
    expect(seen).toEqual([p1, p2, p3]);
    await expect(service.getTraffic(sellerId, query({ cursor: 'nope' }))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('writes one CSV row per day and product with safe cells', async () => {
    let csv = '';
    await service.streamTrafficCsv(sellerId, query(), (c) => {
      csv += c;
    });
    const lines = csv.trim().split('\n');
    expect(lines).toEqual([
      REPORT_CSV_COLUMNS.sellerTraffic.join(','),
      `2033-03-02,${p1},"'=Tee, ""blue""",10,16,3,2,20.00,25.00`,
      `2033-03-03,${p1},"'=Tee, ""blue""",6,8,1,0,0.00,25.00`,
      `2033-03-03,${p2},Product 2,4,4,0,0,0.00,100.00`,
      `2033-03-03,${p3},Product 3,0,0,0,2,,`,
      `2033-03-04,${p1},"'=Tee, ""blue""",0,0,0,7,,`,
    ]);
  });

  it('returns the top 20 terms by shoppers', async () => {
    await prisma.sellerTrafficTerm30d.createMany({
      data: Array.from({ length: 22 }, (_, i) => ({
        sellerId,
        termNorm: `term ${i}`,
        visitors: 3 + i,
        views: 30,
      })),
    });
    const r = sellerTrafficTermsSchema.parse(await service.getTerms(sellerId));
    expect(r.terms).toHaveLength(20);
    expect(r.terms[0]).toEqual({ term: 'term 21', visitors: 24, views: 30 });
    expect((await service.getTerms(otherId)).terms).toEqual([]);
  });
});

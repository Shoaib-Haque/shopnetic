import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { clearBuyerData } from '@shopnetic/payments';
import type { RecoEvent } from '@shopnetic/contracts';
import type { PrismaService } from '../prisma/prisma.service.js';
import { hashOpaqueToken } from '../identity/opaque-token.js';
import { RecoService, VIEWS_PER_HOUR_MAX } from './reco.service.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
const token = () => randomBytes(32).toString('base64url');
const view = (productId: string): RecoEvent => ({
  type: 'pdp_view',
  productId,
  source: 'direct',
});

/** plan/52 RC0 (RC-T12..T15, RC-P2..P4, RC-P13): capture rules and the switch. */
describe.skipIf(!runDb)('Recommendations RC0: capture (integration)', () => {
  let prisma: PrismaClient;
  let reco: RecoService;
  const accounts: string[] = [];
  const stamp = randomUUID().slice(0, 8);
  const P1 = randomUUID();
  const P2 = randomUUID();

  const account = async () => {
    const a = await prisma.account.create({
      data: {
        email: `rc0-${stamp}-${accounts.length}@test.local`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    accounts.push(a.id);
    return a.id;
  };
  const visitorOf = (t: string) =>
    prisma.recoVisitor.findUnique({ where: { tokenHash: hashOpaqueToken(t) } });
  const viewsOf = async (t: string) => {
    const v = await visitorOf(t);
    return v ? prisma.recoProductView.findMany({ where: { visitorId: v.id } }) : [];
  };

  beforeAll(() => {
    prisma = getPrismaClient();
    reco = new RecoService(prisma as PrismaService);
  });

  afterAll(async () => {
    await prisma.recoVisitor.deleteMany({ where: { accountId: { in: accounts } } });
    await prisma.recoAccountPref.deleteMany({ where: { accountId: { in: accounts } } });
    await prisma.$disconnect();
  });

  it('stores a guest view once per 30 minutes, keeps only the token hash, starts a visit', async () => {
    const t = token();
    const now = new Date('2026-12-23T10:00:00Z');
    const r1 = await reco.ingest([view(P1), view(P1)], {
      visitorToken: t,
      accountId: null,
      userAgent: UA,
      now,
    });
    expect(r1).toMatchObject({ views: 1, rotate: false });
    await reco.ingest([view(P1)], {
      visitorToken: t,
      accountId: null,
      userAgent: UA,
      now: new Date(now.getTime() + 10 * 60_000),
    });
    expect(await viewsOf(t)).toHaveLength(1);

    // 31 minutes later: counts again, and a new visit has started (gap > 30 min).
    await reco.ingest([view(P1)], {
      visitorToken: t,
      accountId: null,
      userAgent: UA,
      now: new Date(now.getTime() + 41 * 60_000),
    });
    const rows = await viewsOf(t);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.visitId)).size).toBe(2);
    const v = await visitorOf(t);
    expect(v?.tokenHash).toBe(hashOpaqueToken(t));
    expect(v?.tokenHash).not.toContain(t);
  });

  it('keeps one visit while events come less than 30 minutes apart', async () => {
    const t = token();
    const now = new Date('2026-12-23T11:00:00Z');
    const ctx = { visitorToken: t, accountId: null, userAgent: UA };
    await reco.ingest([view(P1)], { ...ctx, now });
    await reco.ingest([view(P2)], { ...ctx, now: new Date(now.getTime() + 20 * 60_000) });
    const rows = await viewsOf(t);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.visitId)).size).toBe(1);
  });

  it('drops bots and stops at 120 views an hour (RC-P3)', async () => {
    const t = token();
    const bot = await reco.ingest([view(P1)], {
      visitorToken: t,
      accountId: null,
      userAgent: 'Googlebot/2.1 (+http://www.google.com/bot.html)',
    });
    expect(bot.views).toBe(0);
    expect(await visitorOf(t)).toBeNull();
    const none = await reco.ingest([view(P1)], {
      visitorToken: t,
      accountId: null,
      userAgent: undefined,
    });
    expect(none.views).toBe(0);

    const many = Array.from({ length: VIEWS_PER_HOUR_MAX + 5 }, () => view(randomUUID()));
    const now = new Date('2026-12-23T12:00:00Z');
    for (let i = 0; i < many.length; i += 20) {
      await reco.ingest(many.slice(i, i + 20), {
        visitorToken: t,
        accountId: null,
        userAgent: UA,
        now,
      });
    }
    expect(await viewsOf(t)).toHaveLength(VIEWS_PER_HOUR_MAX);
  });

  it('stores a normalised search once per visit, never an email (RC-P13)', async () => {
    const t = token();
    const ctx = { visitorToken: t, accountId: null, userAgent: UA };
    const r = await reco.ingest(
      [
        { type: 'search', term: '  Running SHOES ', resultCount: 12 },
        { type: 'search', term: 'running shoes', resultCount: 12 },
        { type: 'search', term: 'jane@example.com', resultCount: 0 },
      ],
      ctx,
    );
    expect(r.searches).toBe(1);
    await reco.ingest([{ type: 'search', term: 'running shoes', resultCount: 12 }], ctx);
    const v = await visitorOf(t);
    const rows = await prisma.recoSearchEvent.findMany({ where: { visitorId: v?.id ?? '' } });
    expect(rows.map((s) => s.termNorm)).toEqual(['running shoes']);
  });

  it('stores rail impressions and clicks', async () => {
    const t = token();
    const r = await reco.ingest(
      [
        { type: 'rail_impression', rail: 'trending', surface: 'home', productIds: [P1, P2, P1] },
        { type: 'rail_click', rail: 'trending', surface: 'home', productId: P2 },
      ],
      { visitorToken: t, accountId: null, userAgent: UA },
    );
    expect(r.railEvents).toBe(2);
    const v = await visitorOf(t);
    const rows = await prisma.recoRailEvent.findMany({
      where: { visitorId: v?.id ?? '' },
      orderBy: { kind: 'asc' },
    });
    expect(rows.map((x) => [x.kind, x.productIds.length])).toEqual([
      ['impression', 2],
      ['click', 1],
    ]);
  });

  it('links a guest history to the account at sign-in; another account rotates (RC-T14)', async () => {
    const a = await account();
    const b = await account();
    const t = token();
    await reco.ingest([view(P1)], { visitorToken: t, accountId: null, userAgent: UA });
    expect(await reco.link(t, a)).toEqual({ rotate: false });
    expect((await visitorOf(t))?.accountId).toBe(a);

    const other = await reco.ingest([view(P2)], { visitorToken: t, accountId: b, userAgent: UA });
    expect(other).toMatchObject({ rotate: true, views: 0 });
    expect(await reco.link(t, b)).toEqual({ rotate: true });
    expect((await visitorOf(t))?.accountId).toBe(a);
  });

  it('switch off stores nothing on any browser of the account; on again stores (RC-P4)', async () => {
    const a = await account();
    const t1 = token();
    const t2 = token();
    await reco.link(t1, a);
    expect(await reco.getAccountSettings(a)).toEqual({ personalised: true });
    await reco.setAccountSettings(a, { personalised: false });

    expect(
      (await reco.ingest([view(P1)], { visitorToken: t1, accountId: a, userAgent: UA })).views,
    ).toBe(0);
    // A browser linked later takes the account's switch; a guest beacon on it stores nothing.
    await reco.link(t2, a);
    expect((await visitorOf(t2))?.personalised).toBe(false);
    expect(
      (await reco.ingest([view(P1)], { visitorToken: t2, accountId: null, userAgent: UA })).views,
    ).toBe(0);

    await reco.setAccountSettings(a, { personalised: true });
    expect(
      (await reco.ingest([view(P1)], { visitorToken: t1, accountId: a, userAgent: UA })).views,
    ).toBe(1);
  });

  it('a guest switch off stores nothing on that browser only', async () => {
    const t = token();
    const other = token();
    expect(await reco.getVisitorSettings(t)).toEqual({ personalised: true });
    await reco.setVisitorSettings(t, { personalised: false });
    expect(await reco.getVisitorSettings(t)).toEqual({ personalised: false });
    expect(
      (await reco.ingest([view(P1)], { visitorToken: t, accountId: null, userAgent: UA })).views,
    ).toBe(0);
    expect(
      (await reco.ingest([view(P1)], { visitorToken: other, accountId: null, userAgent: UA }))
        .views,
    ).toBe(1);
  });

  it('clear history empties every browser of the account and keeps the switch', async () => {
    const a = await account();
    const t1 = token();
    const t2 = token();
    await reco.ingest([view(P1), { type: 'search', term: 'shoes', resultCount: 1 }], {
      visitorToken: t1,
      accountId: a,
      userAgent: UA,
    });
    await reco.ingest([view(P2)], { visitorToken: t2, accountId: a, userAgent: UA });
    await reco.setAccountSettings(a, { personalised: true });

    expect(await reco.clearAccountHistory(a)).toEqual({ views: 2, searches: 1 });
    expect(await prisma.recoVisitor.count({ where: { accountId: a } })).toBe(0);
    expect(await reco.getAccountSettings(a)).toEqual({ personalised: true });
    expect(await reco.clearAccountHistory(a)).toEqual({ views: 0, searches: 0 });
  });

  it('two beacons at once store one view and one visit', async () => {
    const t = token();
    const ctx = { visitorToken: t, accountId: null, userAgent: UA };
    await Promise.all([reco.ingest([view(P1)], ctx), reco.ingest([view(P1)], ctx)]);
    expect(await viewsOf(t)).toHaveLength(1);
    expect(await prisma.recoVisitor.count({ where: { tokenHash: hashOpaqueToken(t) } })).toBe(1);
  });

  it('account deletion removes the history and the switch (RC-T15)', async () => {
    const a = await account();
    const t = token();
    await reco.ingest([view(P1)], { visitorToken: t, accountId: a, userAgent: UA });
    await reco.setAccountSettings(a, { personalised: false });
    await prisma.$transaction((tx) => clearBuyerData(tx, a));
    expect(await prisma.recoVisitor.count({ where: { accountId: a } })).toBe(0);
    expect(await prisma.recoAccountPref.count({ where: { accountId: a } })).toBe(0);
    expect(await viewsOf(t)).toHaveLength(0);
  });
});

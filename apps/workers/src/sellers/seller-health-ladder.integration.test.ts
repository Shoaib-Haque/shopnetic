import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SellerHealthLevel } from '@shopnetic/contracts';
import { getPrismaClient } from '@shopnetic/db';
import { runSellerHealthLadder } from './seller-health-ladder.js';

/** Writes seller, case and outbox rows: only on a database whose name contains "scratch". */
const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');
const DAY = 86_400_000;
/** Far ahead, so only this test's health rows are "today". */
const START = new Date('2032-02-01T04:20:00Z');
const dayOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const plus = (days: number) => new Date(START.getTime() + days * DAY);

/** plan/53 SD1: the ladder (SD-P3) with its notices (SD-P12). */
describe.skipIf(!scratch)('Seller health ladder (integration, plan/53 SD1)', () => {
  const prisma = getPrismaClient();
  const accounts: string[] = [];
  const sellers: string[] = [];
  const offers: string[] = [];
  let variants: string[] = [];

  beforeAll(async () => {
    const v = await prisma.variant.findMany({
      where: { deletedAt: null },
      take: 2,
      select: { id: true },
    });
    if (v.length < 2) throw new Error('scratch DB needs 2 variants (run the seed)');
    variants = v.map((x) => x.id);
  });

  afterAll(async () => {
    await prisma.sellerOutbox.deleteMany({ where: { aggregateId: { in: sellers } } });
    await prisma.inventoryOutbox.deleteMany({ where: { aggregateId: { in: offers } } });
    await prisma.offer.deleteMany({ where: { id: { in: offers } } });
    await prisma.sellerHealthDay.deleteMany({ where: { sellerId: { in: sellers } } });
    await prisma.seller.deleteMany({ where: { id: { in: sellers } } });
    await prisma.account.deleteMany({ where: { id: { in: accounts } } });
    await prisma.$disconnect();
  });

  const newSeller = async (status: 'approved' | 'suspended' = 'approved', withOffers = true) => {
    const accountId = randomUUID();
    accounts.push(accountId);
    await prisma.account.create({
      data: { id: accountId, email: `sd1-${accountId}@sd1.test`, plane: 'marketplace' },
    });
    const s = await prisma.seller.create({
      data: { accountId, legalName: 'SD1 shop', country: 'US', status },
    });
    sellers.push(s.id);
    if (withOffers) {
      for (const variantId of variants) {
        const o = await prisma.offer.create({
          data: { sellerId: s.id, variantId, priceMinor: 1000n, currency: 'USD' },
        });
        offers.push(o.id);
      }
    }
    return s.id;
  };

  /** A health row for the day of `at` (poor = ODR 5 %, at_risk = ODR 0.9 %, good = 0 %). */
  const day = async (sellerId: string, at: Date, level: SellerHealthLevel) => {
    const defects = { poor: 5, at_risk: 9, good: 0, not_enough: 0 }[level];
    const orders = { poor: 100, at_risk: 1000, good: 100, not_enough: 3 }[level];
    await prisma.sellerHealthDay.upsert({
      where: { sellerId_day: { sellerId, day: dayOf(at) } },
      create: {
        sellerId,
        day: dayOf(at),
        level,
        odrDefects: defects,
        odrOrders: orders,
        lsrLate: 0,
        lsrShipped: 0,
        crCancelled: 0,
        crOrders: 0,
        vtrScanned: 0,
        vtrLabels: 0,
        returnRequests: 0,
        returnDelivered: 0,
      },
      update: { level, odrDefects: defects, odrOrders: orders },
    });
  };

  const notices = async (sellerId: string) =>
    (
      await prisma.sellerOutbox.findMany({
        where: { aggregateId: sellerId, eventType: 'seller.health_notice' },
        orderBy: { createdAt: 'asc' },
      })
    ).map((r) => (r.payload as { kind: string }).kind);

  it('Poor: warning, hidden after 14 days, suggested 14 days later', async () => {
    const s = await newSeller();
    await day(s, START, 'poor');
    let r = await runSellerHealthLadder({ prisma, now: START });
    expect(r.warned).toBe(1);
    let c = await prisma.sellerHealthCase.findFirstOrThrow({ where: { sellerId: s } });
    expect(c).toMatchObject({ status: 'warning', metrics: ['odr'] });
    expect(await notices(s)).toEqual(['warning']);

    // Day 13: still Poor, nothing moves.
    await day(s, plus(13), 'poor');
    await runSellerHealthLadder({ prisma, now: plus(13) });
    c = await prisma.sellerHealthCase.findUniqueOrThrow({ where: { id: c.id } });
    expect(c.status).toBe('warning');

    // Day 14: offers hidden, remembered, events written.
    await day(s, plus(14), 'poor');
    r = await runSellerHealthLadder({ prisma, now: plus(14) });
    expect(r.hidden).toBe(1);
    expect(r.variantIds.sort()).toEqual([...variants].sort());
    c = await prisma.sellerHealthCase.findUniqueOrThrow({ where: { id: c.id } });
    expect(c.status).toBe('offers_hidden');
    const mine = await prisma.offer.findMany({ where: { sellerId: s } });
    expect(mine.every((o) => o.status === 'suppressed')).toBe(true);
    expect(await prisma.sellerHealthHiddenOffer.count({ where: { caseId: c.id } })).toBe(2);
    expect(
      await prisma.inventoryOutbox.count({
        where: { aggregateId: { in: mine.map((o) => o.id) }, eventType: 'offer.updated' },
      }),
    ).toBe(2);
    expect(await notices(s)).toEqual(['warning', 'offers_hidden']);

    // Day 28: into the staff queue, the seller is not told.
    await day(s, plus(28), 'poor');
    r = await runSellerHealthLadder({ prisma, now: plus(28) });
    expect(r.suggested).toBe(1);
    c = await prisma.sellerHealthCase.findUniqueOrThrow({ where: { id: c.id } });
    expect(c.status).toBe('suggested');
    expect(await notices(s)).toEqual(['warning', 'offers_hidden']);
  });

  it('7 days in a row of Good (or not enough) bring the offers back; At risk breaks the run', async () => {
    const s = await newSeller();
    await day(s, START, 'poor');
    await runSellerHealthLadder({ prisma, now: START });
    await day(s, plus(14), 'poor');
    await runSellerHealthLadder({ prisma, now: plus(14) });

    // Good 3 days, then At risk resets the run.
    for (const d of [15, 16, 17]) {
      await day(s, plus(d), 'good');
      await runSellerHealthLadder({ prisma, now: plus(d) });
    }
    await day(s, plus(18), 'at_risk');
    await runSellerHealthLadder({ prisma, now: plus(18) });
    let c = await prisma.sellerHealthCase.findFirstOrThrow({ where: { sellerId: s } });
    expect(c.goodSince).toBeNull();

    // 6 days Good or not enough: still open; the 7th closes it.
    for (const [i, d] of [19, 20, 21, 22, 23, 24].entries()) {
      await day(s, plus(d), i === 2 ? 'not_enough' : 'good');
      await runSellerHealthLadder({ prisma, now: plus(d) });
    }
    c = await prisma.sellerHealthCase.findUniqueOrThrow({ where: { id: c.id } });
    expect(c.status).toBe('offers_hidden');
    await day(s, plus(25), 'good');
    const r = await runSellerHealthLadder({ prisma, now: plus(25) });
    expect(r.recovered).toBe(1);
    c = await prisma.sellerHealthCase.findUniqueOrThrow({ where: { id: c.id } });
    expect(c).toMatchObject({ status: 'closed', closeReason: 'recovered' });
    const mine = await prisma.offer.findMany({ where: { sellerId: s } });
    expect(mine.every((o) => o.status === 'active')).toBe(true);
    expect(await notices(s)).toEqual(['warning', 'offers_hidden', 'offers_restored']);
  });

  it('At risk notices only on the change; suspended sellers do not move', async () => {
    const s = await newSeller('approved', false);
    await day(s, START, 'good');
    await day(s, plus(1), 'at_risk');
    await runSellerHealthLadder({ prisma, now: plus(1) });
    await day(s, plus(2), 'at_risk');
    await runSellerHealthLadder({ prisma, now: plus(2) });
    expect(await notices(s)).toEqual(['at_risk']);

    const sus = await newSeller('suspended', false);
    await day(sus, plus(3), 'poor');
    await runSellerHealthLadder({ prisma, now: plus(3) });
    expect(await prisma.sellerHealthCase.count({ where: { sellerId: sus } })).toBe(0);
  });
});

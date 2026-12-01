import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { mayUseDatabase } from '../scratch-database.js';
import {
  adjustPoints,
  earnPointsForParcel,
  PointsError,
  returnSpentPoints,
  reverseEarnedPoints,
  spendPointsAtPlacement,
} from './points.js';
import { addDays, checkIn } from './checkin.js';
import { expireBatch, pointsExpiringSoon } from './expiry.js';

describe.skipIf(!mayUseDatabase())('Loyalty points (integration, plan/34 C6a)', () => {
  const prisma = getPrismaClient();
  const staff = randomUUID();

  /** A delivered-style parcel: $45.80 items after a $4.20 platform discount. */
  async function parcel(accountId: string): Promise<{ order: string; sub: string }> {
    const order = await prisma.order.create({
      data: {
        orderNumber: `IT-${randomUUID().slice(0, 18)}`,
        accountId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        itemsSubtotalMinor: 5000n,
        shippingTotalMinor: 499n,
        taxTotalMinor: 0n,
        grandTotalMinor: 5079n,
        discountTotalMinor: 420n,
        shippingAddress: {},
        subOrders: {
          create: {
            sellerId: randomUUID(),
            sellerNameSnapshot: 'itest',
            status: 'delivered',
            itemsSubtotalMinor: 5000n,
            platformDiscountMinor: 420n,
            shippingMinor: 499n,
            taxMinor: 0n,
            totalMinor: 5079n,
            commissionBps: 1000,
            commissionMinor: 500n,
          },
        },
      },
      include: { subOrders: true },
    });
    return { order: order.id, sub: order.subOrders[0]?.id ?? '' };
  }

  const give = (accountId: string, points: number) =>
    prisma.$transaction((tx) =>
      adjustPoints(tx, { accountId, points, staffAccountId: staff, reason: 'itest' }),
    );

  /** The invariant of LP1: cache = sum of entries = sum of batch remaining. */
  async function balances(accountId: string) {
    const [acc, sum, left] = await Promise.all([
      prisma.pointsAccount.findUnique({ where: { accountId } }),
      prisma.pointsEntry.aggregate({ where: { accountId }, _sum: { points: true } }),
      prisma.pointsEntry.aggregate({
        where: { accountId, remaining: { not: null } },
        _sum: { remaining: true },
      }),
    ]);
    const cache = acc?.balance ?? 0;
    expect(sum._sum.points ?? 0).toBe(cache);
    expect(left._sum.remaining ?? 0).toBe(cache);
    return cache;
  }

  it('earns once per parcel with a ledger journal (LP2)', async () => {
    const buyer = randomUUID();
    const { sub } = await parcel(buyer);
    expect(await prisma.$transaction((tx) => earnPointsForParcel(tx, sub))).toBe(45);
    expect(await prisma.$transaction((tx) => earnPointsForParcel(tx, sub))).toBe(0);
    expect(await balances(buyer)).toBe(45);
    const entry = await prisma.pointsEntry.findFirstOrThrow({ where: { subOrderId: sub } });
    expect(
      await prisma.ledgerJournal.count({ where: { type: 'points_earn', refId: entry.id } }),
    ).toBe(1);
  });

  it('spends oldest first and gives a parcel back to its batches, once (LP4, LP5)', async () => {
    const buyer = randomUUID();
    await give(buyer, 400);
    await give(buyer, 400);
    const a = await parcel(buyer);
    await prisma.$transaction((tx) =>
      spendPointsAtPlacement(tx, buyer, a.order, [{ subOrderId: a.sub, points: 600 }]),
    );
    expect(await balances(buyer)).toBe(200);
    const batches = await prisma.pointsEntry.findMany({
      where: { accountId: buyer, kind: 'adjust' },
      orderBy: { id: 'asc' },
    });
    expect(batches.map((b) => b.remaining)).toEqual([0, 200]);

    expect(await prisma.$transaction((tx) => returnSpentPoints(tx, a.sub))).toBe(600);
    expect(await prisma.$transaction((tx) => returnSpentPoints(tx, a.sub))).toBe(0);
    expect(await balances(buyer)).toBe(800);
  });

  it('refuses to spend below the balance or the 500 minimum (CP-D44)', async () => {
    const buyer = randomUUID();
    await give(buyer, 400);
    const a = await parcel(buyer);
    await expect(
      prisma.$transaction((tx) =>
        spendPointsAtPlacement(tx, buyer, a.order, [{ subOrderId: a.sub, points: 100 }]),
      ),
    ).rejects.toBeInstanceOf(PointsError);
    expect(await balances(buyer)).toBe(400);
  });

  it('two checkouts on one balance: only one wins (race-safe)', async () => {
    const buyer = randomUUID();
    await give(buyer, 800);
    const a = await parcel(buyer);
    const b = await parcel(buyer);
    const results = await Promise.allSettled([
      prisma.$transaction((tx) =>
        spendPointsAtPlacement(tx, buyer, a.order, [{ subOrderId: a.sub, points: 600 }]),
      ),
      prisma.$transaction((tx) =>
        spendPointsAtPlacement(tx, buyer, b.order, [{ subOrderId: b.sub, points: 600 }]),
      ),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await balances(buyer)).toBe(200);
  });

  it('a refund takes back only the unspent points of the parcel (CP-D48)', async () => {
    const buyer = randomUUID();
    const a = await parcel(buyer);
    await prisma.$transaction((tx) => earnPointsForParcel(tx, a.sub));
    await give(buyer, 500);
    // Spending takes the earn batch first only if it expires first; both expire in 12 months,
    // the earn batch is older, so it goes first.
    const b = await parcel(buyer);
    await prisma.$transaction((tx) =>
      spendPointsAtPlacement(tx, buyer, b.order, [{ subOrderId: b.sub, points: 500 }]),
    );
    expect(await balances(buyer)).toBe(45);
    expect(await prisma.$transaction((tx) => reverseEarnedPoints(tx, a.sub))).toBe(0);
    expect(await balances(buyer)).toBe(45);

    const c = await parcel(buyer);
    await prisma.$transaction((tx) => earnPointsForParcel(tx, c.sub));
    expect(await prisma.$transaction((tx) => reverseEarnedPoints(tx, c.sub))).toBe(45);
    expect(await prisma.$transaction((tx) => reverseEarnedPoints(tx, c.sub))).toBe(0);
    expect(await balances(buyer)).toBe(45);
  });

  it('a manual removal never takes more than the balance (LP8)', async () => {
    const buyer = randomUUID();
    await give(buyer, 300);
    await expect(give(buyer, -301)).rejects.toBeInstanceOf(PointsError);
    await give(buyer, -300);
    expect(await balances(buyer)).toBe(0);
  });

  it('check-in: once per day, streak 1..7 with the 50 bonus, then restarts (CI1)', async () => {
    const buyer = randomUUID();
    const start = '2026-12-01';
    const got: number[] = [];
    for (let i = 0; i < 8; i++) {
      const r = await prisma.$transaction((tx) => checkIn(tx, buyer, addDays(start, i)));
      got.push(r.points);
    }
    expect(got).toEqual([5, 5, 5, 5, 5, 5, 55, 5]);
    await expect(
      prisma.$transaction((tx) => checkIn(tx, buyer, addDays(start, 7))),
    ).rejects.toMatchObject({ code: 'CHECKIN_DONE' });
    // A missed day starts again at 1.
    const after = await prisma.$transaction((tx) => checkIn(tx, buyer, addDays(start, 10)));
    expect(after).toMatchObject({ streakDay: 1, points: 5 });
    expect(await balances(buyer)).toBe(95);
    const entry = await prisma.pointsEntry.findFirstOrThrow({
      where: { accountId: buyer, kind: 'checkin' },
    });
    expect(entry.expiresAt).not.toBeNull();
    expect(
      await prisma.ledgerJournal.count({ where: { type: 'points_checkin', refId: entry.id } }),
    ).toBe(1);
  });

  it('check-in: two at the same time on one day give points once', async () => {
    const buyer = randomUUID();
    const results = await Promise.allSettled([
      prisma.$transaction((tx) => checkIn(tx, buyer, '2026-12-05')),
      prisma.$transaction((tx) => checkIn(tx, buyer, '2026-12-05')),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await balances(buyer)).toBe(5);
  });

  it('expiry: only what is left of a due batch, once, with a journal (EX1)', async () => {
    const buyer = randomUUID();
    await give(buyer, 800);
    const batch = await prisma.pointsEntry.findFirstOrThrow({
      where: { accountId: buyer, kind: 'adjust' },
    });
    const a = await parcel(buyer);
    await prisma.$transaction((tx) =>
      spendPointsAtPlacement(tx, buyer, a.order, [{ subOrderId: a.sub, points: 500 }]),
    );
    const notYet = new Date();
    expect(await prisma.$transaction((tx) => expireBatch(tx, batch.id, notYet))).toBe(0);
    const later = new Date(batch.expiresAt!.getTime() + 1000);
    expect(await prisma.$transaction((tx) => expireBatch(tx, batch.id, later))).toBe(300);
    expect(await prisma.$transaction((tx) => expireBatch(tx, batch.id, later))).toBe(0);
    expect(await balances(buyer)).toBe(0);
    const exp = await prisma.pointsEntry.findFirstOrThrow({
      where: { accountId: buyer, kind: 'expire' },
    });
    expect(exp.points).toBe(-300);
    expect(
      await prisma.ledgerJournal.count({ where: { type: 'points_expire', refId: exp.id } }),
    ).toBe(1);
  });

  it('expiring soon: the first date within the window and its points (EX2)', async () => {
    const buyer = randomUUID();
    await give(buyer, 600);
    const batch = await prisma.pointsEntry.findFirstOrThrow({
      where: { accountId: buyer, kind: 'adjust' },
    });
    const now = new Date(batch.expiresAt!.getTime() - 10 * 86_400_000);
    expect(await pointsExpiringSoon(prisma, buyer, 30, now)).toMatchObject({ points: 600 });
    expect(await pointsExpiringSoon(prisma, buyer, 5, now)).toBeNull();
  });
});

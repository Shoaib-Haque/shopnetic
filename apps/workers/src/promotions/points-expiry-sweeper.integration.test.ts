import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { adjustPoints } from '@shopnetic/payments';
import { sweepPointsExpiry } from './points-expiry-sweeper.js';

/** Ledger rows are permanent: only on a database whose name contains "scratch". */
const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');

describe.skipIf(!scratch)('Points expiry sweeper (integration, plan/34 EX1, EX2)', () => {
  const prisma = getPrismaClient();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

  it('expires due batches once and warns a buyer once per batch', async () => {
    const buyer = randomUUID();
    const give = (points: number) =>
      prisma.$transaction((tx) =>
        adjustPoints(tx, { accountId: buyer, points, staffAccountId: randomUUID(), reason: 'it' }),
      );
    await give(300);
    await give(200);
    const [old, soon] = await prisma.pointsEntry.findMany({
      where: { accountId: buyer },
      orderBy: { id: 'asc' },
    });
    const now = new Date();
    // One batch already past its date, one expiring in 10 days.
    await prisma.pointsEntry.update({
      where: { id: old!.id },
      data: { expiresAt: new Date(now.getTime() - 1000) },
    });
    await prisma.pointsEntry.update({
      where: { id: soon!.id },
      data: { expiresAt: new Date(now.getTime() + 10 * 86_400_000) },
    });

    const dispatch = vi.fn().mockResolvedValue(undefined);
    const deps = { prisma, logger, dispatch, pointsLink: 'http://x/en/account/points', now };
    const first = await sweepPointsExpiry(deps);
    expect(first.pointsExpired).toBeGreaterThanOrEqual(300);
    const mine = dispatch.mock.calls.filter(([j]) => j.accountIds[0] === buyer);
    expect(mine).toHaveLength(1);
    expect(mine[0]![0]).toMatchObject({
      eventKey: 'buyer.points_expiring',
      payload: { points: '200', valueFormatted: '$2.00' },
    });

    const second = await sweepPointsExpiry(deps);
    expect(dispatch.mock.calls.filter(([j]) => j.accountIds[0] === buyer)).toHaveLength(1);
    expect(second.batchesExpired).toBe(0);
    const acc = await prisma.pointsAccount.findUniqueOrThrow({ where: { accountId: buyer } });
    expect(acc.balance).toBe(200);
  });
});

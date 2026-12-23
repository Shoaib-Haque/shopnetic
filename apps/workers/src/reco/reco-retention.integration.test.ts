import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { RECO_RAW_KEEP_DAYS, runRecoRetention } from './reco-retention.js';

/** Retention deletes for good: only on a database whose name contains "scratch". */
const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');
const DAY = 86_400_000;

/** plan/52 RC-T19, RC-P1: raw rows older than 180 days go; newer rows and linked visitors stay. */
describe.skipIf(!scratch)('Recommendations retention (integration, plan/52)', () => {
  const prisma = getPrismaClient();
  const visitors: string[] = [];
  afterAll(async () => {
    await prisma.recoVisitor.deleteMany({ where: { id: { in: visitors } } });
    await prisma.$disconnect();
  });

  const visitor = async (accountId: string | null, lastSeenAt: Date) => {
    const v = await prisma.recoVisitor.create({
      data: { tokenHash: randomBytes(32).toString('hex'), accountId, lastSeenAt },
    });
    visitors.push(v.id);
    return v.id;
  };

  it('deletes old views, searches and rail events in batches; keeps newer rows', async () => {
    const now = new Date('2027-07-01T03:50:00Z');
    const old = new Date(now.getTime() - (RECO_RAW_KEEP_DAYS + 1) * DAY);
    const fresh = new Date(now.getTime() - (RECO_RAW_KEEP_DAYS - 1) * DAY);
    const linked = await visitor(randomUUID(), old);
    const visitId = randomUUID();
    for (const createdAt of [old, old, old, fresh]) {
      await prisma.recoProductView.create({
        data: { visitorId: linked, productId: randomUUID(), visitId, source: 'direct', createdAt },
      });
    }
    await prisma.recoSearchEvent.createMany({
      data: [old, fresh].map((createdAt) => ({
        visitorId: linked,
        visitId,
        termNorm: 'shoes',
        resultCount: 1,
        createdAt,
      })),
    });
    await prisma.recoRailEvent.create({
      data: {
        visitorId: linked,
        rail: 'trending',
        surface: 'home',
        kind: 'impression',
        productIds: [randomUUID()],
        createdAt: old,
      },
    });
    // An old guest with nothing left goes; a recent guest stays.
    const oldGuest = await visitor(null, old);
    const newGuest = await visitor(null, fresh);

    const result = await runRecoRetention(prisma, now, 2);
    expect(result.views).toBeGreaterThanOrEqual(3);
    expect(result.searches).toBeGreaterThanOrEqual(1);
    expect(result.railEvents).toBeGreaterThanOrEqual(1);
    expect(await prisma.recoProductView.count({ where: { visitorId: linked } })).toBe(1);
    expect(await prisma.recoSearchEvent.count({ where: { visitorId: linked } })).toBe(1);
    expect(await prisma.recoRailEvent.count({ where: { visitorId: linked } })).toBe(0);
    // A signed-in buyer's visitor row stays even when not seen for long.
    expect(await prisma.recoVisitor.count({ where: { id: linked } })).toBe(1);
    expect(await prisma.recoVisitor.count({ where: { id: oldGuest } })).toBe(0);
    expect(await prisma.recoVisitor.count({ where: { id: newGuest } })).toBe(1);
  });
});

import type { PrismaClient } from '../../../src/index.js';
import type { SeedCtx, SeedLog } from '../ctx.js';

const SEED_POINTS = 1500;
const SEED_REASON = 'Seed: welcome points for testing (plan/34 C6a)';

/**
 * C6a loyalty points (plan/34 LP1): buyer@ gets 1,500 points ($15) so "Use points" can be tried
 * at checkout. Booked like an admin adjustment, with its ledger journal, so the points owed and
 * the `points_liability` account agree. Idempotent: skipped when the buyer already has points.
 */
export async function seedFixturePoints(
  prisma: PrismaClient,
  ctx: SeedCtx,
  log: SeedLog,
): Promise<void> {
  const accountId =
    ctx.account.get('buyer@shopnetic.test') ??
    (
      await prisma.account.findUnique({
        where: { email: 'buyer@shopnetic.test' },
        select: { id: true },
      })
    )?.id;
  if (!accountId) {
    log.info({}, 'points: buyer@ missing, skipped');
    return;
  }
  if (await prisma.pointsAccount.findUnique({ where: { accountId } })) {
    log.info({}, 'points: buyer@ already has a points account, skipped');
    return;
  }
  const expiresAt = new Date();
  expiresAt.setUTCMonth(expiresAt.getUTCMonth() + 12);

  await prisma.$transaction(async (tx) => {
    await tx.pointsAccount.create({ data: { accountId, balance: SEED_POINTS } });
    const entry = await tx.pointsEntry.create({
      data: {
        accountId,
        kind: 'adjust',
        points: SEED_POINTS,
        reason: SEED_REASON,
        expiresAt,
        remaining: SEED_POINTS,
      },
    });
    const accounts = await tx.ledgerAccount.findMany({
      where: { code: { in: ['promotion_expense', 'points_liability'] } },
      select: { id: true, code: true },
    });
    const id = (code: string) => {
      const found = accounts.find((a) => a.code === code)?.id;
      if (!found) throw new Error(`ledger account ${code} missing; run migrations first`);
      return found;
    };
    const journal = await tx.ledgerJournal.create({
      data: { type: 'points_adjust', refType: 'points_entry', refId: entry.id },
    });
    await tx.ledgerEntry.createMany({
      data: [
        {
          journalId: journal.id,
          accountId: id('promotion_expense'),
          debitMinor: BigInt(SEED_POINTS),
        },
        {
          journalId: journal.id,
          accountId: id('points_liability'),
          creditMinor: BigInt(SEED_POINTS),
        },
      ],
    });
  });
  log.info({ points: SEED_POINTS }, 'points: buyer@ seeded');
}

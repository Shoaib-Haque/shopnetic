import type { Prisma } from '@shopnetic/db';

/** Cash one staff member has and has not handed in. */
export async function openCash(
  db: Pick<Prisma.TransactionClient, 'cashCollection'>,
  staffAccountId: string,
): Promise<{ totalMinor: number; parcelCount: number }> {
  const sums = await db.cashCollection.aggregate({
    where: { staffAccountId, handinId: null },
    _sum: { amountMinor: true },
    _count: true,
  });
  return { totalMinor: Number(sums._sum.amountMinor ?? 0n), parcelCount: sums._count };
}

import type { Prisma } from '@shopnetic/db';
import type { VolumeRuleForEval } from './volume-eval.js';

/**
 * Live volume rules (plan/34 VP4) for the given sellers and products: active, not deleted, inside
 * their optional dates. A standalone helper so cart and checkout share it without an import cycle.
 */
export async function loadLiveVolumeRules(
  prisma: Pick<Prisma.TransactionClient, 'volumePrice'>,
  pairs: readonly { sellerId: string; productId: string | undefined }[],
  now: Date = new Date(),
): Promise<VolumeRuleForEval[]> {
  const sellerIds = [...new Set(pairs.map((p) => p.sellerId))];
  const productIds = [...new Set(pairs.flatMap((p) => (p.productId ? [p.productId] : [])))];
  if (sellerIds.length === 0 || productIds.length === 0) return [];
  const rows = await prisma.volumePrice.findMany({
    where: {
      sellerId: { in: sellerIds },
      productId: { in: productIds },
      status: 'active',
      deletedAt: null,
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      ],
    },
    include: { steps: { orderBy: { minQty: 'asc' } } },
  });
  return rows.map((r) => ({
    id: r.id,
    sellerId: r.sellerId,
    productId: r.productId,
    steps: r.steps.map((s) => ({ minQty: s.minQty, percentBps: s.percentBps })),
  }));
}

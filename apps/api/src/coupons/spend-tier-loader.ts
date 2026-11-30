import type { SpendTierStep } from '@shopnetic/db';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SpendTierForEval } from './coupon-eval.js';

export function sortedSteps(steps: readonly SpendTierStep[]): SpendTierStep[] {
  return [...steps].sort((a, b) =>
    a.thresholdMinor < b.thresholdMinor ? -1 : a.thresholdMinor > b.thresholdMinor ? 1 : 0,
  );
}

/**
 * Standalone helper so CouponService and SpendTierService can load live tiers
 * without an ESM circular module dependency.
 */
export async function loadLiveSpendTiers(
  prisma: PrismaService,
  sellerIds?: readonly string[],
  now: Date = new Date(),
): Promise<SpendTierForEval[]> {
  const uniqueSellers = sellerIds ? [...new Set(sellerIds)] : [];
  const rows = await prisma.spendTier.findMany({
    where: {
      status: 'active',
      startsAt: { lte: now },
      endsAt: { gt: now },
      OR: [
        { ownerType: 'platform' },
        ...(uniqueSellers.length > 0 ? [{ sellerId: { in: uniqueSellers } }] : []),
      ],
    },
    include: { steps: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (rows.length === 0) return [];
  const sids = [...new Set(rows.map((r) => r.sellerId).filter((x): x is string => x !== null))];
  const shops =
    sids.length > 0
      ? await prisma.shop.findMany({
          where: { sellerId: { in: sids } },
          select: { sellerId: true, displayName: true },
        })
      : [];
  const sellerNames = new Map(shops.map((s) => [s.sellerId, s.displayName]));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    ownerType: r.ownerType === 'platform' ? 'platform' : 'seller',
    sellerId: r.sellerId,
    sellerName: r.sellerId ? (sellerNames.get(r.sellerId) ?? null) : null,
    appliesToSaleItems: r.appliesToSaleItems,
    budgetMinor: r.budgetMinor,
    spentMinor: r.spentMinor,
    createdAt: r.createdAt,
    steps: sortedSteps(r.steps).map((s) => ({
      thresholdMinor: s.thresholdMinor,
      saveMinor: s.saveMinor,
    })),
  }));
}

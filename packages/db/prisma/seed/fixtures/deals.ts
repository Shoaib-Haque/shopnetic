import type { PrismaClient } from '../../../src/index.js';
import type { SeedCtx, SeedLog } from '../ctx.js';

/**
 * C4 demo "buy X, get Y" deals (plan/34 BG15). Both are PAUSED so existing tests and review
 * totals do not change until someone resumes them. Idempotent: a deal that already exists
 * (same seller and name) is never rewritten.
 * 1. seller@ (Apex Sellers) "Apex 3 for 2": buy 2 fx-mega-variants, get 1 free, max 2 sets.
 * 2. Platform deal for Apex "Tee + volume pack": buy 1 fx-mega-variants, get 1 fx-vol-12 at
 *    50% off, budget $500.
 */
export async function seedFixtureDeals(
  prisma: PrismaClient,
  ctx: SeedCtx,
  log: SeedLog,
): Promise<void> {
  const apexSellerId =
    ctx.seller.get('apex-sellers') ??
    (await prisma.shop.findUnique({ where: { slug: 'apex-sellers' }, select: { sellerId: true } }))
      ?.sellerId ??
    null;
  const products = await prisma.product.findMany({
    where: { slug: { in: ['fx-mega-variants', 'fx-vol-12'] } },
    select: { id: true, slug: true },
  });
  const tee = products.find((p) => p.slug === 'fx-mega-variants')?.id;
  const volume = products.find((p) => p.slug === 'fx-vol-12')?.id;
  if (!apexSellerId || !tee || !volume) {
    log.info({ apexSellerId, tee, volume }, 'deals: Apex or fixture products missing, skipped');
    return;
  }

  const startsAt = new Date('2026-01-01T00:00:00.000Z');
  const endsAt = new Date('2028-01-01T00:00:00.000Z');

  const threeForTwo = await prisma.bogoDeal.findFirst({
    where: { sellerId: apexSellerId, name: 'Apex 3 for 2' },
    select: { id: true },
  });
  if (!threeForTwo) {
    await prisma.bogoDeal.create({
      data: {
        ownerType: 'seller',
        sellerId: apexSellerId,
        name: 'Apex 3 for 2',
        buyQty: 2,
        getQty: 1,
        rewardKind: 'free',
        maxSetsPerOrder: 2,
        appliesToSaleItems: false,
        status: 'paused',
        pausedBy: 'seller',
        startsAt,
        endsAt,
        products: {
          create: [
            { productId: tee, role: 'buy' },
            { productId: tee, role: 'get' },
          ],
        },
      },
    });
  }

  const pack = await prisma.bogoDeal.findFirst({
    where: { sellerId: apexSellerId, name: 'Tee + volume pack' },
    select: { id: true },
  });
  if (!pack) {
    await prisma.bogoDeal.create({
      data: {
        ownerType: 'platform',
        sellerId: apexSellerId,
        name: 'Tee + volume pack',
        buyQty: 1,
        getQty: 1,
        rewardKind: 'percent',
        percentBps: 5000,
        appliesToSaleItems: false,
        status: 'paused',
        pausedBy: 'admin',
        budgetMinor: 50_000n,
        startsAt,
        endsAt,
        products: {
          create: [
            { productId: tee, role: 'buy' },
            { productId: volume, role: 'get' },
          ],
        },
      },
    });
  }
  log.info({}, 'deals: Apex 3 for 2 and Tee + volume pack present (paused)');
}

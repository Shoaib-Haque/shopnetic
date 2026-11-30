import type { PrismaClient } from '../../../src/index.js';
import type { SeedCtx, SeedLog } from '../ctx.js';

/**
 * Demo coupons (plan/34 C1a):
 * 1. WELCOME10 — platform 10% public code
 * 2. APEX5 — seller@'s shop $5 private code
 * 3. APEXCO15 — co_funded 15% offer (50/50 split) for seller@ not yet accepted
 */
export async function seedDemoCoupons(
  prisma: PrismaClient,
  ctx: SeedCtx,
  log: SeedLog,
): Promise<void> {
  const apexSellerId =
    ctx.seller.get('apex-sellers') ??
    (
      await prisma.shop.findUnique({
        where: { slug: 'apex-sellers' },
        select: { sellerId: true },
      })
    )?.sellerId ??
    null;

  const startsAt = new Date('2026-01-01T00:00:00.000Z');
  const endsAt = new Date('2028-01-01T00:00:00.000Z');

  await prisma.coupon.upsert({
    where: { codeNormalized: 'WELCOME10' },
    create: {
      ownerType: 'platform',
      sellerId: null,
      name: 'Welcome 10% Off',
      kind: 'percent',
      code: 'WELCOME10',
      codeNormalized: 'WELCOME10',
      percentBps: 1000,
      maxDiscountMinor: 5000n,
      amountMinor: null,
      minSpendMinor: 0n,
      platformSharePct: 100,
      appliesToSaleItems: false,
      isPublic: true,
      status: 'active',
      maxPerBuyer: 1,
      startsAt,
      endsAt,
    },
    update: {},
  });

  if (apexSellerId) {
    await prisma.coupon.upsert({
      where: { codeNormalized: 'APEX5' },
      create: {
        ownerType: 'seller',
        sellerId: apexSellerId,
        name: 'Apex $5 Off',
        kind: 'fixed',
        code: 'APEX5',
        codeNormalized: 'APEX5',
        percentBps: null,
        maxDiscountMinor: null,
        amountMinor: 500n,
        minSpendMinor: 0n,
        platformSharePct: 0,
        appliesToSaleItems: false,
        isPublic: false,
        status: 'active',
        maxPerBuyer: 1,
        startsAt,
        endsAt,
      },
      update: {},
    });

    await prisma.coupon.upsert({
      where: { codeNormalized: 'APEXCO15' },
      create: {
        ownerType: 'co_funded',
        sellerId: apexSellerId,
        name: 'Apex Co-Funded 15% Off',
        kind: 'percent',
        code: 'APEXCO15',
        codeNormalized: 'APEXCO15',
        percentBps: 1500,
        maxDiscountMinor: 3000n,
        amountMinor: null,
        minSpendMinor: 2000n,
        platformSharePct: 50,
        appliesToSaleItems: false,
        isPublic: true,
        status: 'active',
        maxPerBuyer: 1,
        startsAt,
        endsAt,
        sellerAcceptedAt: null,
        sellerStoppedAt: null,
      },
      update: {},
    });

    await prisma.coupon.upsert({
      where: { codeNormalized: 'APEXSHIP' },
      create: {
        ownerType: 'seller',
        sellerId: apexSellerId,
        name: 'Apex Free Shipping',
        kind: 'free_shipping',
        code: 'APEXSHIP',
        codeNormalized: 'APEXSHIP',
        percentBps: null,
        maxDiscountMinor: null,
        amountMinor: null,
        minSpendMinor: 0n,
        platformSharePct: 0,
        appliesToSaleItems: false,
        isPublic: false,
        status: 'active',
        maxPerBuyer: 1,
        startsAt,
        endsAt,
      },
      update: {},
    });

    const existingApexBundle = await prisma.spendTier.findFirst({
      where: { ownerType: 'seller', sellerId: apexSellerId, name: 'Apex bundle' },
      select: { id: true },
    });
    if (!existingApexBundle) {
      await prisma.spendTier.create({
        data: {
          ownerType: 'seller',
          sellerId: apexSellerId,
          name: 'Apex bundle',
          appliesToSaleItems: false,
          status: 'paused',
          pausedBy: 'seller',
          budgetMinor: null,
          startsAt,
          endsAt,
          steps: {
            create: [{ thresholdMinor: 6000n, saveMinor: 600n }],
          },
        },
      });
    }
  }

  await prisma.coupon.upsert({
    where: { codeNormalized: 'SHIPFREE' },
    create: {
      ownerType: 'platform',
      sellerId: null,
      name: 'Free Shipping Over $25',
      kind: 'free_shipping',
      code: 'SHIPFREE',
      codeNormalized: 'SHIPFREE',
      percentBps: null,
      maxDiscountMinor: null,
      amountMinor: null,
      minSpendMinor: 2500n,
      platformSharePct: 100,
      appliesToSaleItems: false,
      isPublic: true,
      status: 'active',
      maxPerBuyer: 1,
      startsAt,
      endsAt,
    },
    update: {},
  });

  const existingPlatformTier = await prisma.spendTier.findFirst({
    where: { ownerType: 'platform', sellerId: null, name: 'Spend more, save more' },
    select: { id: true },
  });
  if (!existingPlatformTier) {
    await prisma.spendTier.create({
      data: {
        ownerType: 'platform',
        sellerId: null,
        name: 'Spend more, save more',
        appliesToSaleItems: false,
        status: 'paused',
        pausedBy: 'admin',
        budgetMinor: 1_000_000n,
        startsAt,
        endsAt,
        steps: {
          create: [
            { thresholdMinor: 10_000n, saveMinor: 1500n },
            { thresholdMinor: 20_000n, saveMinor: 4000n },
          ],
        },
      },
    });
  }

  log.info({ hasSeller: Boolean(apexSellerId) }, 'demo coupons seeded');
}

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { processBulkImportJob } from '../catalog-import/bulk-import-processor.js';
import { recalculateBuybox } from '../catalog-import/recalculate-buybox.js';
import { sweepSaleWindows } from './sale-window-sweeper.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('Worker Sale Window & Buybox Recalculation (integration)', () => {
  let prisma: PrismaClient;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `w-recalc-${stamp}-${x}`;

  let seller1Id: string;
  let seller2Id: string;
  let variantId: string;
  let productId: string;
  let categoryId: string;
  let warehouse1Id: string;
  let warehouse2Id: string;
  let offer1Id: string;
  let offer2Id: string;

  beforeAll(async () => {
    prisma = getPrismaClient();

    // 1. Create test category
    const cat = await prisma.category.create({
      data: {
        slug: s('cat'),
        nameI18n: { en: 'Test Category' },
      },
    });
    categoryId = cat.id;

    // 2. Create test product & variant
    const product = await prisma.product.create({
      data: {
        titleI18n: { en: 'Test Buybox Product' },
        slug: s('prod'),
        currency: 'USD',
        status: 'active',
        categoryId,
      },
    });
    productId = product.id;

    const variant = await prisma.variant.create({
      data: {
        productId,
        skuCode: s('sku'),
        comboSignature: s('combo'),
        status: 'active',
      },
    });
    variantId = variant.id;

    // 3. Create approved test sellers & warehouses
    const account1 = await prisma.account.create({
      data: {
        email: `${s('seller1')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const seller1 = await prisma.seller.create({
      data: {
        accountId: account1.id,
        legalName: 'Seller One LLC',
        country: 'US',
        status: 'approved',
      },
    });
    seller1Id = seller1.id;

    const account2 = await prisma.account.create({
      data: {
        email: `${s('seller2')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const seller2 = await prisma.seller.create({
      data: {
        accountId: account2.id,
        legalName: 'Seller Two LLC',
        country: 'US',
        status: 'approved',
      },
    });
    seller2Id = seller2.id;

    const wh1 = await prisma.warehouse.create({
      data: {
        sellerId: seller1Id,
        name: 'Warehouse 1',
        address: { line1: '123 St', city: 'City', postalCode: '10001', country: 'US' },
      },
    });
    warehouse1Id = wh1.id;

    const wh2 = await prisma.warehouse.create({
      data: {
        sellerId: seller2Id,
        name: 'Warehouse 2',
        address: { line1: '456 Ave', city: 'City', postalCode: '10001', country: 'US' },
      },
    });
    warehouse2Id = wh2.id;
  });

  afterAll(async () => {
    // Clean up
    await prisma.buybox.deleteMany({ where: { variantId } }).catch(() => {});
    await prisma.stock
      .deleteMany({ where: { offerId: { in: [offer1Id, offer2Id].filter(Boolean) } } })
      .catch(() => {});
    await prisma.offer.deleteMany({ where: { variantId } }).catch(() => {});
    await prisma.warehouse
      .deleteMany({ where: { id: { in: [warehouse1Id, warehouse2Id].filter(Boolean) } } })
      .catch(() => {});
    await prisma.seller
      .deleteMany({ where: { id: { in: [seller1Id, seller2Id].filter(Boolean) } } })
      .catch(() => {});
    await prisma.variant.deleteMany({ where: { id: variantId } }).catch(() => {});
    await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
    await prisma.category.deleteMany({ where: { id: categoryId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it('drops buybox to sale price when sale is active, then reverts when sale expires', async () => {
    const now = new Date();

    // Seller 1 has offer with regular price 2000 ($20.00) and promotional sale price 1400 ($14.00)
    const o1 = await prisma.offer.create({
      data: {
        variantId,
        sellerId: seller1Id,
        currency: 'USD',
        priceMinor: 2000n,
        salePriceMinor: 1400n,
        saleStartsAt: new Date(now.getTime() - 3600_000), // started 1h ago
        saleEndsAt: new Date(now.getTime() + 3600_000), // ends in 1h
        handlingDays: 2,
        status: 'active',
      },
    });
    offer1Id = o1.id;

    await prisma.stock.create({
      data: {
        offerId: offer1Id,
        warehouseId: warehouse1Id,
        onHand: 20,
        reserved: 0,
      },
    });

    // Seller 2 has offer with regular price 1800 ($18.00), no sale
    const o2 = await prisma.offer.create({
      data: {
        variantId,
        sellerId: seller2Id,
        currency: 'USD',
        priceMinor: 1800n,
        handlingDays: 2,
        status: 'active',
      },
    });
    offer2Id = o2.id;

    await prisma.stock.create({
      data: {
        offerId: offer2Id,
        warehouseId: warehouse2Id,
        onHand: 15,
        reserved: 0,
      },
    });

    // 1. Recalculate while Seller 1's sale is ACTIVE: Seller 1 should win at 1400 ($14.00)
    await recalculateBuybox(prisma, variantId);

    const activeBuybox = await prisma.buybox.findUnique({
      where: { variantId },
    });
    expect(activeBuybox).not.toBeNull();
    expect(activeBuybox?.winningOfferId).toBe(offer1Id);
    expect(activeBuybox?.winningPriceMinor).toBe(1400n);
    expect(activeBuybox?.minPriceMinor).toBe(1400n);
    expect(activeBuybox?.maxPriceMinor).toBe(1800n);

    // 2. Simulate sale EXPIRATION: update saleEndsAt to 1 hour in the past
    await prisma.offer.update({
      where: { id: offer1Id },
      data: {
        saleEndsAt: new Date(now.getTime() - 3600_000), // EXPIRED 1h ago
      },
    });

    // 3. Recalculate after expiration: Seller 1's price is now 2000n, so Seller 2 wins at 1800n!
    await recalculateBuybox(prisma, variantId);

    const expiredBuybox = await prisma.buybox.findUnique({
      where: { variantId },
    });
    expect(expiredBuybox).not.toBeNull();
    expect(expiredBuybox?.winningOfferId).toBe(offer2Id);
    expect(expiredBuybox?.winningPriceMinor).toBe(1800n);
    expect(expiredBuybox?.minPriceMinor).toBe(1800n);
    expect(expiredBuybox?.maxPriceMinor).toBe(2000n);
  });

  it('CSV import and the sweeper write the price history (plan/49 CM-T3)', async () => {
    const importPrice = async (price: string): Promise<void> => {
      const job = await prisma.importJob.create({
        data: {
          type: 'offers',
          plane: 'marketplace',
          actorId: seller1Id,
          sellerId: seller1Id,
          fileKey: 'x',
        },
      });
      const csv = `variantSku,priceMinor,currency,condition,warehouseName,initialStock\n${s('sku')},${price},USD,new,Warehouse 1,5`;
      await processBulkImportJob(prisma, {
        readBuffer: () => Promise.resolve(Buffer.from(csv)),
        saveFile: () => Promise.reject(new Error('not used')),
      })({
        data: {
          importJobId: job.id,
          type: 'offers',
          plane: 'marketplace',
          actorId: seller1Id,
          sellerId: seller1Id,
          fileKey: 'x',
        },
        updateProgress: () => Promise.resolve(),
      });
      const done = await prisma.importJob.delete({ where: { id: job.id } });
      expect(done.rowErrors ?? []).toEqual([]);
    };
    const prices = async (): Promise<bigint[]> =>
      (
        await prisma.offerPriceHistory.findMany({
          where: { offerId: offer1Id },
          orderBy: { fromAt: 'asc' },
        })
      ).map((r) => r.priceMinor);

    await importPrice('2100');
    await importPrice('1900');
    expect(await prices()).toEqual([2000n, 2100n, 1900n]); // 2000: the price before the first import

    // A sale starts a moment after it was entered; nobody edits the offer, only the sweeper runs.
    const startsAt = new Date(Date.now() + 60_000);
    await prisma.offer.update({
      where: { id: offer1Id },
      data: { salePriceMinor: 1500n, saleStartsAt: startsAt, saleEndsAt: null },
    });
    await sweepSaleWindows({
      prisma,
      redis: { get: () => Promise.resolve(null), set: () => Promise.resolve('OK') },
      searchIndexQueue: { add: () => Promise.resolve() },
      env: { SALE_WINDOW_LOOKBACK_HOURS: 0.1, SALE_WINDOW_OVERLAP_MS: 0 },
      now: new Date(startsAt.getTime() + 90_000),
    });
    expect(await prices()).toEqual([2000n, 2100n, 1900n, 1500n]);
    const open = await prisma.offerPriceHistory.findFirstOrThrow({
      where: { offerId: offer1Id, toAt: null },
    });
    expect(open.fromAt).toEqual(startsAt);
  });
});

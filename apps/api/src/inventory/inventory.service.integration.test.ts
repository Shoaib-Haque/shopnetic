import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import { AuditService } from '../audit/audit.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SellerService } from '../seller/seller.service.js';
import { WarehouseService } from './warehouse.service.js';
import { BuyboxService } from './buybox.service.js';
import { StockService } from './stock.service.js';
import { OfferService } from './offer.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('Inventory, Offers, Stock & Buybox (integration)', () => {
  let prisma: PrismaClient;
  let sellerService: SellerService;
  let warehouseService: WarehouseService;
  let buyboxService: BuyboxService;
  let stockService: StockService;
  let offerService: OfferService;

  let staffActor: Actor;
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-inv-${stamp}-${x}`;

  let testSeller1Id: string;
  let testSeller2Id: string;
  let testVariantId: string;
  let warehouse1Id: string;
  let warehouse2Id: string;
  let offer1Id: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    const audit = new AuditService(pr);

    buyboxService = new BuyboxService(pr);
    sellerService = new SellerService(pr, audit, buyboxService);
    warehouseService = new WarehouseService(pr, audit);
    stockService = new StockService(pr, audit, buyboxService);
    offerService = new OfferService(pr, audit, buyboxService);

    const staffAccount = await prisma.account.create({
      data: {
        email: `${s('staff')}@shopnetic.test`,
        plane: 'staff',
        status: 'active',
      },
    });
    staffActor = {
      accountId: staffAccount.id,
      plane: 'staff',
      grants: [
        {
          role: 'ADMIN',
          scopeType: 'global',
          scopeId: null,
          permissions: [
            Permission.OFFER_MANAGE,
            Permission.INVENTORY_MANAGE,
            Permission.SELLER_APPROVE,
          ],
        },
      ],
    };

    // 1. Create 2 test sellers
    const sellerAccount1 = await prisma.account.create({
      data: {
        email: `${s('seller1')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const seller1Actor: Actor = {
      accountId: sellerAccount1.id,
      plane: 'marketplace',
      grants: [],
    };
    const s1 = await sellerService.create(
      {
        legalName: 'Test Seller Alpha LLC',
        type: 'business',
        country: 'US',
        shop: {
          slug: s('alpha-shop'),
          displayName: 'Alpha Store',
        },
      },
      seller1Actor,
      {},
    );
    testSeller1Id = s1.id;

    const sellerAccount2 = await prisma.account.create({
      data: {
        email: `${s('seller2')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const seller2Actor: Actor = {
      accountId: sellerAccount2.id,
      plane: 'marketplace',
      grants: [],
    };
    const s2 = await sellerService.create(
      {
        legalName: 'Test Seller Beta LLC',
        type: 'business',
        country: 'US',
        shop: {
          slug: s('beta-shop'),
          displayName: 'Beta Store',
        },
      },
      seller2Actor,
      {},
    );
    testSeller2Id = s2.id;

    // 2. Create a test category and product with variant
    const cat = await prisma.category.create({
      data: {
        slug: s('inv-cat'),
        nameI18n: { en: s('Inventory Test Cat') },
        brandRequirement: 'none',
      },
    });
    await prisma.$executeRawUnsafe(
      `UPDATE catalog.category SET path = $1::ltree WHERE id = $2::uuid`,
      cat.id.replace(/-/g, ''),
      cat.id,
    );

    const product = await prisma.product.create({
      data: {
        slug: s('inv-product'),
        categoryId: cat.id,
        titleI18n: { en: s('Test Inventory Item') },
        status: 'active',
      },
    });

    const variant = await prisma.variant.create({
      data: {
        productId: product.id,
        skuCode: s('SKU-INV-1'),
        comboSignature: '',
        status: 'active',
      },
    });
    testVariantId = variant.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    try {
      const testProducts = await prisma.product.findMany({
        where: { slug: { startsWith: `itest-inv-${stamp}-` } },
        select: { id: true },
      });
      const prodIds = testProducts.map((p) => p.id);

      const testVariants = await prisma.variant.findMany({
        where: {
          OR: [{ productId: { in: prodIds } }, { skuCode: { startsWith: `itest-inv-${stamp}-` } }],
        },
        select: { id: true },
      });
      const varIds = testVariants.map((v) => v.id);

      const testAccounts = await prisma.account.findMany({
        where: { email: { startsWith: `itest-inv-${stamp}-` } },
        select: { id: true },
      });
      const accountIds = testAccounts.map((a) => a.id);

      const testSellers = await prisma.seller.findMany({
        where: { accountId: { in: accountIds } },
        select: { id: true },
      });
      const sellerIds = testSellers.map((s) => s.id);

      const testWarehouses = await prisma.warehouse.findMany({
        where: { sellerId: { in: sellerIds } },
        select: { id: true },
      });
      const warehouseIds = testWarehouses.map((w) => w.id);

      if (warehouseIds.length > 0 || sellerIds.length > 0 || varIds.length > 0) {
        await prisma.stock.deleteMany({
          where: {
            OR: [
              { warehouseId: { in: warehouseIds } },
              { offer: { sellerId: { in: sellerIds } } },
              { offer: { variantId: { in: varIds } } },
            ],
          },
        });
      }

      if (sellerIds.length > 0 || varIds.length > 0) {
        await prisma.offer.deleteMany({
          where: {
            OR: [{ sellerId: { in: sellerIds } }, { variantId: { in: varIds } }],
          },
        });
      }

      if (warehouseIds.length > 0) {
        await prisma.warehouse.deleteMany({
          where: { id: { in: warehouseIds } },
        });
      }

      if (prodIds.length > 0) {
        await prisma.variant.deleteMany({ where: { productId: { in: prodIds } } });
        await prisma.product.deleteMany({ where: { id: { in: prodIds } } });
      }

      await prisma.$executeRawUnsafe(
        `DELETE FROM catalog.category WHERE slug LIKE $1`,
        `itest-inv-${stamp}-%`,
      );

      if (sellerIds.length > 0) {
        await prisma.shop.deleteMany({ where: { sellerId: { in: sellerIds } } });
        await prisma.seller.deleteMany({ where: { id: { in: sellerIds } } });
      }

      if (accountIds.length > 0) {
        await prisma.grant.deleteMany({ where: { accountId: { in: accountIds } } });
        await prisma.auditEvent.deleteMany({ where: { actorAccountId: { in: accountIds } } });
        await prisma.account.deleteMany({ where: { id: { in: accountIds } } });
      }
    } finally {
      await prisma.$disconnect();
    }
  });

  describe('Warehouse management', () => {
    it('creates default and secondary warehouses for seller', async () => {
      const wh1 = await warehouseService.create(
        testSeller1Id,
        {
          name: 'Primary Austin Warehouse',
          isDefault: true,
          address: {
            line1: '100 Main St',
            city: 'Austin',
            state: 'TX',
            postalCode: '78701',
            country: 'US',
          },
        },
        staffActor,
        {},
      );
      warehouse1Id = wh1.id;
      expect(wh1.isDefault).toBe(true);
      expect(wh1.sellerId).toBe(testSeller1Id);

      const wh2 = await warehouseService.create(
        testSeller1Id,
        {
          name: 'Dallas Distribution Hub',
          isDefault: false,
          address: {
            line1: '200 Commerce St',
            city: 'Dallas',
            state: 'TX',
            postalCode: '75201',
            country: 'US',
          },
        },
        staffActor,
        {},
      );
      warehouse2Id = wh2.id;
      expect(wh2.isDefault).toBe(false);

      const whSeller2 = await warehouseService.create(
        testSeller2Id,
        {
          name: 'Beta Houston Depot',
          isDefault: true,
          address: {
            line1: '500 Space Center Blvd',
            city: 'Houston',
            state: 'TX',
            postalCode: '77058',
            country: 'US',
          },
        },
        staffActor,
        {},
      );

      const listSeller1 = await warehouseService.list(testSeller1Id);
      expect(listSeller1.length).toBeGreaterThanOrEqual(2);
      expect(listSeller1[0]?.id).toBe(wh1.id); // default first
      expect(listSeller1.some((w) => w.id === warehouse2Id)).toBe(true);
      expect(listSeller1.some((w) => w.id === whSeller2.id)).toBe(false); // strictly isolated from seller2

      const listSeller2 = await warehouseService.list(testSeller2Id);
      expect(listSeller2.some((w) => w.id === whSeller2.id)).toBe(true);
      expect(listSeller2.some((w) => w.id === wh1.id)).toBe(false); // strictly isolated from seller1
      expect(listSeller2.some((w) => w.id === warehouse2Id)).toBe(false);

      const allList = await warehouseService.list();
      expect(allList.length).toBeGreaterThanOrEqual(listSeller1.length + listSeller2.length);
      expect(allList.some((w) => w.id === wh1.id)).toBe(true);
      expect(allList.some((w) => w.id === warehouse2Id)).toBe(true);
      expect(allList.some((w) => w.id === whSeller2.id)).toBe(true);
    });
  });

  describe('Offer creation & validation', () => {
    it('rejects offer if price <= 0', async () => {
      await expect(
        offerService.create(
          testSeller1Id,
          {
            variantId: testVariantId,
            priceMinor: '0',
            currency: 'USD',
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'OFFER_PRICE_INVALID' });
    });

    it('rejects offer for non-existent variant', async () => {
      await expect(
        offerService.create(
          testSeller1Id,
          {
            variantId: '00000000-0000-0000-0000-000000000000',
            priceMinor: '1999',
            currency: 'USD',
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'OFFER_VARIANT_INVALID' });
    });

    it('validates handlingDays on offer creation (6 -> field error naming handlingDays, 5 -> ok)', async () => {
      let err: unknown;
      try {
        await offerService.create(
          testSeller1Id,
          {
            variantId: testVariantId,
            priceMinor: '1999',
            currency: 'USD',
            handlingDays: 6,
          },
          staffActor,
          {},
        );
      } catch (e) {
        err = e;
      }
      expect(err).toBeDefined();
      expect(err).toBeInstanceOf(ZodError);
      const zodErr = err as ZodError;
      const issue = zodErr.issues.find((i) => i.path.includes('handlingDays'));
      expect(issue).toBeDefined();

      const validOffer = await offerService.create(
        testSeller2Id,
        {
          variantId: testVariantId,
          priceMinor: '1999',
          currency: 'USD',
          handlingDays: 5,
        },
        staffActor,
        {},
      );
      expect(validOffer.handlingDays).toBe(5);
      await prisma.offer.delete({ where: { id: validOffer.id } });
    });

    it('creates offer with initial stock and calculates buybox', async () => {
      const offer1 = await offerService.create(
        testSeller1Id,
        {
          variantId: testVariantId,
          priceMinor: '2500', // $25.00
          currency: 'USD',
          warehouseId: warehouse1Id,
          initialStock: 10,
        },
        staffActor,
        {},
      );
      offer1Id = offer1.id;

      expect(offer1.sellerId).toBe(testSeller1Id);
      expect(offer1.priceMinor).toBe('2500');
      expect(offer1.totalOnHand).toBe(10);
      expect(offer1.totalAvailable).toBe(10);
      expect(offer1.isBuyboxWinner).toBe(true);

      const buybox = await buyboxService.get(testVariantId);
      expect(buybox).not.toBeNull();
      expect(buybox?.winningOfferId).toBe(offer1.id);
      expect(buybox?.winningSellerId).toBe(testSeller1Id);
      expect(buybox?.winningPriceMinor).toBe('2500');
      expect(buybox?.sellerCount).toBe(1);
    });

    it('records the price history when an offer is created and edited (plan/49 CM-T3)', async () => {
      const prices = async (): Promise<[bigint, boolean][]> =>
        (
          await prisma.offerPriceHistory.findMany({
            where: { offerId: offer1Id },
            orderBy: { fromAt: 'asc' },
          })
        ).map((r) => [r.priceMinor, r.toAt === null]);
      expect(await prices()).toEqual([[2500n, true]]);

      await offerService.update(offer1Id, { salePriceMinor: '2400' }, staffActor, {});
      await offerService.update(offer1Id, { salePriceMinor: null }, staffActor, {});
      expect(await prices()).toEqual([
        [2500n, false],
        [2400n, false],
        [2500n, true],
      ]);
    });

    it('rejects duplicate active offer for same seller and variant', async () => {
      await expect(
        offerService.create(
          testSeller1Id,
          {
            variantId: testVariantId,
            priceMinor: '2400',
            currency: 'USD',
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'OFFER_ALREADY_EXISTS' });
    });

    it('rejects offer if salePriceMinor >= priceMinor', async () => {
      await expect(
        offerService.create(
          testSeller2Id,
          {
            variantId: testVariantId,
            priceMinor: '2000',
            salePriceMinor: '2500',
            currency: 'USD',
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'OFFER_SALE_PRICE_INVALID' });
    });

    it('rejects offer if saleEndsAt <= saleStartsAt', async () => {
      await expect(
        offerService.create(
          testSeller2Id,
          {
            variantId: testVariantId,
            priceMinor: '2000',
            currency: 'USD',
            saleStartsAt: '2026-12-01T00:00:00.000Z',
            saleEndsAt: '2026-11-01T00:00:00.000Z',
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'OFFER_SALE_DATES_INVALID' });
    });

    it('rejects offer if maxQty < minQty', async () => {
      await expect(
        offerService.create(
          testSeller2Id,
          {
            variantId: testVariantId,
            priceMinor: '2000',
            currency: 'USD',
            minQty: 5,
            maxQty: 2,
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'OFFER_ORDER_LIMITS_INVALID' });
    });

    it('rejects offer if initialStock > 0 and warehouseId is missing', async () => {
      await expect(
        offerService.create(
          testSeller2Id,
          {
            variantId: testVariantId,
            priceMinor: '2000',
            currency: 'USD',
            initialStock: 10,
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'OFFER_WAREHOUSE_REQUIRED' });
    });

    it('rejects offer if warehouseId belongs to a different seller', async () => {
      // warehouse1 belongs to seller 1, attempting to create offer for seller 2 using warehouse1
      await expect(
        offerService.create(
          testSeller2Id,
          {
            variantId: testVariantId,
            priceMinor: '2000',
            currency: 'USD',
            initialStock: 10,
            warehouseId: warehouse1Id,
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'WAREHOUSE_NOT_FOUND', status: 404 });
    });

    it('rejects offer with unsupported currency code', async () => {
      await expect(
        offerService.create(
          testSeller2Id,
          {
            variantId: testVariantId,
            priceMinor: '2000',
            currency: 'ZZZ' as never,
          },
          staffActor,
          {},
        ),
      ).rejects.toThrow();
    });
  });

  describe('Buybox competition & stock changes', () => {
    let offer2Id: string;

    it('seller 2 beats seller 1 price and takes the buybox', async () => {
      // Create warehouse for seller 2
      const s2Wh = await warehouseService.create(
        testSeller2Id,
        {
          name: 'Beta LA Depot',
          isDefault: true,
          address: {
            line1: '500 Sunset Blvd',
            city: 'Los Angeles',
            state: 'CA',
            postalCode: '90028',
            country: 'US',
          },
        },
        staffActor,
        {},
      );

      // Seller 2 lists at $20.00 with 5 stock
      const offer2 = await offerService.create(
        testSeller2Id,
        {
          variantId: testVariantId,
          priceMinor: '2000', // $20.00 < $25.00
          currency: 'USD',
          warehouseId: s2Wh.id,
          initialStock: 5,
        },
        staffActor,
        {},
      );
      offer2Id = offer2.id;

      expect(offer2.isBuyboxWinner).toBe(true);

      const buybox = await buyboxService.get(testVariantId);
      expect(buybox?.winningOfferId).toBe(offer2.id);
      expect(buybox?.winningSellerId).toBe(testSeller2Id);
      expect(buybox?.winningPriceMinor).toBe('2000');
      expect(buybox?.sellerCount).toBe(2);
      expect(buybox?.minPriceMinor).toBe('2000');
      expect(buybox?.maxPriceMinor).toBe('2500');
    });

    it('seller 2 running out of stock returns buybox to seller 1', async () => {
      // Find seller 2's stock row
      const offer2 = await offerService.get(offer2Id);
      const stock = offer2.stocks[0]!;

      // Set stock onHand to 0
      await stockService.update(
        offer2Id,
        stock.warehouseId,
        {
          onHand: 0,
        },
        staffActor,
        {},
      );

      const updatedOffer2 = await offerService.get(offer2Id);
      expect(updatedOffer2.totalAvailable).toBe(0);
      expect(updatedOffer2.isBuyboxWinner).toBe(false);

      // Seller 1 now wins because they are in-stock
      const buybox = await buyboxService.get(testVariantId);
      expect(buybox?.winningSellerId).toBe(testSeller1Id);
      expect(buybox?.winningPriceMinor).toBe('2500');
    });

    it('seller 2 sale price wins buybox upon restocking', async () => {
      const offer2 = await offerService.get(offer2Id);
      const stock = offer2.stocks[0]!;

      // Update offer 2 with sale price $18.00
      await offerService.update(
        offer2Id,
        {
          salePriceMinor: '1800',
        },
        staffActor,
        {},
      );

      // Restock 3 items
      await stockService.update(
        offer2Id,
        stock.warehouseId,
        {
          onHand: 3,
        },
        staffActor,
        {},
      );

      const buybox = await buyboxService.get(testVariantId);
      expect(buybox?.winningOfferId).toBe(offer2Id);
      expect(buybox?.winningPriceMinor).toBe('1800');
    });

    it('soft-deleting seller 2 offer leaves seller 1 as winner', async () => {
      await offerService.remove(offer2Id, staffActor, {});

      const buybox = await buyboxService.get(testVariantId);
      expect(buybox?.winningSellerId).toBe(testSeller1Id);
      expect(buybox?.winningPriceMinor).toBe('2500');
      expect(buybox?.sellerCount).toBe(1);

      // Deleted offer cannot be fetched by get
      await expect(offerService.get(offer2Id)).rejects.toMatchObject({ code: 'OFFER_NOT_FOUND' });
    });

    it('suspending a seller removes their offers from buybox and storefront listings, and reactivation restores them', async () => {
      // 1. Restore seller 2's offer so seller 2 beats seller 1 again
      await offerService.restore(offer2Id, staffActor, {});
      let buybox = await buyboxService.get(testVariantId);
      expect(buybox?.winningSellerId).toBe(testSeller2Id);
      expect(buybox?.sellerCount).toBe(2);

      let variantOffers = await offerService.listByVariant(testVariantId);
      expect(variantOffers.some((o) => o.id === offer2Id)).toBe(true);

      // 2. Suspend seller 2
      await sellerService.updateStatus(
        testSeller2Id,
        {
          status: 'suspended',
          reason: 'Conduct violation: disciplinary suspension',
        },
        staffActor,
        {},
      );

      // 3. Buybox automatically recalculates via seller updateStatus cascade
      buybox = await buyboxService.get(testVariantId);
      expect(buybox?.winningSellerId).toBe(testSeller1Id);
      expect(buybox?.winningPriceMinor).toBe('2500');
      expect(buybox?.sellerCount).toBe(1);

      // 4. Storefront variant offer listing excludes suspended seller 2
      variantOffers = await offerService.listByVariant(testVariantId);
      expect(variantOffers.some((o) => o.id === offer2Id)).toBe(false);
      expect(variantOffers.some((o) => o.id === offer1Id)).toBe(true);

      // 5. Reactivate seller 2
      await sellerService.updateStatus(
        testSeller2Id,
        {
          status: 'approved',
        },
        staffActor,
        {},
      );

      // 6. Buybox restores seller 2 as winner
      buybox = await buyboxService.get(testVariantId);
      expect(buybox?.winningSellerId).toBe(testSeller2Id);
      expect(buybox?.sellerCount).toBe(2);

      // 7. Storefront variant offer listing includes seller 2 again
      variantOffers = await offerService.listByVariant(testVariantId);
      expect(variantOffers.some((o) => o.id === offer2Id)).toBe(true);
    });

    it('verifies transactional outbox records were recorded', async () => {
      const outboxEntries = await prisma.inventoryOutbox.findMany({
        where: {
          aggregateType: 'offer',
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      });

      expect(outboxEntries.length).toBeGreaterThanOrEqual(1);
      const events = outboxEntries.map((e) => e.eventType);
      expect(events).toContain('offer.created');
      expect(events).toContain('offer.deleted');
    });

    it('enforces optimistic concurrency control on offer updates (expectedUpdatedAt)', async () => {
      const current = await offerService.get(offer1Id);

      // Stale timestamp should reject with CONFLICT (409)
      await expect(
        offerService.update(
          offer1Id,
          {
            priceMinor: '2600',
            expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });

      // Correct timestamp should succeed
      const updated = await offerService.update(
        offer1Id,
        {
          priceMinor: '2600',
          expectedUpdatedAt: current.updatedAt,
        },
        staffActor,
        {},
      );
      expect(updated.priceMinor).toBe('2600');
    });

    it('validates handlingDays on offer update (6 -> field error naming handlingDays, 5 -> ok)', async () => {
      const current = await offerService.get(offer1Id);
      let err: unknown;
      try {
        await offerService.update(
          offer1Id,
          {
            handlingDays: 6,
            expectedUpdatedAt: current.updatedAt,
          },
          staffActor,
          {},
        );
      } catch (e) {
        err = e;
      }
      expect(err).toBeDefined();
      expect(err).toBeInstanceOf(ZodError);
      const zodErr = err as ZodError;
      const issue = zodErr.issues.find((i) => i.path.includes('handlingDays'));
      expect(issue).toBeDefined();

      const updated = await offerService.update(
        offer1Id,
        {
          handlingDays: 5,
          expectedUpdatedAt: current.updatedAt,
        },
        staffActor,
        {},
      );
      expect(updated.handlingDays).toBe(5);
    });

    it('loads an offer with handling_days 20 written by SQL in list query without error', async () => {
      await prisma.$executeRawUnsafe(
        `UPDATE inventory.offer SET handling_days = 20 WHERE id = $1::uuid`,
        offer1Id,
      );

      const listResult = await offerService.list({ sellerId: testSeller1Id });
      const found = listResult.items.find((o) => o.id === offer1Id);
      expect(found).toBeDefined();
      expect(found?.handlingDays).toBe(20);

      await prisma.$executeRawUnsafe(
        `UPDATE inventory.offer SET handling_days = 5 WHERE id = $1::uuid`,
        offer1Id,
      );
    });

    it('rejects offer update if salePriceMinor >= effective priceMinor', async () => {
      // offer1 currently has priceMinor 2600
      await expect(
        offerService.update(
          offer1Id,
          {
            salePriceMinor: '3000',
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'OFFER_SALE_PRICE_INVALID' });
    });

    it('rejects offer update if saleEndsAt <= effective saleStartsAt', async () => {
      // First update valid saleStartsAt
      const withStart = await offerService.update(
        offer1Id,
        {
          saleStartsAt: '2026-12-01T00:00:00.000Z',
        },
        staffActor,
        {},
      );
      expect(withStart.saleStartsAt).toBe('2026-12-01T00:00:00.000Z');

      // Attempting to set saleEndsAt before existing saleStartsAt must fail with OFFER_SALE_DATES_INVALID
      await expect(
        offerService.update(
          offer1Id,
          {
            saleEndsAt: '2026-11-01T00:00:00.000Z',
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'OFFER_SALE_DATES_INVALID' });
    });

    it('rejects offer update if maxQty < effective minQty', async () => {
      // Set minQty to 10
      await offerService.update(
        offer1Id,
        {
          minQty: 10,
        },
        staffActor,
        {},
      );

      // Attempting to set maxQty to 3 < 10 must fail with OFFER_ORDER_LIMITS_INVALID
      await expect(
        offerService.update(
          offer1Id,
          {
            maxQty: 3,
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'OFFER_ORDER_LIMITS_INVALID' });
    });

    it('rejects offer update with mutually conflicting salePriceMinor and priceMinor in single payload', async () => {
      await expect(
        offerService.update(
          offer1Id,
          {
            priceMinor: '2000',
            salePriceMinor: '2500',
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'OFFER_SALE_PRICE_INVALID' });
    });

    it('enforces optimistic concurrency control and atomic delta on stock updates', async () => {
      const current = await offerService.get(offer1Id);
      const stock = current.stocks[0]!;

      // Stale stock expectedUpdatedAt should reject with CONFLICT (409)
      await expect(
        stockService.update(
          offer1Id,
          stock.warehouseId,
          {
            onHand: 20,
            expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });

      // Atomic delta increment
      const updatedStock = await stockService.update(
        offer1Id,
        stock.warehouseId,
        {
          delta: 5,
          expectedUpdatedAt: stock.updatedAt,
        },
        staffActor,
        {},
      );
      expect(updatedStock.onHand).toBe(stock.onHand + 5);
    });

    it('enforces optimistic concurrency control on warehouse updates (expectedUpdatedAt)', async () => {
      const wh = await warehouseService.get(warehouse1Id);

      await expect(
        warehouseService.update(
          warehouse1Id,
          { name: 'Concurrent Stale Depot', expectedUpdatedAt: '2020-01-01T00:00:00.000Z' },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });

      const ok = await warehouseService.update(
        warehouse1Id,
        { name: 'Concurrent Fresh Depot', expectedUpdatedAt: wh.updatedAt },
        staffActor,
        {},
      );
      expect(ok.name).toBe('Concurrent Fresh Depot');
    });

    it('rejects offer mutations and stock adjustments on archived or pending products', async () => {
      const cat = await prisma.category.findFirstOrThrow({
        where: { slug: { startsWith: `itest-inv-${stamp}-` } },
      });
      const prodArchived = await prisma.product.create({
        data: {
          slug: s('archived-prod'),
          categoryId: cat.id,
          titleI18n: { en: s('Archived Item') },
          status: 'archived',
          deletedAt: new Date(),
        },
      });
      const varArchived = await prisma.variant.create({
        data: {
          productId: prodArchived.id,
          skuCode: s('SKU-ARCHIVED'),
          comboSignature: '',
          status: 'active',
        },
      });

      await expect(
        offerService.create(
          testSeller1Id,
          {
            variantId: varArchived.id,
            priceMinor: '1999',
            currency: 'USD',
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'PRODUCT_PARENT_ARCHIVED', status: 409 });

      const prodPending = await prisma.product.create({
        data: {
          slug: s('pending-prod'),
          categoryId: cat.id,
          titleI18n: { en: s('Pending Item') },
          status: 'pending',
        },
      });
      const varPending = await prisma.variant.create({
        data: {
          productId: prodPending.id,
          skuCode: s('SKU-PENDING'),
          comboSignature: '',
          status: 'active',
        },
      });

      await expect(
        offerService.create(
          testSeller1Id,
          {
            variantId: varPending.id,
            priceMinor: '1999',
            currency: 'USD',
          },
          staffActor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'PRODUCT_IN_REVIEW', status: 409 });

      const liveProduct = await prisma.product.findFirstOrThrow({
        where: { slug: s('inv-product') },
      });
      await prisma.product.update({
        where: { id: liveProduct.id },
        data: { status: 'archived', deletedAt: new Date() },
      });

      await expect(
        stockService.update(offer1Id, warehouse1Id, { delta: 1 }, staffActor, {}),
      ).rejects.toMatchObject({ code: 'PRODUCT_PARENT_ARCHIVED', status: 409 });

      await prisma.product.update({
        where: { id: liveProduct.id },
        data: { status: 'pending', deletedAt: null },
      });

      await expect(
        stockService.update(offer1Id, warehouse1Id, { delta: 1 }, staffActor, {}),
      ).rejects.toMatchObject({ code: 'PRODUCT_IN_REVIEW', status: 409 });

      await prisma.product.update({
        where: { id: liveProduct.id },
        data: { status: 'active', deletedAt: null },
      });
    });

    it('orders offers by price ascending and supports offset pagination and seller search', async () => {
      // 1. Create a dedicated test variant
      const cat = await prisma.category.findFirstOrThrow({ where: { slug: s('inv-cat') } });
      const product = await prisma.product.create({
        data: {
          slug: s('paging-product'),
          categoryId: cat.id,
          titleI18n: { en: 'Paging Test Product' },
          currency: 'USD',
          status: 'active',
        },
      });
      const variant = await prisma.variant.create({
        data: {
          productId: product.id,
          skuCode: s('SKU-PAGING'),
          gtin: '9780201379624',
          comboSignature: '',
          status: 'active',
        },
      });

      // 2. Create 3 offers with distinct sellers & prices
      const sellerAccount3 = await prisma.account.create({
        data: {
          email: `${s('seller3')}@shopnetic.test`,
          plane: 'marketplace',
          status: 'active',
        },
      });
      const s3 = await sellerService.create(
        {
          legalName: 'Test Seller Gamma LLC',
          type: 'business',
          country: 'US',
          shop: {
            slug: s('gamma-shop'),
            displayName: 'Gamma Store',
          },
        },
        { accountId: sellerAccount3.id, plane: 'marketplace', grants: [] },
        {},
      );

      const o1 = await offerService.create(
        testSeller1Id,
        {
          variantId: variant.id,
          priceMinor: '2500', // $25.00
          currency: 'USD',
          status: 'active',
        },
        staffActor,
        {},
      );
      const o2 = await offerService.create(
        testSeller2Id,
        {
          variantId: variant.id,
          priceMinor: '1500', // $15.00
          currency: 'USD',
          status: 'active',
        },
        staffActor,
        {},
      );
      const o3 = await offerService.create(
        s3.id,
        {
          variantId: variant.id,
          priceMinor: '2000', // $20.00
          currency: 'USD',
          condition: 'used_like_new',
          status: 'active',
        },
        staffActor,
        {},
      );

      // Page 1 with limit = 2
      const page1 = await offerService.list({
        status: 'active',
        variantId: variant.id,
        limit: 2,
      });

      expect(page1.total).toBe(3);
      expect(page1.items).toHaveLength(2);
      expect(page1.items[0]?.id).toBe(o2.id); // $15.00 first
      expect(page1.items[1]?.id).toBe(o3.id); // $20.00 second
      expect(page1.nextCursor).toBe('2');

      // Page 2 with cursor = '2'
      const page2 = await offerService.list({
        status: 'active',
        variantId: variant.id,
        cursor: page1.nextCursor,
        limit: 2,
      });

      expect(page2.total).toBe(3);
      expect(page2.items).toHaveLength(1);
      expect(page2.items[0]?.id).toBe(o1.id); // $25.00 third
      expect(page2.nextCursor).toBeUndefined();

      // Blended ranked search by seller 2 shop ("Beta Store") ranks Beta Store first
      const searchResult = await offerService.list({
        status: 'active',
        variantId: variant.id,
        q: 'Beta Store',
        limit: 10,
      });

      expect(searchResult.items[0]?.id).toBe(o2.id); // Beta Store ranks first with highest score (matches "beta" + "store")
      // Non-suppression: partial matches on "Store" (Alpha Store and Gamma Store) are still present, ranked lower
      const returnedWithBetaStore = searchResult.items.map((it) => it.id);
      expect(returnedWithBetaStore).toContain(o1.id);
      expect(returnedWithBetaStore).toContain(o3.id);
      expect(searchResult.total).toBe(3);

      // Multi-seller cross query "alpha gamma" matches and returns offers from both sellers without suppressing either
      const multiSellerResult = await offerService.list({
        status: 'active',
        variantId: variant.id,
        q: 'alpha gamma',
        limit: 10,
      });
      const returnedOfferIds = multiSellerResult.items.map((it) => it.id);
      expect(returnedOfferIds).toContain(o1.id);
      expect(returnedOfferIds).toContain(o3.id);

      // Search by product title returns all matching offers
      const productTitleSearchResult = await offerService.list({
        status: 'active',
        q: 'Paging Test Product',
        limit: 10,
      });
      const idsByProductSearch = productTitleSearchResult.items.map((it) => it.id);
      expect(idsByProductSearch).toContain(o1.id);
      expect(idsByProductSearch).toContain(o2.id);
      expect(idsByProductSearch).toContain(o3.id);

      // Search by variant SKU returns the matching offers
      const skuSearchResult = await offerService.list({
        status: 'active',
        q: s('SKU-PAGING'),
        limit: 10,
      });
      const idsBySkuSearch = skuSearchResult.items.map((it) => it.id);
      expect(idsBySkuSearch).toContain(o1.id);
      expect(idsBySkuSearch).toContain(o2.id);
      expect(idsBySkuSearch).toContain(o3.id);

      // Search by variant GTIN returns the matching offers
      const gtinSearchResult = await offerService.list({
        status: 'active',
        q: '9780201379624',
        limit: 10,
      });
      const idsByGtinSearch = gtinSearchResult.items.map((it) => it.id);
      expect(idsByGtinSearch).toContain(o1.id);
      expect(idsByGtinSearch).toContain(o2.id);
      expect(idsByGtinSearch).toContain(o3.id);

      // Offer counts helper
      const counts = await offerService.getVariantOfferCounts(product.id);
      expect(counts[variant.id]).toBe(3);
    });

    it('scopes Buy-Box winner competition to product reference currency, preventing raw cross-currency comparison', async () => {
      const cat = await prisma.category.findFirstOrThrow({ where: { slug: s('inv-cat') } });
      const product = await prisma.product.create({
        data: {
          slug: s('currency-bb-product'),
          categoryId: cat.id,
          titleI18n: { en: 'Currency Buybox Product' },
          currency: 'USD', // Reference currency is USD
          status: 'active',
        },
      });
      const variant = await prisma.variant.create({
        data: {
          productId: product.id,
          skuCode: s('SKU-CURR-BB'),
          comboSignature: '',
          status: 'active',
        },
      });

      const whSeller2 = await warehouseService.create(
        testSeller2Id,
        {
          name: 'Seller 2 Warehouse',
          isDefault: true,
          address: {
            line1: '456 West Ave',
            city: 'Portland',
            postalCode: '97201',
            country: 'US',
          },
        },
        staffActor,
        {},
      );

      // Offer 1: USD $10.00 (1000 minor units) with stock
      const usdOffer = await offerService.create(
        testSeller1Id,
        {
          variantId: variant.id,
          priceMinor: '1000',
          currency: 'USD',
          warehouseId: warehouse1Id,
          initialStock: 10,
        },
        staffActor,
        {},
      );

      // Offer 2: JPY 500 (500 minor units, which numerically is < 1000) with stock.
      // New offers are USD only, so it is created in USD and turned into an older JPY row in the DB.
      const jpyOffer = await offerService.create(
        testSeller2Id,
        {
          variantId: variant.id,
          priceMinor: '500',
          currency: 'USD',
          warehouseId: whSeller2.id,
          initialStock: 10,
        },
        staffActor,
        {},
      );
      await prisma.offer.update({ where: { id: jpyOffer.id }, data: { currency: 'JPY' } });

      const buybox = await buyboxService.recalculate(variant.id);

      // The USD offer must win because product currency is USD; raw 500 JPY < 1000 USD comparison is blocked
      expect(buybox.winningOfferId).toBe(usdOffer.id);
      expect(buybox.winningCurrency).toBe('USD');
      expect(buybox.winningPriceMinor).toBe('1000');
      // Price range is scoped strictly to USD
      expect(buybox.minPriceMinor).toBe('1000');
      expect(buybox.maxPriceMinor).toBe('1000');
    });
  });
});

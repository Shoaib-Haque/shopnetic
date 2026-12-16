import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CatalogHealthService } from './catalog-health.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('CatalogHealthService (integration)', () => {
  let prisma: PrismaClient;
  let service: CatalogHealthService;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-health-${stamp}-${x}`;

  let approvedSellerAccount: { id: string };
  let approvedSellerId: string;
  let _approvedSellerActor: Actor;

  let secondSellerAccount: { id: string };
  let secondSellerId: string;

  let warehouseId: string;
  let categoryId: string;
  let productId: string;
  let variantId: string;
  let offerId: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    service = new CatalogHealthService(pr);

    // Setup Approved Seller 1
    approvedSellerAccount = await prisma.account.create({
      data: {
        email: `${s('seller1')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });

    const approvedSeller = await prisma.seller.create({
      data: {
        accountId: approvedSellerAccount.id,
        legalName: 'Health Test Merchant Inc',
        type: 'business',
        country: 'US',
        status: 'approved',
        kycStatus: 'verified',
        shop: {
          create: {
            slug: s('health-shop'),
            displayName: 'Health Test Shop',
          },
        },
      },
    });
    approvedSellerId = approvedSeller.id;

    _approvedSellerActor = {
      accountId: approvedSellerAccount.id,
      plane: 'marketplace',
      grants: [
        {
          role: 'SELLER',
          scopeType: 'seller',
          scopeId: approvedSellerId,
          permissions: [Permission.SELLER_ANALYTICS_READ, Permission.OFFER_MANAGE],
        },
      ],
    };

    // Setup Seller 2 (Competitor)
    secondSellerAccount = await prisma.account.create({
      data: {
        email: `${s('seller2')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });

    const secondSeller = await prisma.seller.create({
      data: {
        accountId: secondSellerAccount.id,
        legalName: 'Competitor Merchant Inc',
        type: 'business',
        country: 'US',
        status: 'approved',
        kycStatus: 'unsubmitted',
        shop: {
          create: {
            slug: s('comp-shop'),
            displayName: 'Competitor Shop',
          },
        },
      },
    });
    secondSellerId = secondSeller.id;

    // Setup Warehouse for Seller 1
    const wh = await prisma.warehouse.create({
      data: {
        sellerId: approvedSellerId,
        name: `Health WH ${stamp}`,
        isDefault: true,
        address: { country: 'US', city: 'Denver', postalCode: '80202', line1: '500 16th St' },
      },
    });
    warehouseId = wh.id;

    // Setup Category
    const category = await prisma.category.create({
      data: {
        slug: s('cat'),
        nameI18n: { en: `Health Category ${stamp}` },
        brandRequirement: 'none',
      },
    });
    await prisma.$executeRawUnsafe(
      `UPDATE catalog.category SET path = $1::ltree WHERE id = $2::uuid`,
      category.id.replace(/-/g, ''),
      category.id,
    );
    categoryId = category.id;

    // Setup Product (with description and media)
    const product = await prisma.product.create({
      data: {
        categoryId,
        status: 'active',
        titleI18n: { en: 'Health Analytics Product' },
        descriptionI18n: { en: 'Detailed product description for completeness check.' },
        slug: s('prod'),
      },
    });
    productId = product.id;

    // Add Media to product
    await prisma.mediaAsset.create({
      data: {
        ownerType: 'product',
        ownerId: productId,
        kind: 'image',
        fileKey: `media/products/${productId}/lead-${stamp}.jpg`,
      },
    });

    // Setup Variant
    const variant = await prisma.variant.create({
      data: {
        productId,
        skuCode: `SKU-HEALTH-${stamp}`,
        comboSignature: '',
        status: 'active',
      },
    });
    variantId = variant.id;

    // Setup Offer for Seller 1 (active, in stock = 10, price = 2500)
    const offer1 = await prisma.offer.create({
      data: {
        sellerId: approvedSellerId,
        variantId,
        priceMinor: 2500,
        currency: 'USD',
        status: 'active',
        condition: 'new',
        handlingDays: 1,
      },
    });
    offerId = offer1.id;

    // Setup Stock for Offer 1
    await prisma.stock.create({
      data: {
        offerId,
        warehouseId,
        onHand: 10,
        reserved: 2,
        safetyStock: 1,
      },
    });

    // Setup Buybox winning Seller 1
    await prisma.buybox.create({
      data: {
        variantId,
        winningOfferId: offerId,
        winningSellerId: approvedSellerId,
        winningSellerName: 'Health Test Shop',
        winningPriceMinor: 2500,
        winningCurrency: 'USD',
        sellerCount: 1,
        minPriceMinor: 2500,
        maxPriceMinor: 2500,
      },
    });
  });

  afterAll(async () => {
    if (!approvedSellerId) return;
    await prisma.buybox.deleteMany({ where: { variantId } });
    await prisma.stock.deleteMany({
      where: { warehouse: { sellerId: { in: [approvedSellerId, secondSellerId] } } },
    });
    await prisma.offer.deleteMany({
      where: { sellerId: { in: [approvedSellerId, secondSellerId] } },
    });
    await prisma.mediaAsset.deleteMany({ where: { ownerType: 'product', ownerId: productId } });
    await prisma.variant.deleteMany({ where: { productId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.warehouse.deleteMany({
      where: { sellerId: { in: [approvedSellerId, secondSellerId] } },
    });
    await prisma.shop.deleteMany({
      where: { sellerId: { in: [approvedSellerId, secondSellerId] } },
    });
    await prisma.seller.deleteMany({ where: { id: { in: [approvedSellerId, secondSellerId] } } });
    await prisma.account.deleteMany({
      where: { id: { in: [approvedSellerAccount.id, secondSellerAccount.id] } },
    });
  });

  describe('getSellerHealth', () => {
    it('aggregates offer counts, stock levels, buybox win rate, and completeness', async () => {
      const health = await service.getSellerHealth(approvedSellerId);

      // Offer counts
      expect(health.offerCounts.total).toBe(1);
      expect(health.offerCounts.active).toBe(1);
      expect(health.offerCounts.paused).toBe(0);
      expect(health.offerCounts.outOfStock).toBe(0);

      // Stock levels: onHand: 10, reserved: 2, safetyStock: 1 => available = 7
      expect(health.stock.totalOnHand).toBe(10);
      expect(health.stock.totalReserved).toBe(2);
      expect(health.stock.totalAvailable).toBe(7);
      expect(health.stock.outOfStockCount).toBe(0);

      // Buybox: 1 eligible, 1 winning => 100% win rate
      expect(health.buybox.totalEligible).toBe(1);
      expect(health.buybox.winningCount).toBe(1);
      expect(health.buybox.winRatePct).toBe(100);

      // Listing Completeness: product has both media and description => 100%
      expect(health.listingCompleteness.totalOffers).toBe(1);
      expect(health.listingCompleteness.missingMediaCount).toBe(0);
      expect(health.listingCompleteness.missingDescriptionCount).toBe(0);
      // The variant has no weight; it is told apart but does not lower the score (plan/50 SH-T12).
      expect(health.listingCompleteness.missingWeightCount).toBe(1);
      expect(health.listingCompleteness.completenessScorePct).toBe(100);

      // Account signals
      expect(health.accountSignals.status).toBe('approved');
      expect(health.accountSignals.kycStatus).toBe('verified');
      expect(health.accountSignals.accountAgeDays).toBeGreaterThanOrEqual(0);
    });

    it('accurately tallies under_review and suppressed offers in offer counts mix', async () => {
      const v2 = await prisma.variant.create({
        data: {
          productId,
          skuCode: `SKU-HEALTH-UR-${Date.now()}`,
          comboSignature: 'ur',
          status: 'active',
        },
      });
      const v3 = await prisma.variant.create({
        data: {
          productId,
          skuCode: `SKU-HEALTH-SUP-${Date.now()}`,
          comboSignature: 'sup',
          status: 'active',
        },
      });
      const ur = await prisma.offer.create({
        data: {
          sellerId: approvedSellerId,
          variantId: v2.id,
          priceMinor: 2600,
          currency: 'USD',
          status: 'under_review',
          condition: 'new',
          handlingDays: 2,
        },
      });
      const sup = await prisma.offer.create({
        data: {
          sellerId: approvedSellerId,
          variantId: v3.id,
          priceMinor: 2700,
          currency: 'USD',
          status: 'suppressed',
          condition: 'new',
          handlingDays: 2,
        },
      });

      const health = await service.getSellerHealth(approvedSellerId);
      expect(health.offerCounts.underReview).toBe(1);
      expect(health.offerCounts.suppressed).toBe(1);
      expect(health.offerCounts.total).toBe(3);

      await prisma.offer.deleteMany({
        where: { id: { in: [ur.id, sup.id] } },
      });
      await prisma.variant.deleteMany({
        where: { id: { in: [v2.id, v3.id] } },
      });
    });

    it('returns 0% buybox win rate and out of stock counts when seller has no inventory', async () => {
      const health2 = await service.getSellerHealth(secondSellerId);

      expect(health2.offerCounts.total).toBe(0);
      expect(health2.buybox.totalEligible).toBe(0);
      expect(health2.buybox.winRatePct).toBe(0);
      expect(health2.accountSignals.kycStatus).toBe('unsubmitted');
    });
  });

  describe('getPlatformHealth & getAdminHealth', () => {
    it('returns platform-wide metrics and supports paginated seller health list', async () => {
      const adminRes = await service.getAdminHealth({ limit: 10 });

      expect(adminRes.platform).toBeDefined();
      expect(adminRes.platform.offerCounts.total).toBeGreaterThanOrEqual(1);
      expect(adminRes.platform.stock.totalOnHand).toBeGreaterThanOrEqual(10);
      expect(adminRes.sellers).toBeDefined();
      expect(adminRes.sellers?.length).toBeGreaterThanOrEqual(2);

      const target = adminRes.sellers?.find((s) => s.sellerId === approvedSellerId);
      expect(target).toBeDefined();
      expect(target?.legalName).toBe('Health Test Merchant Inc');
      expect(target?.health.buybox.winRatePct).toBe(100);
    });

    it('filters admin health query by single sellerId', async () => {
      const singleRes = await service.getAdminHealth({ sellerId: approvedSellerId, limit: 10 });

      expect(singleRes.sellers?.length).toBe(1);
      expect(singleRes.sellers?.[0]?.sellerId).toBe(approvedSellerId);
    });
  });
});

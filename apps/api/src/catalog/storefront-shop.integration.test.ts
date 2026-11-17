import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { NotFoundException } from '@nestjs/common';
import { StorefrontService } from './storefront.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SearchService } from '../search/search.service.js';
import { loadApiEnv } from '../config/env.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('StorefrontService.getSellerBySlug SQL Grouping (integration)', () => {
  let prisma: PrismaClient;
  let service: StorefrontService;
  const stamp = Date.now();
  const s = (x: string): string => `itest-shop-${stamp}-${x}`;

  let sellerId: string;
  let shopSlug: string;
  let emptySellerId: string;
  let emptyShopSlug: string;
  let warehouseId: string;
  let categoryId: string;

  let productAId: string;
  let productBId: string;
  let productCId: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const env = loadApiEnv();
    const mockSearchService = {} as SearchService;
    service = new StorefrontService(prisma as PrismaService, env, mockSearchService);

    // 1. Approved seller with shop
    shopSlug = s('artisan-shop');
    const acc = await prisma.account.create({
      data: {
        email: `${s('seller')}@shopnetic.test`,
        status: 'active',
        plane: 'marketplace',
      },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: acc.id,
        legalName: 'Artisan Atelier LLC',
        type: 'business',
        country: 'US',
        status: 'approved',
        kycStatus: 'verified',
        shop: {
          create: {
            slug: shopSlug,
            displayName: 'Artisan Atelier',
            description: 'Handcrafted items',
          },
        },
      },
    });
    sellerId = seller.id;

    // 2. Warehouse for stocks
    const wh = await prisma.warehouse.create({
      data: {
        sellerId,
        name: 'Shop Integration Warehouse',
        address: {},
      },
    });
    warehouseId = wh.id;

    // 3. Category for products
    const cat = await prisma.category.create({
      data: {
        slug: s('cat'),
        nameI18n: { en: 'Test Category' },
      },
    });
    categoryId = cat.id;

    // 4. Empty approved seller
    emptyShopSlug = s('empty-shop');
    const emptyAcc = await prisma.account.create({
      data: {
        email: `${s('empty')}@shopnetic.test`,
        status: 'active',
        plane: 'marketplace',
      },
    });
    const emptySeller = await prisma.seller.create({
      data: {
        accountId: emptyAcc.id,
        legalName: 'Empty Atelier',
        type: 'individual',
        country: 'US',
        status: 'approved',
        kycStatus: 'verified',
        shop: {
          create: {
            slug: emptyShopSlug,
            displayName: 'Empty Atelier',
          },
        },
      },
    });
    emptySellerId = emptySeller.id;

    // 5. Products A, B, C
    // Product A: created 10 mins ago, slug: s('prod-a')
    const prodA = await prisma.product.create({
      data: {
        categoryId,
        slug: s('prod-a'),
        titleI18n: { en: 'Product A' },
        status: 'active',
        createdAt: new Date(Date.now() - 600000),
      },
    });
    productAId = prodA.id;

    // Product B: created 5 mins ago, slug: s('prod-b')
    const prodB = await prisma.product.create({
      data: {
        categoryId,
        slug: s('prod-b'),
        titleI18n: { en: 'Product B' },
        status: 'active',
        createdAt: new Date(Date.now() - 300000),
      },
    });
    productBId = prodB.id;

    // Product C: created 1 min ago, slug: s('prod-c')
    const prodC = await prisma.product.create({
      data: {
        categoryId,
        slug: s('prod-c'),
        titleI18n: { en: 'Product C' },
        status: 'active',
        createdAt: new Date(Date.now() - 60000),
      },
    });
    productCId = prodC.id;

    // Variants
    const varA1 = await prisma.variant.create({
      data: { productId: productAId, comboSignature: 'a1', status: 'active' },
    });
    const varA2 = await prisma.variant.create({
      data: { productId: productAId, comboSignature: 'a2', status: 'active' },
    });
    const varB1 = await prisma.variant.create({
      data: { productId: productBId, comboSignature: 'b1', status: 'active' },
    });
    const varC1 = await prisma.variant.create({
      data: { productId: productCId, comboSignature: 'c1', status: 'active' },
    });

    // Offers & Stocks:
    // Product A has two offers:
    // - Offer A1: Price $10.00 (1000 minor), OUT OF STOCK (0 on hand)
    // - Offer A2: Price $18.00 (1800 minor), IN STOCK (5 on hand)
    // Rule test: in-stock offer A2 ($18.00) MUST beat cheaper out-of-stock offer A1 ($10.00)
    const offA1 = await prisma.offer.create({
      data: {
        sellerId,
        variantId: varA1.id,
        priceMinor: 1000n,
        currency: 'USD',
        status: 'active',
      },
    });
    await prisma.stock.create({
      data: {
        offerId: offA1.id,
        warehouseId,
        onHand: 0,
        reserved: 0,
        backorder: false,
      },
    });

    const offA2 = await prisma.offer.create({
      data: {
        sellerId,
        variantId: varA2.id,
        priceMinor: 1800n,
        currency: 'USD',
        status: 'active',
      },
    });
    await prisma.stock.create({
      data: {
        offerId: offA2.id,
        warehouseId,
        onHand: 5,
        reserved: 0,
        backorder: false,
      },
    });

    // Product B: One offer, price $25.00, on sale for $15.00 (1500 minor), IN STOCK
    // Effective price = 1500, listPriceMinor = 2500
    const offB1 = await prisma.offer.create({
      data: {
        sellerId,
        variantId: varB1.id,
        priceMinor: 2500n,
        salePriceMinor: 1500n,
        currency: 'USD',
        status: 'active',
      },
    });
    await prisma.stock.create({
      data: {
        offerId: offB1.id,
        warehouseId,
        onHand: 10,
        reserved: 1,
        backorder: false,
      },
    });

    // Product C: One offer, price $50.00 (5000 minor), OUT OF STOCK
    const offC1 = await prisma.offer.create({
      data: {
        sellerId,
        variantId: varC1.id,
        priceMinor: 5000n,
        currency: 'USD',
        status: 'active',
      },
    });
    await prisma.stock.create({
      data: {
        offerId: offC1.id,
        warehouseId,
        onHand: 0,
        reserved: 0,
        backorder: false,
      },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    const sellerIds = [sellerId, emptySellerId].filter(Boolean);
    const productIds = [productAId, productBId, productCId].filter(Boolean);
    const shopSlugs = [shopSlug, emptyShopSlug].filter(Boolean);

    if (warehouseId) await prisma.stock.deleteMany({ where: { warehouseId } });
    if (sellerIds.length > 0)
      await prisma.offer.deleteMany({ where: { sellerId: { in: sellerIds } } });
    if (productIds.length > 0) {
      await prisma.variant.deleteMany({ where: { productId: { in: productIds } } });
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    }
    if (categoryId) await prisma.category.deleteMany({ where: { id: categoryId } });
    if (warehouseId) await prisma.warehouse.deleteMany({ where: { id: warehouseId } });
    if (shopSlugs.length > 0) await prisma.shop.deleteMany({ where: { slug: { in: shopSlugs } } });
    if (sellerIds.length > 0) await prisma.seller.deleteMany({ where: { id: { in: sellerIds } } });
    await prisma.$disconnect();
  });

  it('selects best in-stock offer over cheaper out-of-stock offer per product', async () => {
    const profile = await service.getSellerBySlug(shopSlug, { page: 1, sort: 'newest' });

    expect(profile.productCount).toBe(3);
    const prodAEntry = profile.products.find((p) => p.productId === productAId);
    expect(prodAEntry).toBeDefined();
    // Offer A2 ($18.00 in stock) won over Offer A1 ($10.00 out of stock)
    expect(prodAEntry?.priceMinor).toBe(1800);
    expect(prodAEntry?.inStock).toBe(true);

    const prodBEntry = profile.products.find((p) => p.productId === productBId);
    expect(prodBEntry).toBeDefined();
    expect(prodBEntry?.priceMinor).toBe(1500);
    expect(prodBEntry?.listPriceMinor).toBe(2500);
    expect(prodBEntry?.inStock).toBe(true);

    const prodCEntry = profile.products.find((p) => p.productId === productCId);
    expect(prodCEntry).toBeDefined();
    expect(prodCEntry?.priceMinor).toBe(5000);
    expect(prodCEntry?.inStock).toBe(false);
  });

  it('sorts by newest product first (createdAt DESC, slug ASC)', async () => {
    const profile = await service.getSellerBySlug(shopSlug, { page: 1, sort: 'newest' });
    const slugs = profile.products.map((p) => p.slug);
    // Product C is newest (1 min ago), then B (5 mins ago), then A (10 mins ago)
    expect(slugs).toEqual([s('prod-c'), s('prod-b'), s('prod-a')]);
  });

  it('sorts by price_asc (cheapest first: B at $15, then A at $18, then C at $50)', async () => {
    const profile = await service.getSellerBySlug(shopSlug, { page: 1, sort: 'price_asc' });
    const prices = profile.products.map((p) => p.priceMinor);
    expect(prices).toEqual([1500, 1800, 5000]);
    expect(profile.products.map((p) => p.slug)).toEqual([s('prod-b'), s('prod-a'), s('prod-c')]);
  });

  it('sorts by price_desc (highest first: C at $50, then A at $18, then B at $15)', async () => {
    const profile = await service.getSellerBySlug(shopSlug, { page: 1, sort: 'price_desc' });
    const prices = profile.products.map((p) => p.priceMinor);
    expect(prices).toEqual([5000, 1800, 1500]);
    expect(profile.products.map((p) => p.slug)).toEqual([s('prod-c'), s('prod-a'), s('prod-b')]);
  });

  it('handles empty shop gracefully (0 products, totalPages 0)', async () => {
    const profile = await service.getSellerBySlug(emptyShopSlug, { page: 1, sort: 'newest' });
    expect(profile.productCount).toBe(0);
    expect(profile.totalPages).toBe(0);
    expect(profile.products).toEqual([]);
    expect(profile.slug).toBe(emptyShopSlug);
  });

  it('throws 404 for non-existent or unapproved shop', async () => {
    await expect(
      service.getSellerBySlug(s('non-existent-shop'), { page: 1, sort: 'newest' }),
    ).rejects.toThrow(NotFoundException);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import { AuditService } from '../audit/audit.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SellerService } from './seller.service.js';
import { SellerCatalogController } from './seller-catalog.controller.js';
import { OfferService } from '../inventory/offer.service.js';
import { WarehouseService } from '../inventory/warehouse.service.js';
import { StockService } from '../inventory/stock.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { ProductService } from '../catalog/product.service.js';
import { VariantService } from '../catalog/variant.service.js';
import { CategoryService } from '../catalog/category.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('SellerCatalogController & Inventory Safety Guards (integration)', () => {
  let prisma: PrismaClient;
  let controller: SellerCatalogController;
  let warehouseService: WarehouseService;
  let stockService: StockService;
  let buyboxService: BuyboxService;
  let offerService: OfferService;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-sc-${stamp}-${x}`;

  let approvedSellerAccount: { id: string };
  let draftSellerAccount: { id: string };
  let approvedSellerId: string;
  let draftSellerId: string;
  let approvedSellerActor: Actor;
  let draftSellerActor: Actor;

  let categoryId: string;
  let productId: string;
  let variantId: string;
  let competitorSellerId: string;
  let competitorAccountId: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    const audit = new AuditService(pr);
    const sellerService = new SellerService(pr, audit);
    buyboxService = new BuyboxService(pr);
    offerService = new OfferService(pr, audit, buyboxService);
    warehouseService = new WarehouseService(pr, audit);
    stockService = new StockService(pr, audit, buyboxService);
    const categoryService = new CategoryService(pr, audit);
    const productService = new ProductService(pr, audit, buyboxService, undefined, categoryService);
    const variantService = new VariantService(pr, audit, buyboxService);

    controller = new SellerCatalogController(
      sellerService,
      offerService,
      warehouseService,
      stockService,
      buyboxService,
      productService,
      variantService,
      pr,
    );

    // Setup Approved Seller
    approvedSellerAccount = await prisma.account.create({
      data: {
        email: `${s('approved')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const approvedSeller = await prisma.seller.create({
      data: {
        accountId: approvedSellerAccount.id,
        legalName: 'Approved Seller Corp',
        type: 'business',
        country: 'US',
        status: 'approved',
        shop: {
          create: {
            slug: s('approved-shop'),
            displayName: 'Approved Shop',
          },
        },
      },
    });
    approvedSellerId = approvedSeller.id;
    approvedSellerActor = {
      accountId: approvedSellerAccount.id,
      plane: 'marketplace',
      grants: [
        {
          role: 'SELLER',
          scopeType: 'seller',
          scopeId: approvedSellerId,
          permissions: [
            Permission.OFFER_MANAGE,
            Permission.INVENTORY_MANAGE,
            Permission.SHOP_MANAGE,
            Permission.PRODUCT_PROPOSE,
          ],
        },
      ],
    };

    // Setup Draft Seller (non-approved)
    draftSellerAccount = await prisma.account.create({
      data: {
        email: `${s('draft')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const draftSeller = await prisma.seller.create({
      data: {
        accountId: draftSellerAccount.id,
        legalName: 'Draft Seller LLC',
        type: 'business',
        country: 'US',
        status: 'draft',
      },
    });
    draftSellerId = draftSeller.id;
    draftSellerActor = {
      accountId: draftSellerAccount.id,
      plane: 'marketplace',
      grants: [
        {
          role: 'SELLER',
          scopeType: 'seller',
          scopeId: draftSellerId,
          permissions: [
            Permission.OFFER_MANAGE,
            Permission.INVENTORY_MANAGE,
            Permission.SHOP_MANAGE,
            Permission.PRODUCT_PROPOSE,
          ],
        },
      ],
    };

    // Setup Competitor Seller for Buybox testing
    const compAccount = await prisma.account.create({
      data: {
        email: `${s('comp')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    competitorAccountId = compAccount.id;
    const compSeller = await prisma.seller.create({
      data: {
        accountId: compAccount.id,
        legalName: 'Competitor Corp',
        type: 'business',
        country: 'US',
        status: 'approved',
        shop: {
          create: {
            slug: s('comp-shop'),
            displayName: 'Competitor Shop',
          },
        },
      },
    });
    competitorSellerId = compSeller.id;

    // Setup Category & Product & Variant in catalog
    const category = await prisma.category.create({
      data: {
        nameI18n: { en: s('Electronics') },
        slug: s('cat'),
        brandRequirement: 'none',
      },
    });
    categoryId = category.id;
    await prisma.$executeRawUnsafe(
      `UPDATE catalog.category SET path = $1::ltree WHERE id = $2::uuid`,
      category.id.replace(/-/g, ''),
      category.id,
    );

    const product = await prisma.product.create({
      data: {
        categoryId,
        titleI18n: { en: s('Smartphone Pro') },
        slug: s('smartphone-pro'),
        status: 'active',
        basePriceMinor: 99900n,
        currency: 'USD',
      },
    });
    productId = product.id;

    const variant = await prisma.variant.create({
      data: {
        productId,
        skuCode: s('SKU-1'),
        status: 'active',
        comboSignature: '',
      },
    });
    variantId = variant.id;
  });

  afterAll(async () => {
    // Cleanup
    const allSellerIds = [approvedSellerId, draftSellerId, competitorSellerId].filter(Boolean);
    const allAccountIds = [
      approvedSellerAccount?.id,
      draftSellerAccount?.id,
      competitorAccountId,
    ].filter(Boolean);

    await prisma.stock.deleteMany({
      where: {
        warehouse: {
          sellerId: { in: allSellerIds },
        },
      },
    });
    await prisma.offer.deleteMany({
      where: { sellerId: { in: allSellerIds } },
    });
    await prisma.warehouse.deleteMany({
      where: { sellerId: { in: allSellerIds } },
    });
    if (variantId) {
      await prisma.buybox.deleteMany({ where: { variantId } });
      await prisma.variant.deleteMany({ where: { productId } });
    }
    const proposedProducts = await prisma.product.findMany({
      where: { proposedBySellerId: { in: allSellerIds } },
      select: { id: true },
    });
    const proposedProductIds = proposedProducts.map((p) => p.id);
    if (proposedProductIds.length > 0) {
      await prisma.variant.deleteMany({ where: { productId: { in: proposedProductIds } } });
      await prisma.product.deleteMany({ where: { id: { in: proposedProductIds } } });
    }
    if (productId) {
      await prisma.productShadowDraft.deleteMany({ where: { productId } });
      await prisma.product.deleteMany({ where: { id: productId } });
    }
    if (categoryId) {
      await prisma.category.deleteMany({ where: { id: categoryId } });
    }
    await prisma.shop.deleteMany({
      where: { sellerId: { in: allSellerIds } },
    });
    await prisma.seller.deleteMany({
      where: { id: { in: allSellerIds } },
    });
    if (allAccountIds.length > 0) {
      await prisma.grant.deleteMany({ where: { accountId: { in: allAccountIds } } });
      await prisma.auditEvent.deleteMany({ where: { actorAccountId: { in: allAccountIds } } });
      await prisma.account.deleteMany({ where: { id: { in: allAccountIds } } });
    }
  });

  const mockReq = {
    headers: {
      'x-request-id': 'req-1',
      'user-agent': 'vitest',
      'x-correlation-id': 'corr-1',
    },
  } as object as Request;

  it('enforces non-approved seller lockout with 403 SELLER_NOT_APPROVED', async () => {
    await expect(controller.searchCatalog(mockReq, draftSellerActor, stamp)).rejects.toMatchObject({
      code: 'SELLER_NOT_APPROVED',
      status: 403,
    });
    await expect(controller.listOffers(mockReq, draftSellerActor)).rejects.toMatchObject({
      code: 'SELLER_NOT_APPROVED',
      status: 403,
    });
    await expect(controller.listWarehouses(mockReq, draftSellerActor)).rejects.toMatchObject({
      code: 'SELLER_NOT_APPROVED',
      status: 403,
    });
  });

  it('searches catalog and returns active products and their variants', async () => {
    const res = await controller.searchCatalog(mockReq, approvedSellerActor, stamp);
    expect(res.data.length).toBeGreaterThan(0);
    const found = res.data.find((p) => p.id === productId);
    expect(found).toBeDefined();
    expect(found?.title.en).toBe(s('Smartphone Pro'));
    expect(found?.variants.some((v) => v.id === variantId)).toBe(true);
  });

  it('manages warehouses and enforces warehouse delete stock guard (decision 4a)', async () => {
    // 1. Create warehouse
    const createdWh = await controller.createWarehouse(mockReq, approvedSellerActor, {
      name: 'Central Warehouse',
      isDefault: true,
      address: {
        line1: '123 Main St',
        city: 'Metropolis',
        postalCode: '10001',
        country: 'US',
      },
    });
    expect(createdWh.data.name).toBe('Central Warehouse');
    expect(createdWh.data.sellerId).toBe(approvedSellerId);

    // Verify client cannot spoof sellerId because sellerCreateWarehouseRequestSchema binds to authenticated seller
    const spoofAttemptWh = await controller.createWarehouse(mockReq, approvedSellerActor, {
      // @ts-expect-error sellerCreateWarehouseRequestSchema omits sellerId
      sellerId: draftSellerId,
      name: 'Secure Warehouse',
      address: {
        line1: '456 Fake St',
        city: 'Metropolis',
        postalCode: '10001',
        country: 'US',
      },
    });
    expect(spoofAttemptWh.data.sellerId).toBe(approvedSellerId);

    // 2. Create offer with initial stock in this warehouse
    const offerRes = await controller.createOffer(mockReq, approvedSellerActor, {
      variantId,
      priceMinor: '89900',
      currency: 'USD',
      handlingDays: 1,
      initialStock: 10,
      warehouseId: createdWh.data.id,
    });
    expect(offerRes.data.status).toBe('active');
    expect(offerRes.data.totalOnHand).toBe(10);

    // 3. Attempting to delete warehouse with active stock must fail with 409 WAREHOUSE_HAS_STOCK
    await expect(
      controller.removeWarehouse(mockReq, approvedSellerActor, createdWh.data.id),
    ).rejects.toMatchObject({
      code: 'WAREHOUSE_HAS_STOCK',
      status: 409,
    });

    // 4. Adjust stock to 0
    await controller.patchOfferStockParam(
      mockReq,
      approvedSellerActor,
      offerRes.data.id,
      createdWh.data.id,
      { onHand: 0 },
    );

    // 5. Now warehouse delete succeeds
    await controller.removeWarehouse(mockReq, approvedSellerActor, createdWh.data.id);
    const whInDb = await prisma.warehouse.findUnique({ where: { id: createdWh.data.id } });
    expect(whInDb?.deletedAt).not.toBeNull();
  });

  it('enforces duplicate offer guard and auto-syncs offer status on stock update (decision 4b)', async () => {
    // Create new warehouse
    const whRes = await controller.createWarehouse(mockReq, approvedSellerActor, {
      name: 'North Warehouse',
      address: {
        line1: '789 North Ave',
        city: 'Gotham',
        postalCode: '10002',
        country: 'US',
      },
    });
    const warehouseId = whRes.data.id;

    // Delete any previous offer for clean slate
    const prev = await prisma.offer.findFirst({
      where: { sellerId: approvedSellerId, variantId, deletedAt: null },
    });
    if (prev) {
      await controller.removeOffer(mockReq, approvedSellerActor, prev.id);
    }

    // 0. Verify zero-stock offer starts as out_of_stock even if status: 'active' is passed (finding A & 1.3)
    const zeroStockOffer = await controller.createOffer(mockReq, approvedSellerActor, {
      variantId,
      priceMinor: '75000',
      currency: 'USD',
      initialStock: 0,
      // @ts-expect-error sellerCreateOfferRequestSchema omits status
      status: 'active',
    });
    expect(zeroStockOffer.data.status).toBe('out_of_stock');
    await controller.removeOffer(mockReq, approvedSellerActor, zeroStockOffer.data.id);

    // 1. Create offer with 5 onHand
    const offer = await controller.createOffer(mockReq, approvedSellerActor, {
      variantId,
      priceMinor: '75000',
      currency: 'USD',
      handlingDays: 2,
      initialStock: 5,
      warehouseId,
    });
    expect(offer.data.status).toBe('active');

    // 2. Duplicate offer attempt is rejected with 409 OFFER_ALREADY_EXISTS
    await expect(
      controller.createOffer(mockReq, approvedSellerActor, {
        variantId,
        priceMinor: '74000',
        currency: 'USD',
      }),
    ).rejects.toMatchObject({
      code: 'OFFER_ALREADY_EXISTS',
      status: 409,
    });

    // 3. Drop stock to 0 -> auto-flips to out_of_stock (and returns authoritative offerStatus)
    const zeroStockRes = await controller.patchOfferStockParam(
      mockReq,
      approvedSellerActor,
      offer.data.id,
      warehouseId,
      {
        onHand: 0,
      },
    );
    expect(zeroStockRes.data.offerStatus).toBe('out_of_stock');
    const refreshedAfterZero = await controller.getOffer(
      mockReq,
      approvedSellerActor,
      offer.data.id,
    );
    expect(refreshedAfterZero.data.status).toBe('out_of_stock');

    // 4. Restock -> auto-flips back to active
    const restockRes = await controller.patchOfferStockParam(
      mockReq,
      approvedSellerActor,
      offer.data.id,
      warehouseId,
      {
        onHand: 15,
      },
    );
    expect(restockRes.data.offerStatus).toBe('active');
    const refreshedAfterRestock = await controller.getOffer(
      mockReq,
      approvedSellerActor,
      offer.data.id,
    );
    expect(refreshedAfterRestock.data.status).toBe('active');

    // 5. Pause offer manually, then restock -> paused status must NOT be resurrected
    await controller.updateOffer(mockReq, approvedSellerActor, offer.data.id, {
      status: 'paused',
    });
    const pausedOffer = await controller.getOffer(mockReq, approvedSellerActor, offer.data.id);
    expect(pausedOffer.data.status).toBe('paused');

    const pausedPatchRes = await controller.patchOfferStockParam(
      mockReq,
      approvedSellerActor,
      offer.data.id,
      warehouseId,
      {
        delta: 5,
      },
    );
    expect(pausedPatchRes.data.offerStatus).toBe('paused');
    const stillPausedOffer = await controller.getOffer(mockReq, approvedSellerActor, offer.data.id);
    expect(stillPausedOffer.data.status).toBe('paused');
  });

  it('returns own Buy-Box standing with zero competitor information (decision 2)', async () => {
    // Ensure approved seller's offer is active and has stock
    let myOffer = await prisma.offer.findFirst({
      where: { sellerId: approvedSellerId, variantId, deletedAt: null },
    });
    if (!myOffer) {
      const wh = await prisma.warehouse.findFirst({
        where: { sellerId: approvedSellerId, deletedAt: null },
      });
      myOffer = await prisma.offer.create({
        data: {
          sellerId: approvedSellerId,
          variantId,
          priceMinor: 80000n,
          currency: 'USD',
          status: 'active',
          handlingDays: 3,
          ...(wh ? { stocks: { create: { warehouseId: wh.id, onHand: 10 } } } : {}),
        },
      });
    } else {
      await prisma.offer.update({
        where: { id: myOffer.id },
        data: { status: 'active', priceMinor: 80000n, handlingDays: 3 },
      });
    }

    // Create a warehouse & offer for competitor with lower price
    const compWh = await prisma.warehouse.create({
      data: {
        sellerId: competitorSellerId,
        name: 'Comp Wh',
        address: { line1: '1', city: 'X', postalCode: '00000', country: 'US' },
      },
    });
    await prisma.offer.create({
      data: {
        sellerId: competitorSellerId,
        variantId,
        priceMinor: 60000n, // lower price
        currency: 'USD',
        status: 'active',
        handlingDays: 1,
        stocks: {
          create: {
            warehouseId: compWh.id,
            onHand: 20,
          },
        },
      },
    });

    // Recalculate buybox
    await buyboxService.recalculate(variantId);

    // Call seller's own buybox standing
    const standing = await controller.getOfferBuyboxStanding(
      mockReq,
      approvedSellerActor,
      myOffer.id,
    );

    // Must be winning: false, blockedBy: 'price', and contain ONLY isWinning and blockedBy
    expect(standing.data.isWinning).toBe(false);
    expect(standing.data.blockedBy).toBe('price');
    expect(Object.keys(standing.data)).toEqual(['isWinning', 'blockedBy']);

    // A suppressed or paused offer names its own status, still with no competitor data
    for (const status of ['suppressed', 'paused'] as const) {
      await prisma.offer.update({ where: { id: myOffer.id }, data: { status } });
      const notLive = await controller.getOfferBuyboxStanding(
        mockReq,
        approvedSellerActor,
        myOffer.id,
      );
      expect(notLive.data).toEqual({
        isWinning: false,
        blockedBy: 'offerNotActive',
        offerStatus: status,
      });
    }
    await prisma.offer.update({ where: { id: myOffer.id }, data: { status: 'active' } });
  });

  it('seller can propose a brand-new product in pending status and list own proposals', async () => {
    // Look up a category that allows a brand (an unordered findFirst could pick a 'none' one)
    const cat = await prisma.category.findFirst({
      where: { deletedAt: null, brandRequirement: { not: 'none' } },
      orderBy: { createdAt: 'asc' },
    });
    expect(cat).toBeTruthy();
    const brand = await prisma.brand.findFirst({ where: { deletedAt: null } });

    const proposed = await controller.proposeProduct(mockReq, approvedSellerActor, {
      categoryId: cat!.id,
      kind: 'physical',
      brandId: brand?.id,
      title: { en: s('Super Ergonomic Keyboard') },
      description: {
        en: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Split mechanical wireless keyboard.' }],
            },
          ],
        },
      },
      basePriceMinor: 18999,
      currency: 'USD',
      initialVariantSku: s('KB-ERG-01'),
    });

    expect(proposed.data.status).toBe('pending');
    expect(proposed.data.proposedBySellerId).toBe(approvedSellerId);
    expect(proposed.data.title.en).toContain('Super Ergonomic Keyboard');

    // Default variant was created
    const variants = await prisma.variant.findMany({
      where: { productId: proposed.data.id, deletedAt: null },
    });
    expect(variants.length).toBe(1);
    expect(variants[0]!.skuCode).toContain('KB-ERG-01');

    // List proposed products returns this product
    const list = await controller.listProposedProducts(mockReq, approvedSellerActor);
    expect(list.data.some((p) => p.id === proposed.data.id)).toBe(true);

    // List categories returns brandRequirement and parentId
    const cats = await controller.listCategories(mockReq, approvedSellerActor);
    expect(cats.data.length).toBeGreaterThan(0);
    expect(cats.data[0]).toHaveProperty('brandRequirement');

    // List brands returns active brands
    const brands = await controller.listBrands(mockReq, approvedSellerActor);
    expect(Array.isArray(brands.data)).toBe(true);
    expect(brands.data.length).toBeGreaterThan(0);
    expect(brands.data[0]).toHaveProperty('name');
  });
  it('seller resubmits a rejected proposal; pending and foreign proposals are refused', async () => {
    const cat = await prisma.category.findFirst({
      where: { deletedAt: null, brandRequirement: { not: 'required' } },
    });
    expect(cat).toBeTruthy();

    const proposed = await controller.proposeProduct(mockReq, approvedSellerActor, {
      categoryId: cat!.id,
      kind: 'physical',
      title: { en: s('Resubmit Lamp') },
    });

    // Still pending: nothing to resubmit yet.
    await expect(
      controller.resubmitProposedProduct(mockReq, approvedSellerActor, proposed.data.id, {
        title: { en: s('Resubmit Lamp v2') },
        expectedUpdatedAt: proposed.data.updatedAt,
      }),
    ).rejects.toMatchObject({ code: 'PRODUCT_NOT_RESUBMITTABLE', status: 409 });

    // Admin rejects it (status -> draft with a note), as the admin product form does.
    const rejected = await prisma.product.update({
      where: { id: proposed.data.id },
      data: { status: 'draft', lastReviewNote: 'Title is too vague' },
    });

    // The seller sees the status and the note in their proposals list.
    const before = await controller.listProposedProducts(mockReq, approvedSellerActor);
    const row = before.data.find((p) => p.id === proposed.data.id);
    expect(row?.status).toBe('draft');
    expect(row?.lastReviewNote).toBe('Title is too vague');

    // Another seller cannot touch it.
    const competitorActor: Actor = {
      ...approvedSellerActor,
      accountId: competitorAccountId,
      grants: approvedSellerActor.grants.map((g) => ({ ...g, scopeId: competitorSellerId })),
    };
    await expect(
      controller.resubmitProposedProduct(mockReq, competitorActor, proposed.data.id, {
        title: { en: s('Hijack') },
        expectedUpdatedAt: rejected.updatedAt.toISOString(),
      }),
    ).rejects.toMatchObject({ status: 404 });

    // A stale updatedAt is a 409 conflict.
    await expect(
      controller.resubmitProposedProduct(mockReq, approvedSellerActor, proposed.data.id, {
        title: { en: s('Resubmit Lamp v2') },
        expectedUpdatedAt: proposed.data.updatedAt,
      }),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    const resubmitted = await controller.resubmitProposedProduct(
      mockReq,
      approvedSellerActor,
      proposed.data.id,
      {
        title: { en: s('Resubmit Lamp v2') },
        basePriceMinor: 2500,
        currency: 'USD',
        expectedUpdatedAt: rejected.updatedAt.toISOString(),
      },
    );
    expect(resubmitted.data.status).toBe('pending');
    expect(resubmitted.data.lastReviewNote ?? null).toBeNull();
    expect(resubmitted.data.title.en).toContain('Resubmit Lamp v2');

    const audit = await prisma.auditEvent.findFirst({
      where: { action: 'catalog.product_resubmitted', targetId: proposed.data.id },
    });
    expect(audit).toBeTruthy();
  });

  it('shows the effective tax code of a variant, read only (plan/33 TX-T5)', async () => {
    const res = await controller.variantTaxCode(mockReq, approvedSellerActor, variantId);
    expect(res.data).toEqual(
      expect.objectContaining({
        code: 'txcd_99999999',
        source: 'default',
        name: 'General - Tangible Goods',
      }),
    );
    await expect(
      controller.variantTaxCode(mockReq, approvedSellerActor, crypto.randomUUID()),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      controller.variantTaxCode(mockReq, draftSellerActor, variantId),
    ).rejects.toMatchObject({ status: 403 });
  });
});

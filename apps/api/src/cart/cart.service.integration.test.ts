import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { RedisService } from '../redis/redis.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { SellerService } from '../seller/seller.service.js';
import { OfferService } from '../inventory/offer.service.js';
import { WarehouseService } from '../inventory/warehouse.service.js';
import { VariantService } from '../catalog/variant.service.js';
import { IdempotencyService } from '../common/idempotency.service.js';
import { CartRevalidationService } from './cart-revalidation.service.js';
import { CartService } from './cart.service.js';
import type { ApiEnv } from '../config/env.js';
import type { CartOwner } from './cart.types.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('CartService (integration)', () => {
  let prisma: PrismaClient;
  let redis: RedisService;
  let cartService: CartService;
  let offerService: OfferService;

  let staffActor: Actor;
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-cart-${stamp}-${x}`;

  let sellerId: string;
  let warehouseId: string;
  let productId: string;
  let variantId: string;
  let offer1Id: string;
  let offer2Id: string;
  let offerEurId: string;
  let buyerAccountId: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;

    redis = new RedisService({
      REDIS_URL: process.env['REDIS_URL'] ?? 'redis://localhost:6380',
    } as ApiEnv);
    await redis.onModuleInit();

    const audit = new AuditService(pr);
    const buyboxService = new BuyboxService(pr);
    const sellerService = new SellerService(pr, audit, buyboxService);
    const warehouseService = new WarehouseService(pr, audit);
    offerService = new OfferService(pr, audit, buyboxService);
    const variantService = new VariantService(pr, audit, buyboxService);
    const revalidationService = new CartRevalidationService(pr, offerService, sellerService);
    const idempotency = new IdempotencyService(redis);

    cartService = new CartService(
      pr,
      offerService,
      sellerService,
      variantService,
      revalidationService,
      idempotency,
    );

    // Setup staff actor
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

    // Setup buyer account
    const buyer = await prisma.account.create({
      data: {
        email: `${s('buyer')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    buyerAccountId = buyer.id;

    // Create seller
    const sellerAccount = await prisma.account.create({
      data: {
        email: `${s('seller')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const sellerActor: Actor = {
      accountId: sellerAccount.id,
      plane: 'marketplace',
      grants: [],
    };
    const seller = await sellerService.create(
      {
        legalName: s('Seller Ltd'),
        type: 'business',
        country: 'US',
        shop: {
          slug: s('seller-shop'),
          displayName: 'Seller Shop',
        },
      },
      sellerActor,
      { ip: '127.0.0.1' },
    );
    await prisma.seller.update({
      where: { id: seller.id },
      data: { status: 'approved' },
    });
    sellerId = seller.id;

    // Create warehouse & stock
    const wh = await warehouseService.create(
      sellerId,
      {
        name: s('Main WH'),
        address: {
          country: 'US',
          state: 'NY',
          city: 'NYC',
          line1: '1 Main St',
          postalCode: '10001',
        },
      },
      staffActor,
      { ip: '127.0.0.1' },
    );
    warehouseId = wh.id;

    // Create category & product & variant
    const cat = await prisma.category.create({
      data: {
        slug: s('cat-slug'),
        nameI18n: { en: s('Category') },
        brandRequirement: 'none',
      },
    });
    await prisma.$executeRawUnsafe(
      `UPDATE catalog.category SET path = $1::ltree WHERE id = $2::uuid`,
      cat.id.replace(/-/g, ''),
      cat.id,
    );
    const prod = await prisma.product.create({
      data: {
        categoryId: cat.id,
        titleI18n: { en: 'Test Smartphone' },
        slug: s('phone'),
        status: 'active',
      },
    });
    productId = prod.id;

    const variant1 = await prisma.variant.create({
      data: {
        productId,
        skuCode: s('SKU-1'),
        comboSignature: s('sig-1'),
        status: 'active',
      },
    });
    variantId = variant1.id;

    const variant2 = await prisma.variant.create({
      data: {
        productId,
        skuCode: s('SKU-2'),
        comboSignature: s('sig-2'),
        status: 'active',
      },
    });

    const variantEur = await prisma.variant.create({
      data: {
        productId,
        skuCode: s('SKU-EUR'),
        comboSignature: s('sig-eur'),
        status: 'active',
      },
    });

    // Create Offer 1 (USD, $100.00, stock 50)
    const off1 = await offerService.create(
      sellerId,
      {
        variantId: variant1.id,
        condition: 'new',
        priceMinor: '10000',
        currency: 'USD',
        minQty: 1,
        maxQty: 10,
        warehouseId,
        initialStock: 50,
      },
      staffActor,
      { ip: '127.0.0.1' },
    );
    offer1Id = off1.id;

    // Create Offer 2 (USD, $25.00, stock 5)
    const off2 = await offerService.create(
      sellerId,
      {
        variantId: variant2.id,
        condition: 'new',
        priceMinor: '2500',
        currency: 'USD',
        minQty: 1,
        maxQty: 5,
        warehouseId,
        initialStock: 5,
      },
      staffActor,
      { ip: '127.0.0.1' },
    );
    offer2Id = off2.id;

    // Create Offer EUR (EUR, €10.00)
    const offEur = await offerService.create(
      sellerId,
      {
        variantId: variantEur.id,
        condition: 'new',
        priceMinor: '1000',
        currency: 'EUR',
      },
      staffActor,
      { ip: '127.0.0.1' },
    );
    offerEurId = offEur.id;
  });

  afterAll(async () => {
    await redis.onModuleDestroy();
  });

  describe('Empty & Uninitialized Cart', () => {
    it('returns empty cart when owner has neither accountId nor anonTokenHash', async () => {
      const empty = await cartService.getCart({ accountId: null, anonTokenHash: null });
      expect(empty.id).toBeNull();
      expect(empty.itemCount).toBe(0);
      expect(empty.groups).toHaveLength(0);
    });

    it('returns empty cart when guest has token hash but no cart row yet', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: 'hash-does-not-exist' };
      const cart = await cartService.getCart(owner);
      expect(cart.id).toBeNull();
      expect(cart.itemCount).toBe(0);
    });
  });

  describe('Add to Cart', () => {
    it('rejects currency mismatch (USD only in Phase 12)', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-curr') };
      await expect(
        cartService.addItem(owner, { offerId: offerEurId, qty: 1 }),
      ).rejects.toMatchObject({ code: 'CURRENCY_MISMATCH' });
    });

    it('creates active guest cart and adds line item', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-1') };
      const cart = await cartService.addItem(owner, { offerId: offer1Id, qty: 2 });
      expect(cart.id).toBeDefined();
      expect(cart.itemCount).toBe(2);
      expect(cart.subtotalMinor).toBe(20000); // 2 * $100.00
      expect(cart.groups).toHaveLength(1);
      expect(cart.groups[0]?.items).toHaveLength(1);
      expect(cart.groups[0]?.items[0]?.qty).toBe(2);
    });

    it('clamps requested quantity to available stock and max cap (platform cap 10)', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-clamp') };
      // Offer 2 has stock = 5, maxQty = 5
      const cart = await cartService.addItem(owner, { offerId: offer2Id, qty: 8 });
      expect(cart.groups[0]?.items[0]?.qty).toBe(5); // clamped to 5
      expect(cart.unacknowledgedAlerts.some((a) => a.changeType === 'qty_reduced')).toBe(true);
    });

    it('supports Idempotency-Key replay and detects conflict on altered body', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-idem') };
      const idempotencyKey = s('idem-key-1');

      const res1 = await cartService.addItem(owner, { offerId: offer1Id, qty: 1 }, idempotencyKey);
      expect(res1.itemCount).toBe(1);

      // Replay with exact same body -> returns cached result
      const res2 = await cartService.addItem(owner, { offerId: offer1Id, qty: 1 }, idempotencyKey);
      expect(res2.id).toBe(res1.id);

      // Replay with different body -> throws IDEMPOTENCY_CONFLICT (422)
      await expect(
        cartService.addItem(owner, { offerId: offer1Id, qty: 3 }, idempotencyKey),
      ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    });
  });

  describe('Update Item Quantity & Optimistic Concurrency', () => {
    it('updates quantity when expectedUpdatedAt matches', async () => {
      const owner: CartOwner = { accountId: buyerAccountId, anonTokenHash: null };
      const initial = await cartService.addItem(owner, { offerId: offer1Id, qty: 1 });
      const item = initial.groups[0]!.items[0]!;

      const updated = await cartService.updateItemQty(owner, item.id, {
        qty: 4,
        expectedUpdatedAt: item.updatedAt,
      });
      expect(updated.itemCount).toBe(4);
      expect(updated.subtotalMinor).toBe(40000);
    });

    it('throws CONFLICT (409) when expectedUpdatedAt is stale', async () => {
      const owner: CartOwner = { accountId: buyerAccountId, anonTokenHash: null };
      const cart = await cartService.getCart(owner);
      const itemId = cart.groups[0]!.items[0]!.id;

      await expect(
        cartService.updateItemQty(owner, itemId, {
          qty: 2,
          expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });
  });

  describe('Save for Later & Alert Reparenting', () => {
    it('moves cart item to saved items and re-parents alerts without constraint failure', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-sfl') };
      // Add with clamp to generate a qty_reduced alert
      const cart = await cartService.addItem(owner, { offerId: offer2Id, qty: 9 });
      const lineItem = cart.groups[0]!.items[0]!;
      expect(cart.unacknowledgedAlerts.length).toBeGreaterThan(0);

      const savedItem = await cartService.saveForLater(owner, lineItem.id);
      expect(savedItem.offerId).toBe(offer2Id);
      expect(savedItem.alerts.length).toBeGreaterThan(0);
      expect(savedItem.alerts[0]?.savedItemId).toBe(savedItem.id);
      expect(savedItem.alerts[0]?.cartItemId).toBeNull();

      // Cart now has 0 items
      const cartAfter = await cartService.getCart(owner);
      expect(cartAfter.itemCount).toBe(0);

      // Move saved item back to cart
      const cartRestored = await cartService.moveSavedToCart(owner, savedItem.id);
      expect(cartRestored.itemCount).toBe(1);
    });
  });

  describe('Revalidation & Seller/Stock Changes', () => {
    it('detects price drop: updates addedPriceMinor and emits price_decreased info alert', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-reval-price') };
      await cartService.addItem(owner, { offerId: offer1Id, qty: 1 }); // was $100.00

      // Change offer price to $80.00 (price drop)
      await offerService.update(offer1Id, { priceMinor: '8000' }, staffActor, { ip: '127.0.0.1' });

      const cart = await cartService.getCart(owner);
      expect(cart.subtotalMinor).toBe(8000);
      const priceDropAlert = cart.unacknowledgedAlerts.find(
        (a) => a.changeType === 'price_decreased',
      );
      expect(priceDropAlert).toBeDefined();
      expect(priceDropAlert?.severity).toBe('info');

      // Restore price back to $100.00
      await offerService.update(offer1Id, { priceMinor: '10000' }, staffActor, { ip: '127.0.0.1' });
    });

    it('detects listing paused: emits blocking alert and marks canCheckout = false', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-reval-pause') };
      await cartService.addItem(owner, { offerId: offer1Id, qty: 1 });

      // Pause offer
      await prisma.offer.update({ where: { id: offer1Id }, data: { status: 'paused' } });

      const cart = await cartService.getCart(owner);
      expect(cart.canCheckout).toBe(false);
      expect(cart.unavailableItems).toHaveLength(1);
      expect(cart.unacknowledgedAlerts.some((a) => a.changeType === 'listing_paused')).toBe(true);

      // Unpause offer
      await prisma.offer.update({ where: { id: offer1Id }, data: { status: 'active' } });
    });
  });

  describe('Cart Merge on Login', () => {
    it('merges guest cart into buyer cart with sum-then-clamp and marks guest cart merged', async () => {
      const guestOwner: CartOwner = { accountId: null, anonTokenHash: s('anon-merge') };
      const buyerOwner: CartOwner = { accountId: buyerAccountId, anonTokenHash: null };

      // Guest has offer 1 (qty 2)
      await cartService.addItem(guestOwner, { offerId: offer1Id, qty: 2 });
      // Buyer already has offer 1 (qty 4 from previous test)
      const buyerBefore = await cartService.getCart(buyerOwner);
      const prevQty = buyerBefore.groups[0]?.items.find((i) => i.offerId === offer1Id)?.qty ?? 0;

      const mergeResult = await cartService.mergeCart(buyerAccountId, guestOwner.anonTokenHash!);
      expect(mergeResult.itemCount).toBeGreaterThanOrEqual(1);

      const buyerAfter = await cartService.getCart(buyerOwner);
      const itemAfter = buyerAfter.groups[0]?.items.find((i) => i.offerId === offer1Id);
      expect(itemAfter?.qty).toBe(Math.min(10, prevQty + 2));

      // Guest cart is now marked merged
      const guestCartDb = await prisma.cart.findFirst({
        where: { anonTokenHash: guestOwner.anonTokenHash! },
      });
      expect(guestCartDb?.status).toBe('merged');

      // Merging already-merged guest token is safe no-op (200)
      const repeatMerge = await cartService.mergeCart(buyerAccountId, guestOwner.anonTokenHash!);
      expect(repeatMerge.itemCount).toBe(0);
    });
  });

  describe('Purge Abandoned Guest Carts', () => {
    it('purges only guest carts and guest saved items older than cutoff, preserving buyer carts', async () => {
      const cutoff = new Date(Date.now() - 31 * 86400 * 1000); // 31 days ago

      // 1. Abandoned guest cart
      const oldGuestCart = await prisma.cart.create({
        data: {
          anonTokenHash: s('old-guest-hash'),
          status: 'active',
          currency: 'USD',
          updatedAt: cutoff,
        },
      });

      // 2. Active buyer cart with old updatedAt (using a new buyer account to respect unique active cart constraint)
      const otherBuyer = await prisma.account.create({
        data: {
          email: `${s('other-buyer')}@shopnetic.test`,
          plane: 'marketplace',
          status: 'active',
        },
      });
      const oldBuyerCart = await prisma.cart.create({
        data: {
          accountId: otherBuyer.id,
          status: 'active',
          currency: 'USD',
          updatedAt: cutoff,
        },
      });

      // 3. Old guest saved item
      const oldGuestSaved = await prisma.savedItem.create({
        data: {
          anonTokenHash: s('old-guest-hash'),
          offerId: offer1Id,
          variantId,
          sellerId,
          savedPriceMinor: 10000,
          currency: 'USD',
          snapshot: {
            productTitle: { en: 'Product' },
            variantTitle: 'Standard',
            sku: 'SKU',
            sellerName: 'Seller',
            condition: 'new',
            mediaStorageKey: null,
          },
          updatedAt: cutoff,
        },
      });

      // Purge carts older than 30 days
      const result = await cartService.purgeAbandonedGuestCarts(30);
      expect(result.deletedCarts).toBeGreaterThanOrEqual(1);
      expect(result.deletedSavedItems).toBeGreaterThanOrEqual(1);

      // Verify guest cart deleted
      const checkGuest = await prisma.cart.findUnique({ where: { id: oldGuestCart.id } });
      expect(checkGuest).toBeNull();

      // Verify guest saved item deleted
      const checkSaved = await prisma.savedItem.findUnique({ where: { id: oldGuestSaved.id } });
      expect(checkSaved).toBeNull();

      // Verify buyer cart NOT deleted
      const checkBuyer = await prisma.cart.findUnique({ where: { id: oldBuyerCart.id } });
      expect(checkBuyer).not.toBeNull();

      // Cleanup test buyer cart
      await prisma.cart.delete({ where: { id: oldBuyerCart.id } });
    });
  });
});

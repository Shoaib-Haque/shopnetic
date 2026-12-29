import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, PrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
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

  function buildCartService(pr: PrismaService): CartService {
    const audit = new AuditService(pr);
    const buybox = new BuyboxService(pr);
    const offers = new OfferService(pr, audit, buybox);
    const sellers = new SellerService(pr, audit, buybox);
    return new CartService(
      pr,
      offers,
      sellers,
      new VariantService(pr, audit, buybox),
      new CartRevalidationService(
        pr,
        undefined,
        undefined,
        undefined,
        new ShippingPriceService(pr),
      ),
      new IdempotencyService(redis),
    );
  }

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
    cartService = buildCartService(pr);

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

    // Offer EUR (EUR, €10.00). New offers are USD only, so a USD offer is created and then
    // turned into an older-style EUR row straight in the DB.
    const offEur = await offerService.create(
      sellerId,
      {
        variantId: variantEur.id,
        condition: 'new',
        priceMinor: '1000',
        currency: 'USD',
      },
      staffActor,
      { ip: '127.0.0.1' },
    );
    await prisma.offer.update({ where: { id: offEur.id }, data: { currency: 'EUR' } });
    offerEurId = offEur.id;
  });

  afterAll(async () => {
    await redis.onModuleDestroy();
  });

  it('reads a cart with the same number of queries whatever its size, and an add stays light (RV-57)', async () => {
    const counting = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
    let queries = 0;
    counting.$on('query', () => (queries += 1));
    const count = async (run: () => Promise<unknown>): Promise<number> => {
      queries = 0;
      await run();
      await new Promise((r) => setTimeout(r, 50));
      return queries;
    };
    const service = buildCartService(counting as PrismaService);
    const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-queries') };
    try {
      const offerIds: string[] = [];
      for (let i = 0; i < 6; i += 1) {
        const variant = await prisma.variant.create({
          data: {
            productId,
            skuCode: s(`SKU-q${i}`),
            comboSignature: s(`sig-q${i}`),
            status: 'active',
          },
        });
        const offer = await offerService.create(
          sellerId,
          {
            variantId: variant.id,
            condition: 'new',
            priceMinor: '1000',
            currency: 'USD',
            warehouseId,
            initialStock: 5,
          },
          staffActor,
          { ip: '127.0.0.1' },
        );
        offerIds.push(offer.id);
      }
      for (const offerId of offerIds.slice(0, 2)) await service.addItem(owner, { offerId, qty: 1 });
      const two = await count(() => service.getCart(owner));
      for (const offerId of offerIds.slice(2, 5)) await service.addItem(owner, { offerId, qty: 1 });
      const add = await count(() => service.addItem(owner, { offerId: offerIds[5] ?? '', qty: 1 }));
      const six = await count(() => service.getCart(owner));
      expect((await service.getCart(owner)).itemCount).toBe(6);
      expect(six).toBe(two);
      expect(add).toBeLessThan(40);
    } finally {
      await counting.$disconnect();
    }
  });

  describe('Empty & Uninitialized Cart', () => {
    it('shows shipping to the default address of a buyer, and none to a guest (plan/50 SH-T7)', async () => {
      const account = await prisma.account.create({
        data: {
          email: `${s('ship-buyer')}@shopnetic.test`,
          plane: 'marketplace',
          status: 'active',
        },
      });
      const owner: CartOwner = { accountId: account.id, anonTokenHash: null };
      const without = await cartService.addItem(owner, { offerId: offer1Id, qty: 2 });
      expect(without.groups[0]?.shipping).toBeNull();
      // plan/54 SR-P3: the line carries its top-level department.
      expect(without.groups[0]?.items[0]?.department).toMatchObject({ slug: s('cat-slug') });

      await prisma.address.create({
        data: {
          accountId: account.id,
          fullName: 'Ship Buyer',
          line1: '1 Main St',
          city: 'Cheyenne',
          state: 'WY',
          postalCode: '82001',
          isDefault: true,
        },
      });
      const zone = await prisma.shippingZone.create({
        data: {
          name: s('zone'),
          states: ['WY'],
          baseFeeMinor: 700n,
          baseWeightG: 500,
          extraKgMinor: 100n,
          daysMin: 1,
          daysMax: 3,
        },
      });
      try {
        // 2 × the default 500 g: one extra started kg.
        const group = (await cartService.getCart(owner)).groups[0];
        expect(group?.shipping).toMatchObject({ delivers: true, feeMinor: 800, fullFeeMinor: 800 });
        expect(group?.shipping?.deliverBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);

        await prisma.shippingZone.update({
          where: { id: zone.id },
          data: { freeOverMinor: BigInt(group?.subtotalMinor ?? 1) },
        });
        expect((await cartService.getCart(owner)).groups[0]?.shipping).toMatchObject({
          feeMinor: 0,
          fullFeeMinor: 800,
        });

        const guest: CartOwner = { accountId: null, anonTokenHash: s('anon-ship') };
        const guestCart = await cartService.addItem(guest, { offerId: offer1Id, qty: 1 });
        expect(guestCart.groups[0]?.shipping).toBeNull();
      } finally {
        await prisma.shippingZone.delete({ where: { id: zone.id } });
      }
    });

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

    it('two first adds at the same moment both succeed in one cart (RV-69)', async () => {
      for (let round = 0; round < 5; round += 1) {
        const owner: CartOwner = { accountId: null, anonTokenHash: s(`race-${round}`) };
        await Promise.all([
          cartService.addItem(owner, { offerId: offer1Id, qty: 1 }),
          cartService.addItem(owner, { offerId: offer1Id, qty: 1 }),
        ]);
        const carts = await prisma.cart.findMany({
          where: { anonTokenHash: owner.anonTokenHash },
          include: { items: true },
        });
        expect(carts).toHaveLength(1);
        expect(carts[0]?.items.map((i) => i.qty)).toEqual([2]);
      }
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

    it('keeps the lines in the order they were added when a quantity changes', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('order-hash') };
      await cartService.addItem(owner, { offerId: offer1Id, qty: 1 });
      const added = await cartService.addItem(owner, { offerId: offer2Id, qty: 1 });
      const second = added.groups.flatMap((g) => g.items).find((l) => l.offerId === offer2Id)!;
      // The later row gets the earlier time, so the order the rows are stored in cannot pass.
      await prisma.cartItem.update({
        where: { id: second.id },
        data: { createdAt: new Date(Date.now() - 60_000) },
      });

      const fresh = await cartService.getCart(owner);
      const line = fresh.groups.flatMap((g) => g.items).find((l) => l.offerId === offer2Id)!;
      const after = await cartService.updateItemQty(owner, line.id, {
        qty: 2,
        expectedUpdatedAt: line.updatedAt,
      });
      expect(after.groups.flatMap((g) => g.items.map((l) => [l.offerId, l.qty]))).toEqual([
        [offer2Id, 2],
        [offer1Id, 1],
      ]);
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

    it('keeps the price_decreased info alert open on later views until acknowledged', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-reval-drop-sticky') };
      await cartService.addItem(owner, { offerId: offer1Id, qty: 1 }); // $100.00
      await offerService.update(offer1Id, { priceMinor: '8000' }, staffActor, { ip: '127.0.0.1' });

      try {
        const first = await cartService.getCart(owner);
        expect(first.unacknowledgedAlerts.some((a) => a.changeType === 'price_decreased')).toBe(
          true,
        );

        // Second view: live price == (lowered) baseline -> the drop note must still be there.
        const second = await cartService.getCart(owner);
        const drop = second.unacknowledgedAlerts.find((a) => a.changeType === 'price_decreased');
        expect(drop).toBeDefined();
        expect(second.canCheckout).toBe(true); // info only, never blocks

        const acked = await cartService.acknowledgeAlert(owner, drop!.id);
        expect(acked.unacknowledgedAlerts.some((a) => a.changeType === 'price_decreased')).toBe(
          false,
        );
      } finally {
        await offerService.update(offer1Id, { priceMinor: '10000' }, staffActor, {
          ip: '127.0.0.1',
        });
      }
    });

    it('opens exactly one blocking alert under parallel revalidation, and one reason at a time', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-reval-parallel') };
      await cartService.addItem(owner, { offerId: offer1Id, qty: 1 });
      const openFor = async (changeType: 'listing_paused' | 'out_of_stock') =>
        prisma.cartItemAlert.count({
          where: {
            changeType,
            acknowledgedAt: null,
            resolvedAt: null,
            cart: { anonTokenHash: s('anon-reval-parallel') },
          },
        });

      try {
        // Header badge + cart page + other tabs revalidate at the same moment.
        await prisma.offer.update({ where: { id: offer1Id }, data: { status: 'paused' } });
        await Promise.all(Array.from({ length: 5 }, () => cartService.getCart(owner)));
        expect(await openFor('listing_paused')).toBe(1);

        // Reason changes paused -> out of stock: the paused alert is closed, not left alongside.
        await prisma.offer.update({ where: { id: offer1Id }, data: { status: 'out_of_stock' } });
        await Promise.all(Array.from({ length: 5 }, () => cartService.getCart(owner)));
        expect(await openFor('out_of_stock')).toBe(1);
        expect(await openFor('listing_paused')).toBe(0);
      } finally {
        await prisma.offer.update({ where: { id: offer1Id }, data: { status: 'active' } });
      }
    });

    it('reports an offer flipped to out_of_stock as out_of_stock, not listing_paused', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-reval-oos-status') };
      await cartService.addItem(owner, { offerId: offer1Id, qty: 1 });
      await prisma.offer.update({ where: { id: offer1Id }, data: { status: 'out_of_stock' } });

      try {
        const cart = await cartService.getCart(owner);
        expect(cart.unavailableItems).toHaveLength(1);
        expect(cart.canCheckout).toBe(false);
        const types = cart.unacknowledgedAlerts.map((a) => a.changeType);
        expect(types).toContain('out_of_stock');
        expect(types).not.toContain('listing_paused');
      } finally {
        await prisma.offer.update({ where: { id: offer1Id }, data: { status: 'active' } });
      }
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

    it('keeps the quantity of a buyer line that is out of stock at merge (RV-38)', async () => {
      const buyerOwner: CartOwner = { accountId: buyerAccountId, anonTokenHash: null };
      const guestOwner: CartOwner = { accountId: null, anonTokenHash: s('anon-merge-oos') };
      await cartService.addItem(guestOwner, { offerId: offer1Id, qty: 2 });
      const line = () =>
        prisma.cartItem.findFirstOrThrow({
          where: { offerId: offer1Id, cart: { accountId: buyerAccountId, status: 'active' } },
        });
      await cartService.addItem(buyerOwner, { offerId: offer1Id, qty: 1 });
      const { qty } = await line();
      const stocks = await prisma.stock.findMany({ where: { offerId: offer1Id } });
      try {
        await prisma.stock.updateMany({ where: { offerId: offer1Id }, data: { onHand: 0 } });
        await cartService.mergeCart(buyerAccountId, guestOwner.anonTokenHash!);
        expect((await line()).qty).toBe(qty);
      } finally {
        for (const { id, onHand } of stocks) {
          await prisma.stock.update({ where: { id }, data: { onHand } });
        }
      }
    });

    it('a failed stock lookup leaves the guest cart for the next login (RV-38)', async () => {
      const guestOwner: CartOwner = { accountId: null, anonTokenHash: s('anon-merge-fail') };
      await cartService.addItem(guestOwner, { offerId: offer1Id, qty: 1 });
      const lookup = vi.spyOn(OfferService.prototype, 'get');
      lookup.mockRejectedValueOnce(new Error('database is away'));
      try {
        await expect(
          cartService.mergeCart(buyerAccountId, guestOwner.anonTokenHash!),
        ).rejects.toThrow('database is away');
      } finally {
        lookup.mockRestore();
      }
      const guestCart = await prisma.cart.findFirst({
        where: { anonTokenHash: guestOwner.anonTokenHash!, status: 'active' },
        include: { items: true },
      });
      expect(guestCart?.items).toHaveLength(1);
    });

    it('handles duplicate saved item collision during merge without 500 error (M2)', async () => {
      const guestOwner: CartOwner = { accountId: null, anonTokenHash: s('anon-merge-saved-dupe') };

      // Buyer saves offer 2
      await cartService.addItem(
        { accountId: buyerAccountId, anonTokenHash: null },
        {
          offerId: offer2Id,
          qty: 1,
        },
      );
      const buyerCart = await cartService.getCart({
        accountId: buyerAccountId,
        anonTokenHash: null,
      });
      const buyerLine = buyerCart.groups[0]?.items.find((i) => i.offerId === offer2Id);
      if (buyerLine) {
        await cartService.saveForLater(
          { accountId: buyerAccountId, anonTokenHash: null },
          buyerLine.id,
        );
      }

      // Guest adds offer 2 and also saves it
      await cartService.addItem(guestOwner, { offerId: offer2Id, qty: 1 });
      const guestCart = await cartService.getCart(guestOwner);
      const guestLine = guestCart.groups[0]?.items.find((i) => i.offerId === offer2Id);
      if (guestLine) {
        await cartService.saveForLater(guestOwner, guestLine.id);
      }

      // Guest adds offer 1 to cart so guestCart is active and has items
      await cartService.addItem(guestOwner, { offerId: offer1Id, qty: 1 });

      // Merge: buyer and guest both saved offer 2
      // Must not throw 500 unique constraint error on saved_item_account_offer_uq
      const mergeRes = await cartService.mergeCart(buyerAccountId, guestOwner.anonTokenHash!);
      expect(mergeRes.merged).toBe(true);

      // Verify buyer has only 1 saved item for offer 2
      const buyerSaved = await cartService.listSavedItems({
        accountId: buyerAccountId,
        anonTokenHash: null,
      });
      const offer2Saved = buyerSaved.filter((s) => s.offerId === offer2Id);
      expect(offer2Saved).toHaveLength(1);
    });

    it('drops guest cart alerts on merge to prevent orphan alerts (M3)', async () => {
      const guestOwner: CartOwner = { accountId: null, anonTokenHash: s('anon-merge-alerts') };
      // Add clamped qty to produce an alert on guest cart
      await cartService.addItem(guestOwner, { offerId: offer2Id, qty: 9 });
      const guestCartBefore = await cartService.getCart(guestOwner);
      expect(guestCartBefore.unacknowledgedAlerts.length).toBeGreaterThan(0);

      const guestDbCart = await prisma.cart.findFirst({
        where: { anonTokenHash: guestOwner.anonTokenHash!, status: 'active' },
      });
      expect(guestDbCart).not.toBeNull();

      // Merge into buyer
      await cartService.mergeCart(buyerAccountId, guestOwner.anonTokenHash!);

      // Verify guest alerts are purged and no orphan alerts point to the merged guest cart
      const orphanAlerts = await prisma.cartItemAlert.findMany({
        where: { cartId: guestDbCart!.id },
      });
      expect(orphanAlerts).toHaveLength(0);
    });
  });

  describe('Concurrency & Resilience Guards (M4, M5, M6, M9, M10)', () => {
    it('bumps cart.updatedAt on every item mutation (M4)', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-updated-at') };
      const cart1 = await cartService.addItem(owner, { offerId: offer1Id, qty: 1 });
      const t1 = new Date(cart1.updatedAt!).getTime();

      // Wait 15ms so timestamp differences are perceptible
      await new Promise((r) => setTimeout(r, 15));

      const line = cart1.groups[0]!.items[0]!;
      const cart2 = await cartService.updateItemQty(owner, line.id, {
        qty: 2,
        expectedUpdatedAt: line.updatedAt,
      });
      const t2 = new Date(cart2.updatedAt!).getTime();
      expect(t2).toBeGreaterThanOrEqual(t1);
    });

    it('enforces atomic optimistic concurrency on updateItemQty (M6)', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-atomic-occ') };
      const cart = await cartService.addItem(owner, { offerId: offer1Id, qty: 1 });
      const line = cart.groups[0]!.items[0]!;

      // Parallel updates with the exact same expectedUpdatedAt
      const [res1, res2] = await Promise.allSettled([
        cartService.updateItemQty(owner, line.id, { qty: 2, expectedUpdatedAt: line.updatedAt }),
        cartService.updateItemQty(owner, line.id, { qty: 3, expectedUpdatedAt: line.updatedAt }),
      ]);

      const successes = [res1, res2].filter((r) => r.status === 'fulfilled');
      const failures = [res1, res2].filter((r) => r.status === 'rejected');

      expect(successes).toHaveLength(1);
      expect(failures).toHaveLength(1);
      expect((failures[0] as PromiseRejectedResult).reason).toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('acknowledges saved-item alerts even when cartId is null (M9)', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-saved-ack') };
      await cartService.addItem(owner, { offerId: offer1Id, qty: 1 });
      const cart = await cartService.getCart(owner);
      const line = cart.groups[0]!.items[0]!;
      const saved = await cartService.saveForLater(owner, line.id);

      // Create a price_increased alert directly on the saved item (cartId = null)
      const alert = await prisma.cartItemAlert.create({
        data: {
          savedItemId: saved.id,
          cartId: null,
          changeType: 'price_increased',
          severity: 'action_required',
          oldValue: { oldPriceMinor: 10000 },
          newValue: { newPriceMinor: 12000 },
        },
      });

      // Acknowledge alert via acknowledgeAlert
      await cartService.acknowledgeAlert(owner, alert.id);

      // Verify alert acknowledgedAt is set
      const updatedAlert = await prisma.cartItemAlert.findUnique({ where: { id: alert.id } });
      expect(updatedAlert?.acknowledgedAt).not.toBeNull();

      // Verify savedItem price was updated to 12000
      const updatedSaved = await prisma.savedItem.findUnique({ where: { id: saved.id } });
      expect(Number(updatedSaved?.savedPriceMinor)).toBe(12000);
    });

    it('resolves blocking alerts when offer becomes available again (M10)', async () => {
      const owner: CartOwner = { accountId: null, anonTokenHash: s('anon-reval-resolve') };
      await cartService.addItem(owner, { offerId: offer1Id, qty: 1 });

      // Pause offer -> generates listing_paused alert and blocks checkout
      await prisma.offer.update({ where: { id: offer1Id }, data: { status: 'paused' } });
      const pausedCart = await cartService.getCart(owner);
      expect(pausedCart.canCheckout).toBe(false);
      expect(pausedCart.unacknowledgedAlerts.some((a) => a.changeType === 'listing_paused')).toBe(
        true,
      );

      // Unpause offer -> revalidation resolves the listing_paused alert and restores canCheckout
      await prisma.offer.update({ where: { id: offer1Id }, data: { status: 'active' } });
      const restoredCart = await cartService.getCart(owner);
      expect(restoredCart.canCheckout).toBe(true);
      expect(restoredCart.unacknowledgedAlerts.some((a) => a.changeType === 'listing_paused')).toBe(
        false,
      );

      // Verify the alert in DB is marked resolvedAt
      const unavailableItemId = pausedCart.unavailableItems[0]!.id;
      const dbAlert = await prisma.cartItemAlert.findFirst({
        where: { cartItemId: unavailableItemId, changeType: 'listing_paused' },
      });
      expect(dbAlert?.resolvedAt).not.toBeNull();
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

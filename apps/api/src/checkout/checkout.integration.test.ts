import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { deliverByDate } from '@shopnetic/contracts';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CartRevalidationService } from '../cart/cart-revalidation.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { FakePaymentProvider } from '@shopnetic/payments';
import { CheckoutService } from './checkout.service.js';
import { CouponService } from '../coupons/coupon.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { DeliveryCodeService } from '../orders/delivery-code.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { StockService } from '../inventory/stock.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { AddressService } from '../identity/address.service.js';
import { AppError } from '../common/app-error.js';
import { RedisService } from '../redis/redis.service.js';
import type { ApiEnv } from '../config/env.js';
import { sweepCheckoutHolds } from '../../../workers/src/checkout/checkout-hold-sweeper.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

const testEnv: ApiEnv = {
  NODE_ENV: 'test',
  PORT: 4000,
  APP_VERSION: '0.0.0',
  DATABASE_URL: process.env['DATABASE_URL'] || 'postgresql://localhost:5433/test',
  REDIS_URL: process.env['REDIS_URL'] || 'redis://localhost:6380',
  JWT_ISSUER: 'https://shopnetic.local',
  JWT_ACCESS_TTL_SECONDS: 900,
  AUTH_REFRESH_TTL_DAYS: 30,
  AUTH_STAFF_REFRESH_TTL_HOURS: 8,
  REFRESH_ROTATION_GRACE_SECONDS: 15,
  VERIFICATION_TTL_HOURS: 24,
  PASSWORD_RESET_TTL_HOURS: 1,
  TOTP_ISSUER: 'Shopnetic',
  TOTP_WINDOW_STEPS: 1,
  APP_WEB_URL: 'http://localhost:3000',
  ADMIN_WEB_URL: 'http://localhost:3002',
  ADMIN_BASE_PATH: 'x7f2k9t3m1qp',
  CORS_ALLOWED_ORIGINS: '',
  CORS_ALLOW_LAN_IN_DEV: false,
  PASSWORD_BREACH_CHECK: false,
  DEV_AUTH_RELAXED: false,
  DEV_RATE_LIMIT_DISABLED: false,
  DEV_RESPONSE_DELAY_MS: 0,
  DEV_RESPONSE_DELAY_ROUTES: '',
  DEV_FAULT_STATUS: 0,
  DEV_FAULT_ROUTES: '',
  DEV_FAULT_BODY: 'envelope',
  STORAGE_PROVIDER: 'local',
  STORAGE_BUCKET: 'media',
  STORAGE_REGION: 'us-east-1',
  STORAGE_UPLOAD_BASE_URL: 'http://localhost:4000',
  STORAGE_PUBLIC_BASE_URL: 'http://localhost:4000/uploads',
  STORAGE_FORCE_PATH_STYLE: true,
  REKOGNITION_ENABLED: false,
  REKOGNITION_REGION: 'us-east-1',
  REKOGNITION_MIN_CONFIDENCE: 80,
  MEILISEARCH_HOST: 'http://localhost:7700',
  MEILISEARCH_API_KEY: 'shopnetic_master_key_dev',
  MEILISEARCH_INDEX_PRODUCTS: 'products',
  CART_LINE_QTY_CAP: 10,
  PAYMENT_PROVIDER: 'fake',
  TAX_PROVIDER: 'fake',
  TAX_FAKE_RATE_BPS: 825,
  CHECKOUT_HOLD_TTL_MINUTES: 15,
  COMMISSION_DEFAULT_BPS: 1000,
};

describe.skipIf(!hasDb)('Checkout & Orders (integration)', () => {
  let prisma: PrismaClient;
  let checkoutService: CheckoutService;
  let ordersService: OrdersService;
  let addressService: AddressService;
  let paymentProvider: FakePaymentProvider;
  let redisService: RedisService;
  let savedPrice: Awaited<ReturnType<PrismaClient['shippingZone']['findFirstOrThrow']>> | undefined;

  const setPrice = (flatRateMinor: bigint, freeOverMinor: bigint | null) =>
    prisma.shippingZone.updateMany({
      where: { isRest: true },
      data: { baseFeeMinor: flatRateMinor, freeOverMinor },
    });

  const setDelivers = (delivers: boolean) =>
    prisma.shippingZone.updateMany({ where: { isRest: true }, data: { delivers } });

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-chk-${stamp}-${x}`;

  let sellerId: string;
  let warehouseId: string;
  let productId: string;
  let variantId: string;
  let offerId: string;
  let stockId: string;

  let buyer1Id: string;
  let buyer2Id: string;
  let buyer1AddressId: string;

  async function createTestBuyer(prefix: string) {
    const buyer = await prisma.account.create({
      data: {
        email: s(`${prefix}@test.local`),
        plane: 'marketplace',
      },
    });
    const addr = await addressService.create(buyer.id, {
      fullName: 'Test Buyer',
      line1: '123 Main St',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
      isDefault: true,
    });
    return { buyerId: buyer.id, addressId: addr.id };
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;

    const audit = new AuditService(pr);
    const shippingService = new ShippingPriceService(pr);
    const taxService = new TaxService(testEnv);
    paymentProvider = new FakePaymentProvider();
    paymentProvider.onModuleInit();

    redisService = new RedisService(testEnv);
    await redisService.onModuleInit();

    addressService = new AddressService(pr, audit);
    checkoutService = new CheckoutService(
      pr,
      shippingService,
      taxService,
      paymentProvider,
      audit,
      testEnv,
      redisService,
      new CouponService(pr, audit),
    );
    ordersService = new OrdersService(
      pr,
      new DeliveryCodeService(pr, new SecretBoxService(testEnv)),
      new PaymentOperationsService(pr, paymentProvider),
      new StockService(pr, audit, new BuyboxService(pr)),
    );

    // The price row is shared with the dev database: remember it, use fixed test amounts, put it back.
    savedPrice = await prisma.shippingZone.findFirstOrThrow({ where: { isRest: true } });
    await setPrice(500n, 3000n);

    // 1. Create seller
    const sellerAccount = await prisma.account.create({
      data: {
        email: s('seller@test.local'),
        plane: 'marketplace',
      },
    });

    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAccount.id,
        legalName: s('Seller Inc'),
        country: 'US',
        status: 'approved',
        shop: {
          create: {
            slug: s('seller-shop'),
            displayName: 'Test Seller Shop',
          },
        },
      },
    });
    sellerId = seller.id;

    const warehouse = await prisma.warehouse.create({
      data: {
        sellerId,
        name: s('Main Warehouse'),
        isDefault: true,
        address: { line1: '100 Main', city: 'Dallas', postalCode: '75001', country: 'US' },
      },
    });
    warehouseId = warehouse.id;

    // 2. Create product & variant
    // A real department: other tests leave categories without a path.
    const [category] = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM catalog.category
      WHERE parent_id IS NULL AND path IS NOT NULL AND deleted_at IS NULL LIMIT 1`;
    if (!category) throw new Error('this test needs the seeded departments');
    const brand = await prisma.brand.findFirstOrThrow();

    const product = await prisma.product.create({
      data: {
        titleI18n: { en: s('Checkout Test Product') },
        slug: s('chk-prod'),
        categoryId: category.id,
        brandId: brand.id,
        status: 'active',
      },
    });
    productId = product.id;

    const variant = await prisma.variant.create({
      data: {
        productId,
        skuCode: s('SKU-1'),
        comboSignature: 'default',
        status: 'active',
      },
    });
    variantId = variant.id;

    // 3. Create offer & stock with 1 on_hand
    const offer = await prisma.offer.create({
      data: {
        variantId,
        sellerId,
        priceMinor: 2000n,
        currency: 'USD',
        status: 'active',
        handlingDays: 2,
      },
    });
    offerId = offer.id;

    const stock = await prisma.stock.create({
      data: {
        offerId,
        warehouseId,
        onHand: 1,
        reserved: 0,
      },
    });
    stockId = stock.id;

    // 4. Create initial buyer accounts
    const b1 = await createTestBuyer('buyer1');
    buyer1Id = b1.buyerId;
    buyer1AddressId = b1.addressId;

    const b2 = await createTestBuyer('buyer2');
    buyer2Id = b2.buyerId;
  });

  afterAll(async () => {
    if (savedPrice)
      await prisma.shippingZone.updateMany({ where: { isRest: true }, data: savedPrice });
    await redisService.onModuleDestroy();
  });

  it('address limit rejects more than 20 addresses (422 ADDRESS_LIMIT)', async () => {
    for (let i = 2; i <= 20; i++) {
      await addressService.create(buyer1Id, {
        fullName: `Address ${i}`,
        line1: `${i} Market St`,
        city: 'Houston',
        state: 'TX',
        postalCode: '77001',
        country: 'US',
        isDefault: false,
      });
    }

    const list = await addressService.list(buyer1Id);
    expect(list).toHaveLength(20);

    // 21st must fail
    await expect(
      addressService.create(buyer1Id, {
        fullName: 'Overflow Address',
        line1: '999 Over St',
        city: 'Dallas',
        state: 'TX',
        postalCode: '75001',
        country: 'US',
        isDefault: false,
      }),
    ).rejects.toThrowError(expect.objectContaining({ code: 'ADDRESS_LIMIT', status: 422 }));
  });

  it('creates a checkout session from active cart with correct line snapshots', async () => {
    await prisma.cart.create({
      data: {
        accountId: buyer1Id,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Checkout Test Product' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Test Seller Shop',
              mediaStorageKey: 'media/test.jpg',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer1Id);

    expect(session.status).toBe('open');
    expect(session.currency).toBe('USD');
    expect(session.itemsSubtotalMinor).toBe(2000);
    expect(session.shippingTotalMinor).toBe(0);
    expect(session.taxTotalMinor).toBe(0);
    expect(session.grandTotalMinor).toBe(2000);
    expect(session.lines).toHaveLength(1);
    expect(session.lines[0]!.offerId).toBe(offerId);
    expect(session.lines[0]!.sellerName).toBe('Test Seller Shop');
    expect(session.groups).toHaveLength(1);
    expect(session.groups[0]!.handlingDays).toBe(2);
    // plan/54 SR-P3: every line carries its top-level department.
    expect(session.groups[0]!.lines[0]!.department?.slug).toBeTruthy();

    // Calling createSession again with same cart reuses the session
    const session2 = await checkoutService.createSession(buyer1Id);
    expect(session2.id).toBe(session.id);
  });

  it('sets address on checkout session and recalculates flat shipping + 8.25% TX tax', async () => {
    const session = await checkoutService.createSession(buyer1Id);
    const updated = await checkoutService.setAddress(buyer1Id, session.id, buyer1AddressId);

    expect(updated.addressId).toBe(buyer1AddressId);
    expect(updated.address).toBeDefined();
    expect(updated.address?.state).toBe('TX');

    // 2000 items + 500 flat shipping = 2500 taxable. 8.25% of 2500 = 206
    expect(updated.itemsSubtotalMinor).toBe(2000);
    expect(updated.shippingTotalMinor).toBe(500);
    expect(updated.taxTotalMinor).toBe(206);
    expect(updated.grandTotalMinor).toBe(2706);

    // Group view data has real shipping, tax, and handlingDays (C4)
    expect(updated.groups[0]!.shippingMinor).toBe(500);
    expect(updated.groups[0]!.taxMinor).toBe(206);
    expect(updated.groups[0]!.totalMinor).toBe(2706);
    expect(updated.groups[0]!.handlingDays).toBe(2);
  });

  it('free shipping threshold applies when items exceed freeOverMinor', async () => {
    const cart = await prisma.cart.findFirstOrThrow({
      where: { accountId: buyer1Id, status: 'active' },
      include: { items: true },
    });

    await prisma.cartItem.update({
      where: { id: cart.items[0]!.id },
      data: { qty: 2 }, // 2 * 2000 = 4000 > 3000
    });

    const session = await checkoutService.createSession(buyer1Id);
    const updated = await checkoutService.setAddress(buyer1Id, session.id, buyer1AddressId);

    expect(updated.itemsSubtotalMinor).toBe(4000);
    expect(updated.shippingTotalMinor).toBe(0); // FREE shipping
    // Tax on 4000 items + 0 ship = 8.25% of 4000 = 330
    expect(updated.taxTotalMinor).toBe(330);
    expect(updated.grandTotalMinor).toBe(4330);

    // Revert cart item qty back to 1
    await prisma.cartItem.update({
      where: { id: cart.items[0]!.id },
      data: { qty: 1 },
    });
  });

  it('the cart shows the limit and amount the checkout uses: below, at and above it (plan/54 A74)', async () => {
    const pr = prisma as PrismaService;
    const { buyerId, addressId } = await createTestBuyer('free-limit');
    await prisma.cart.create({
      data: {
        accountId: buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Checkout Test Product' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Test Seller Shop',
              condition: 'new',
            },
          },
        },
      },
    });
    const carts = new CartRevalidationService(
      pr,
      testEnv,
      undefined,
      undefined,
      new ShippingPriceService(pr),
    );
    const checkoutSession = await checkoutService.createSession(buyerId);
    try {
      for (const [limit, fee] of [
        [2001, 500],
        [2000, 0],
        [1999, 0],
      ] as const) {
        await setPrice(500n, BigInt(limit));
        const cart = await prisma.cart.findFirstOrThrow({
          where: { accountId: buyerId, status: 'active' },
          include: { items: { include: { alerts: true } }, alerts: true },
        });
        const group = (await carts.revalidate(cart)).groups[0]!;
        const session = await checkoutService.setAddress(buyerId, checkoutSession.id, addressId);
        expect(session.groups[0]!.shippingMinor).toBe(fee);
        expect(group.shipping).toMatchObject({ freeOverMinor: limit, feeMinor: fee });
        expect(group.shippingItemsMinor).toBe(2000);
      }
    } finally {
      await setPrice(500n, 3000n);
    }
  });

  it('holdStock reserves stock atomically for 15 minutes', async () => {
    const session = await checkoutService.createSession(buyer1Id);
    const holdRes = await checkoutService.holdStock(buyer1Id, session.id);

    expect(holdRes.holdExpiresAt).toBeDefined();

    const stock = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stock.reserved).toBe(1);

    const reservation = await prisma.stockReservation.findFirst({
      where: { sessionId: session.id, status: 'held' },
    });
    expect(reservation).toBeDefined();
    expect(reservation?.qty).toBe(1);
  });

  it('second buyer cannot reserve stock when only 1 unit is on_hand and held by first buyer', async () => {
    const cart2 = await prisma.cart.create({
      data: {
        accountId: buyer2Id,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Checkout Test Product' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Test Seller Shop',
            },
          },
        },
      },
    });

    const session2 = await checkoutService.createSession(buyer2Id);

    // Buyer 2 attempting to hold stock must fail with 409 STOCK_UNAVAILABLE
    await expect(checkoutService.holdStock(buyer2Id, session2.id)).rejects.toThrowError(
      expect.objectContaining({ code: 'STOCK_UNAVAILABLE', status: 409 }),
    );

    await checkoutService.abandonSession(buyer2Id, session2.id);
    await prisma.cartItem.deleteMany({ where: { cartId: cart2.id } });
    await prisma.cart.delete({ where: { id: cart2.id } });
  });

  it('place replay returns the same order (idempotency, C3, C11)', async () => {
    const session1 = await checkoutService.createSession(buyer1Id);
    await checkoutService.setAddress(buyer1Id, session1.id, buyer1AddressId);
    await checkoutService.holdStock(buyer1Id, session1.id);

    const freshSession = await checkoutService.getSession(buyer1Id, session1.id);

    const idempotencyKey = `idem_${stamp}_test1`;
    const res1 = await checkoutService.placeOrder(buyer1Id, session1.id, idempotencyKey, {
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: freshSession.grandTotalMinor,
    });

    expect(res1.isReplay).toBe(false);
    expect(res1.order.orderNumber).toMatch(/^SN-\d{6}-[0-9A-Z]{6}$/);
    expect(res1.order.status).toBe('placed');

    const res2 = await checkoutService.placeOrder(buyer1Id, session1.id, idempotencyKey, {
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: freshSession.grandTotalMinor,
    });

    expect(res2.isReplay).toBe(true);
    expect(res2.order.id).toBe(res1.order.id);
    expect(res2.order.orderNumber).toBe(res1.order.orderNumber);
  });

  it('sale-price offer charges effective sale price, not list price (C1)', async () => {
    const buyer = await createTestBuyer('buyer_sale');

    const saleVariant = await prisma.variant.create({
      data: {
        productId,
        skuCode: s('SKU-SALE'),
        comboSignature: 'sale',
        status: 'active',
      },
    });

    const saleOffer = await prisma.offer.create({
      data: {
        variantId: saleVariant.id,
        sellerId,
        priceMinor: 5000n,
        salePriceMinor: 3500n,
        saleStartsAt: new Date(Date.now() - 3600 * 1000),
        saleEndsAt: new Date(Date.now() + 3600 * 1000),
        currency: 'USD',
        status: 'active',
        handlingDays: 3,
      },
    });

    const saleStock = await prisma.stock.create({
      data: {
        offerId: saleOffer.id,
        warehouseId,
        onHand: 5,
        reserved: 0,
      },
    });

    const saleCart = await prisma.cart.create({
      data: {
        accountId: buyer.buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId: saleOffer.id,
            variantId: saleVariant.id,
            sellerId,
            qty: 1,
            addedPriceMinor: 5000n, // added at list price
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Sale Product' },
              variantTitle: 'Default',
              sku: 'SKU-SALE',
              sellerName: 'Sale Seller',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer.buyerId);
    await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
    await checkoutService.holdStock(buyer.buyerId, session.id);

    const freshSession = await checkoutService.getSession(buyer.buyerId, session.id);
    expect(freshSession.itemsSubtotalMinor).toBe(3500);

    const res = await checkoutService.placeOrder(buyer.buyerId, session.id, `idem_sale_${stamp}`, {
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: freshSession.grandTotalMinor,
    });

    expect(res.isReplay).toBe(false);
    expect(res.order.itemsSubtotalMinor).toBe(3500);
    expect(res.order.subOrders[0]!.lines[0]!.unitPriceMinor).toBe(3500);
    expect(res.order.subOrders[0]!.handlingDays).toBe(3); // C4: offer handlingDays
    expect(res.order.grandTotalMinor).toBe(freshSession.grandTotalMinor);

    // Verify OL-1a lifecycle fields: ship_by, commission snapshot, payment_method_ref, actorType
    const dbSub = await prisma.subOrder.findUniqueOrThrow({
      where: { id: res.order.subOrders[0]!.id },
    });
    expect(dbSub.commissionBps).toBe(1000);
    expect(dbSub.commissionMinor).toBe(350n);
    const dbOrder = await prisma.order.findUniqueOrThrow({ where: { id: res.order.id } });
    expect(dbSub.shipBy?.getTime()).toBe(dbOrder.placedAt.getTime() + 3 * 86_400_000);

    const dbAuth = await prisma.paymentAuthorization.findUniqueOrThrow({
      where: { subOrderId: dbSub.id },
    });
    expect(dbAuth.paymentMethodRef).toBe('pm_card_visa');

    const placedEvent = await prisma.orderEvent.findFirstOrThrow({
      where: { orderId: res.order.id, type: 'placed' },
    });
    expect(placedEvent.actorType).toBe('buyer');
    expect(placedEvent.actorAccountId).toBe(buyer.buyerId);

    await prisma.cartItem.deleteMany({ where: { cartId: saleCart.id } });
    await prisma.cart.delete({ where: { id: saleCart.id } });
    await prisma.stockReservation.deleteMany({ where: { stockId: saleStock.id } });
    await prisma.stock.delete({ where: { id: saleStock.id } });
    await prisma.offer.delete({ where: { id: saleOffer.id } });
    await prisma.variant.delete({ where: { id: saleVariant.id } });
  });

  it('auto-accepts sub-order at placement when shop autoAcceptOrders is enabled (OL-D1)', async () => {
    const stamp = Date.now();
    const buyer = await createTestBuyer(`buyer_auto_${stamp}`);

    // Enable auto-accept on the seller's shop
    await prisma.shop.update({
      where: { sellerId },
      data: { autoAcceptOrders: true },
    });

    try {
      await prisma.stock.update({
        where: { id: stockId },
        data: { onHand: 5, reserved: 0 },
      });

      await prisma.cart.create({
        data: {
          accountId: buyer.buyerId,
          currency: 'USD',
          status: 'active',
          items: {
            create: {
              sellerId,
              offerId,
              variantId,
              qty: 1,
              addedPriceMinor: 2000n,
              currency: 'USD',
              snapshot: {
                productTitle: { en: 'Auto-Accept Test' },
                variantTitle: 'Default',
                sku: 'SKU-AUTO',
                sellerName: 'Auto Seller',
              },
            },
          },
        },
      });

      const session = await checkoutService.createSession(buyer.buyerId);
      await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
      await checkoutService.holdStock(buyer.buyerId, session.id);

      const freshSession = await checkoutService.getSession(buyer.buyerId, session.id);
      const placed = await checkoutService.placeOrder(
        buyer.buyerId,
        session.id,
        `idem_auto_${stamp}`,
        {
          paymentMethodRef: 'pm_card_auto',
          expectedGrandTotalMinor: freshSession.grandTotalMinor,
        },
      );

      // Sub-order should immediately be confirmed (OL-D1)
      const sub = placed.order.subOrders[0]!;
      expect(sub.status).toBe('confirmed');
      expect(sub.confirmedAt).toBeDefined();

      const dbSub = await prisma.subOrder.findUniqueOrThrow({ where: { id: sub.id } });
      expect(dbSub.status).toBe('confirmed');
      expect(dbSub.confirmedAt).not.toBeNull();

      const confEvent = await prisma.orderEvent.findFirstOrThrow({
        where: { orderId: placed.order.id, type: 'confirmed' },
      });
      expect(confEvent.actorType).toBe('system');
      expect(confEvent.subOrderId).toBe(sub.id);
    } finally {
      // Revert shop auto-accept setting
      await prisma.shop.update({
        where: { sellerId },
        data: { autoAcceptOrders: false },
      });
    }
  });

  it('handles sub-order when auto-accept is OFF -> pending, confirmedAt null, no confirmed event', async () => {
    const stamp = Date.now();
    const buyer = await createTestBuyer(`buyer_noauto_${stamp}`);

    await prisma.shop.update({
      where: { sellerId },
      data: { autoAcceptOrders: false },
    });

    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 5, reserved: 0 },
    });

    const cart = await prisma.cart.create({
      data: {
        accountId: buyer.buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            sellerId,
            offerId,
            variantId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'No Auto Accept' },
              variantTitle: 'Default',
              sku: 'SKU-NOAUTO',
              sellerName: 'No Auto Seller',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer.buyerId);
    await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
    await checkoutService.holdStock(buyer.buyerId, session.id);

    const freshSession = await checkoutService.getSession(buyer.buyerId, session.id);
    const placed = await checkoutService.placeOrder(
      buyer.buyerId,
      session.id,
      `idem_noauto_${stamp}`,
      {
        paymentMethodRef: 'pm_card_noauto',
        expectedGrandTotalMinor: freshSession.grandTotalMinor,
      },
    );

    const sub = placed.order.subOrders[0]!;
    expect(sub.status).toBe('pending');
    expect(sub.confirmedAt).toBeNull();

    const dbSub = await prisma.subOrder.findUniqueOrThrow({ where: { id: sub.id } });
    expect(dbSub.status).toBe('pending');
    expect(dbSub.confirmedAt).toBeNull();

    const confEvent = await prisma.orderEvent.findFirst({
      where: { orderId: placed.order.id, type: 'confirmed' },
    });
    expect(confEvent).toBeNull();

    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await prisma.cart.delete({ where: { id: cart.id } });
  });

  it('applies seller commission override of 500 bps on 1999 -> 100', async () => {
    const stamp = Date.now();
    const buyer = await createTestBuyer(`buyer_comm500_${stamp}`);

    await prisma.seller.update({
      where: { id: sellerId },
      data: { commissionOverrideBps: 500 },
    });

    await prisma.offer.update({
      where: { id: offerId },
      data: { priceMinor: 1999n },
    });
    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 5, reserved: 0 },
    });

    try {
      const cart = await prisma.cart.create({
        data: {
          accountId: buyer.buyerId,
          currency: 'USD',
          status: 'active',
          items: {
            create: {
              sellerId,
              offerId,
              variantId,
              qty: 1,
              addedPriceMinor: 1999n,
              currency: 'USD',
              snapshot: {
                productTitle: { en: 'Comm 500 Test' },
                variantTitle: 'Default',
                sku: 'SKU-500',
                sellerName: '500 Seller',
              },
            },
          },
        },
      });

      const session = await checkoutService.createSession(buyer.buyerId);
      await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
      await checkoutService.holdStock(buyer.buyerId, session.id);

      const freshSession = await checkoutService.getSession(buyer.buyerId, session.id);
      const placed = await checkoutService.placeOrder(
        buyer.buyerId,
        session.id,
        `idem_c500_${stamp}`,
        {
          paymentMethodRef: 'pm_card_500',
          expectedGrandTotalMinor: freshSession.grandTotalMinor,
        },
      );

      const dbSub = await prisma.subOrder.findUniqueOrThrow({
        where: { id: placed.order.subOrders[0]!.id },
      });
      expect(dbSub.commissionBps).toBe(500);
      expect(dbSub.commissionMinor).toBe(100n);

      await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
      await prisma.cart.delete({ where: { id: cart.id } });
    } finally {
      await prisma.seller.update({
        where: { id: sellerId },
        data: { commissionOverrideBps: null },
      });
      await prisma.offer.update({
        where: { id: offerId },
        data: { priceMinor: 2000n },
      });
    }
  });

  it('applies configured COMMISSION_DEFAULT_BPS when seller has no override (1999 -> bps 800, commission 160)', async () => {
    const stamp = Date.now();
    const buyer = await createTestBuyer(`buyer_comm_def_${stamp}`);

    const customEnv = { ...testEnv, COMMISSION_DEFAULT_BPS: 800 };
    const customCheckoutService = new CheckoutService(
      prisma as PrismaService,
      new ShippingPriceService(prisma as PrismaService),
      new TaxService(testEnv),
      paymentProvider,
      new AuditService(prisma as PrismaService),
      customEnv,
      redisService,
      new CouponService(prisma as PrismaService, new AuditService(prisma as PrismaService)),
    );

    await prisma.seller.update({
      where: { id: sellerId },
      data: { commissionOverrideBps: null },
    });

    await prisma.offer.update({
      where: { id: offerId },
      data: { priceMinor: 1999n },
    });
    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 5, reserved: 0 },
    });

    try {
      const cart = await prisma.cart.create({
        data: {
          accountId: buyer.buyerId,
          currency: 'USD',
          status: 'active',
          items: {
            create: {
              sellerId,
              offerId,
              variantId,
              qty: 1,
              addedPriceMinor: 1999n,
              currency: 'USD',
              snapshot: {
                productTitle: { en: 'Comm Default Test' },
                variantTitle: 'Default',
                sku: 'SKU-DEF',
                sellerName: 'Default Rate Seller',
              },
            },
          },
        },
      });

      const session = await customCheckoutService.createSession(buyer.buyerId);
      await customCheckoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
      await customCheckoutService.holdStock(buyer.buyerId, session.id);

      const freshSession = await customCheckoutService.getSession(buyer.buyerId, session.id);
      const placed = await customCheckoutService.placeOrder(
        buyer.buyerId,
        session.id,
        `idem_cdef_${stamp}`,
        {
          paymentMethodRef: 'pm_card_cdef',
          expectedGrandTotalMinor: freshSession.grandTotalMinor,
        },
      );

      const dbSub = await prisma.subOrder.findUniqueOrThrow({
        where: { id: placed.order.subOrders[0]!.id },
      });
      expect(dbSub.commissionBps).toBe(800);
      expect(dbSub.commissionMinor).toBe(160n);

      await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
      await prisma.cart.delete({ where: { id: cart.id } });
    } finally {
      await prisma.offer.update({
        where: { id: offerId },
        data: { priceMinor: 2000n },
      });
    }
  });

  it('applies seller commission override of 0 bps -> 0 (not default rate)', async () => {
    const stamp = Date.now();
    const buyer = await createTestBuyer(`buyer_comm0_${stamp}`);

    await prisma.seller.update({
      where: { id: sellerId },
      data: { commissionOverrideBps: 0 },
    });

    await prisma.offer.update({
      where: { id: offerId },
      data: { priceMinor: 1999n },
    });
    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 5, reserved: 0 },
    });

    try {
      const cart = await prisma.cart.create({
        data: {
          accountId: buyer.buyerId,
          currency: 'USD',
          status: 'active',
          items: {
            create: {
              sellerId,
              offerId,
              variantId,
              qty: 1,
              addedPriceMinor: 1999n,
              currency: 'USD',
              snapshot: {
                productTitle: { en: 'Comm 0 Test' },
                variantTitle: 'Default',
                sku: 'SKU-0',
                sellerName: '0 Seller',
              },
            },
          },
        },
      });

      const session = await checkoutService.createSession(buyer.buyerId);
      await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
      await checkoutService.holdStock(buyer.buyerId, session.id);

      const freshSession = await checkoutService.getSession(buyer.buyerId, session.id);
      const placed = await checkoutService.placeOrder(
        buyer.buyerId,
        session.id,
        `idem_c0_${stamp}`,
        {
          paymentMethodRef: 'pm_card_0',
          expectedGrandTotalMinor: freshSession.grandTotalMinor,
        },
      );

      const dbSub = await prisma.subOrder.findUniqueOrThrow({
        where: { id: placed.order.subOrders[0]!.id },
      });
      expect(dbSub.commissionBps).toBe(0);
      expect(dbSub.commissionMinor).toBe(0n);

      await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
      await prisma.cart.delete({ where: { id: cart.id } });
    } finally {
      await prisma.seller.update({
        where: { id: sellerId },
        data: { commissionOverrideBps: null },
      });
      await prisma.offer.update({
        where: { id: offerId },
        data: { priceMinor: 2000n },
      });
    }
  });

  it('handles two sellers in one order, one with an override -> each its own rate', async () => {
    const stamp = Date.now();
    const buyer = await createTestBuyer(`buyer_2sellers_${stamp}`);

    // Seller 1 override = 500 bps, price = 1999n
    await prisma.seller.update({
      where: { id: sellerId },
      data: { commissionOverrideBps: 500 },
    });
    await prisma.offer.update({
      where: { id: offerId },
      data: { priceMinor: 1999n },
    });
    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 5, reserved: 0 },
    });

    // Create Seller 2 with no override (null -> default 1000 bps)
    const seller2Account = await prisma.account.create({
      data: { email: s(`seller2_${stamp}@test.local`), plane: 'marketplace', status: 'active' },
    });
    const seller2 = await prisma.seller.create({
      data: {
        accountId: seller2Account.id,
        legalName: 'Seller Two LLC',
        type: 'business',
        country: 'US',
        status: 'approved',
        commissionOverrideBps: null,
        shop: { create: { slug: s(`shop2_${stamp}`), displayName: 'Shop 2' } },
      },
    });
    const wh2 = await prisma.warehouse.create({
      data: {
        sellerId: seller2.id,
        name: 'Warehouse 2',
        isDefault: true,
        address: {
          line1: '456 Second St',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
      },
    });
    const offer2 = await prisma.offer.create({
      data: {
        sellerId: seller2.id,
        variantId,
        priceMinor: 2000n,
        currency: 'USD',
        status: 'active',
        handlingDays: 2,
      },
    });
    const stock2 = await prisma.stock.create({
      data: {
        offerId: offer2.id,
        warehouseId: wh2.id,
        onHand: 10,
        reserved: 0,
      },
    });

    try {
      const cart = await prisma.cart.create({
        data: {
          accountId: buyer.buyerId,
          currency: 'USD',
          status: 'active',
          items: {
            create: [
              {
                sellerId,
                offerId,
                variantId,
                qty: 1,
                addedPriceMinor: 1999n,
                currency: 'USD',
                snapshot: {
                  productTitle: { en: 'Product Seller 1' },
                  variantTitle: 'Default',
                  sku: 'SKU-S1',
                  sellerName: 'Seller 1',
                },
              },
              {
                sellerId: seller2.id,
                offerId: offer2.id,
                variantId,
                qty: 1,
                addedPriceMinor: 2000n,
                currency: 'USD',
                snapshot: {
                  productTitle: { en: 'Product Seller 2' },
                  variantTitle: 'Default',
                  sku: 'SKU-S2',
                  sellerName: 'Seller 2',
                },
              },
            ],
          },
        },
      });

      const session = await checkoutService.createSession(buyer.buyerId);
      await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
      await checkoutService.holdStock(buyer.buyerId, session.id);

      const freshSession = await checkoutService.getSession(buyer.buyerId, session.id);
      const placed = await checkoutService.placeOrder(
        buyer.buyerId,
        session.id,
        `idem_2sel_${stamp}`,
        {
          paymentMethodRef: 'pm_card_2s',
          expectedGrandTotalMinor: freshSession.grandTotalMinor,
        },
      );

      expect(placed.order.subOrders).toHaveLength(2);
      const sub1 = placed.order.subOrders.find((s) => s.sellerId === sellerId)!;
      const sub2 = placed.order.subOrders.find((s) => s.sellerId === seller2.id)!;

      const dbSub1 = await prisma.subOrder.findUniqueOrThrow({ where: { id: sub1.id } });
      const dbSub2 = await prisma.subOrder.findUniqueOrThrow({ where: { id: sub2.id } });

      // Seller 1: override 500 bps on 1999 -> 100 minor units
      expect(dbSub1.commissionBps).toBe(500);
      expect(dbSub1.commissionMinor).toBe(100n);

      // Seller 2: default 1000 bps on 2000 -> 200 minor units
      expect(dbSub2.commissionBps).toBe(1000);
      expect(dbSub2.commissionMinor).toBe(200n);

      await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
      await prisma.cart.delete({ where: { id: cart.id } });
    } finally {
      await prisma.seller.update({
        where: { id: sellerId },
        data: { commissionOverrideBps: null },
      });
      await prisma.offer.update({
        where: { id: offerId },
        data: { priceMinor: 2000n },
      });
      await prisma.stockReservation.deleteMany({
        where: { stockId: stock2.id },
      });
      await prisma.stock.delete({ where: { id: stock2.id } });
      await prisma.offer.delete({ where: { id: offer2.id } });
      await prisma.warehouse.delete({ where: { id: wh2.id } });
      await prisma.shop.deleteMany({ where: { sellerId: seller2.id } });
      await prisma.seller.delete({ where: { id: seller2.id } });
      await prisma.account.delete({ where: { id: seller2Account.id } });
    }
  });

  it('ensures JSON of placeOrder AND getMyOrderByNumber contains no internal or sensitive fields', async () => {
    const stamp = Date.now();
    const buyer = await createTestBuyer(`buyer_json_${stamp}`);

    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 5, reserved: 0 },
    });

    const cart = await prisma.cart.create({
      data: {
        accountId: buyer.buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            sellerId,
            offerId,
            variantId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'JSON Leak Check' },
              variantTitle: 'Default',
              sku: 'SKU-JSON',
              sellerName: 'JSON Seller',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer.buyerId);
    await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
    await checkoutService.holdStock(buyer.buyerId, session.id);

    const freshSession = await checkoutService.getSession(buyer.buyerId, session.id);
    const placed = await checkoutService.placeOrder(
      buyer.buyerId,
      session.id,
      `idem_json_${stamp}`,
      {
        paymentMethodRef: 'pm_card_secret_123',
        expectedGrandTotalMinor: freshSession.grandTotalMinor,
      },
    );

    const orderDetail = await ordersService.getMyOrderByNumber(
      buyer.buyerId,
      placed.order.orderNumber,
    );

    const placeJson = JSON.stringify(placed.order);
    const getJson = JSON.stringify(orderDetail);

    const forbiddenTokens = [
      'commission',
      'bps',
      'code_hash',
      'codeHash',
      'code_encrypted',
      'codeEncrypted',
      'provider_ref',
      'providerRef',
      'payment_method_ref',
      'paymentMethodRef',
      'actor_account_id',
      'actorAccountId',
    ];

    for (const token of forbiddenTokens) {
      expect(placeJson).not.toContain(token);
      expect(getJson).not.toContain(token);
    }

    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await prisma.cart.delete({ where: { id: cart.id } });
  });

  it('concurrent same-key place serializes and returns identical order (C3, C12)', async () => {
    const buyer = await createTestBuyer('buyer_conc');

    // Restock 5 units
    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 5, reserved: 0 },
    });

    const cart = await prisma.cart.create({
      data: {
        accountId: buyer.buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Concurrent Place Test' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Concurrent Seller',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer.buyerId);
    await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
    await checkoutService.holdStock(buyer.buyerId, session.id);

    const freshSession = await checkoutService.getSession(buyer.buyerId, session.id);
    const concurrentKey = `idem_concurrent_${stamp}`;

    const [r1, r2, r3] = await Promise.all([
      checkoutService.placeOrder(buyer.buyerId, session.id, concurrentKey, {
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: freshSession.grandTotalMinor,
      }),
      checkoutService.placeOrder(buyer.buyerId, session.id, concurrentKey, {
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: freshSession.grandTotalMinor,
      }),
      checkoutService.placeOrder(buyer.buyerId, session.id, concurrentKey, {
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: freshSession.grandTotalMinor,
      }),
    ]);

    expect(r1.order.id).toBe(r2.order.id);
    expect(r2.order.id).toBe(r3.order.id);
    expect(r1.order.orderNumber).toBe(r2.order.orderNumber);

    const replayCounts = [r1.isReplay, r2.isReplay, r3.isReplay].filter(Boolean).length;
    expect(replayCounts).toBe(2);

    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await prisma.cart.delete({ where: { id: cart.id } });
  });

  it('hold expiring between check and commit rolls back with HOLD_EXPIRED (C2, C12)', async () => {
    const buyer = await createTestBuyer('buyer_exp');

    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 5, reserved: 0 },
    });

    const cart = await prisma.cart.create({
      data: {
        accountId: buyer.buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Hold Expire Test' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Expire Seller',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer.buyerId);
    await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
    await checkoutService.holdStock(buyer.buyerId, session.id);

    // Simulate hold expiring before commit
    await prisma.stockReservation.updateMany({
      where: { sessionId: session.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const freshSession = await checkoutService.getSession(buyer.buyerId, session.id);

    await expect(
      checkoutService.placeOrder(buyer.buyerId, session.id, `idem_exp_${stamp}`, {
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: freshSession.grandTotalMinor,
      }),
    ).rejects.toThrowError(expect.objectContaining({ code: 'HOLD_EXPIRED', status: 409 }));

    await checkoutService.abandonSession(buyer.buyerId, session.id);
    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await prisma.cart.delete({ where: { id: cart.id } });
  });

  it('failed placement transaction voids payment authorizations (C12)', async () => {
    const buyer = await createTestBuyer('buyer_void');

    const cart = await prisma.cart.create({
      data: {
        accountId: buyer.buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Void Test' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Void Seller',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer.buyerId);
    await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
    await checkoutService.holdStock(buyer.buyerId, session.id);

    const freshSession = await checkoutService.getSession(buyer.buyerId, session.id);

    const voidSpy = vi.spyOn(paymentProvider, 'void');
    const txSpy = vi
      .spyOn(prisma, '$transaction')
      // The first one is the card try (plan/55 FR-P3), the second one places the order.
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('Synthetic tx failure'));

    try {
      await checkoutService.placeOrder(buyer.buyerId, session.id, `idem_void_${stamp}`, {
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: freshSession.grandTotalMinor,
      });
      expect.unreachable('Should have failed transaction');
    } catch (err: unknown) {
      expect((err as Error).message).toBe('Synthetic tx failure');
    } finally {
      txSpy.mockRestore();
    }

    expect(voidSpy).toHaveBeenCalled();

    const orderCount = await prisma.order.count({
      where: { checkoutSessionId: session.id },
    });
    expect(orderCount).toBe(0);

    await checkoutService.abandonSession(buyer.buyerId, session.id);
    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await prisma.cart.delete({ where: { id: cart.id } });
  });

  it('offer paused or seller suspended returns 409 CART_BLOCKED with lineIds (C5)', async () => {
    const buyer = await createTestBuyer('buyer_pause');

    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 5, reserved: 0 },
    });

    const cart = await prisma.cart.create({
      data: {
        accountId: buyer.buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Paused Offer Test' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Paused Seller',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer.buyerId);
    await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);

    // Pause offer
    await prisma.offer.update({
      where: { id: offerId },
      data: { status: 'paused' },
    });

    try {
      await checkoutService.holdStock(buyer.buyerId, session.id);
      expect.unreachable('Should have failed on paused offer');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(AppError);
      const appErr = err as AppError;
      expect(appErr.code).toBe('CART_BLOCKED');
      expect(appErr.status).toBe(409);
      expect((appErr.extra as { lineIds: string[] }).lineIds).toBeDefined();
    }

    // Restore offer
    await prisma.offer.update({
      where: { id: offerId },
      data: { status: 'active' },
    });

    await checkoutService.abandonSession(buyer.buyerId, session.id);
    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await prisma.cart.delete({ where: { id: cart.id } });
  });

  it('cart lines are removed only for the purchased lines', async () => {
    const cart = await prisma.cart.findFirstOrThrow({
      where: { accountId: buyer1Id, status: 'active' },
    });

    const items = await prisma.cartItem.findMany({
      where: { cartId: cart.id, offerId },
    });
    expect(items).toHaveLength(0);
  });

  it('owner-only access: another buyer accessing session or order gets 404', async () => {
    const myOrders = await ordersService.listMyOrders(buyer1Id);
    expect(myOrders.data.length).toBeGreaterThan(0);
    const orderNumber = myOrders.data[0]!.orderNumber;

    const order = await ordersService.getMyOrderByNumber(buyer1Id, orderNumber);
    expect(order.orderNumber).toBe(orderNumber);

    await expect(ordersService.getMyOrderByNumber(buyer2Id, orderNumber)).rejects.toThrowError(
      expect.objectContaining({ code: 'ORDER_NOT_FOUND', status: 404 }),
    );
  });

  it('payment decline releases stock hold and keeps session open (402 PAYMENT_DECLINED)', async () => {
    const buyer = await createTestBuyer('buyer_decl');

    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 2, reserved: 0 },
    });

    const cart = await prisma.cart.create({
      data: {
        accountId: buyer.buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Decline Test' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Decline Seller',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer.buyerId);
    await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
    await checkoutService.holdStock(buyer.buyerId, session.id);

    const stockBefore = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stockBefore.reserved).toBe(1);

    const freshSession = await checkoutService.getSession(buyer.buyerId, session.id);
    const declineStartedAt = new Date();

    try {
      await checkoutService.placeOrder(buyer.buyerId, session.id, `idem_decl_${stamp}`, {
        paymentMethodRef: 'pm_card_chargeDeclined',
        expectedGrandTotalMinor: freshSession.grandTotalMinor,
      });
      expect.unreachable('Should have thrown PAYMENT_DECLINED');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(AppError);
      const appErr = err as AppError;
      expect(appErr.code).toBe('PAYMENT_DECLINED');
      expect(appErr.status).toBe(402);
      expect((appErr.extra as { declineCode: string }).declineCode).toBe('card_declined');
    }

    const stockAfter = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stockAfter.reserved).toBe(0);

    // The released unit is announced, so an open product page refreshes (plan/15 section 1).
    const released = await prisma.inventoryOutbox.findMany({
      where: {
        aggregateId: stockId,
        eventType: 'stock.updated',
        createdAt: { gte: declineStartedAt },
        payload: { path: ['reason'], equals: 'checkout_released' },
      },
    });
    expect(released).toHaveLength(1);

    const sessionAfter = await checkoutService.getSession(buyer.buyerId, session.id);
    expect(sessionAfter.status).toBe('open');

    await checkoutService.abandonSession(buyer.buyerId, session.id);
    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await prisma.cart.delete({ where: { id: cart.id } });
  });

  it('total change throws 409 TOTAL_CHANGED with fresh session', async () => {
    const buyer = await createTestBuyer('buyer_chg');

    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 2, reserved: 0 },
    });

    const cart = await prisma.cart.create({
      data: {
        accountId: buyer.buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Total Change Test' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Change Seller',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer.buyerId);
    await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
    await checkoutService.holdStock(buyer.buyerId, session.id);

    try {
      await checkoutService.placeOrder(buyer.buyerId, session.id, `idem_tot_${stamp}`, {
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: 100, // mismatch
      });
      expect.unreachable('Should have thrown TOTAL_CHANGED');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(AppError);
      const appErr = err as AppError;
      expect(appErr.code).toBe('TOTAL_CHANGED');
      expect(appErr.status).toBe(409);
      expect((appErr.extra as { session: unknown }).session).toBeDefined();
    }

    await checkoutService.abandonSession(buyer.buyerId, session.id);
    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await prisma.cart.delete({ where: { id: cart.id } });
  });

  it('a shipping price change before Place gives TOTAL_CHANGED, and a placed order never changes', async () => {
    const buyer = await createTestBuyer('buyer_shipchg');
    await prisma.stock.update({ where: { id: stockId }, data: { onHand: 2, reserved: 0 } });
    const cart = await prisma.cart.create({
      data: {
        accountId: buyer.buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Shipping Change Test' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Shipping Seller',
            },
          },
        },
      },
    });

    try {
      const created = await checkoutService.createSession(buyer.buyerId);
      await checkoutService.setAddress(buyer.buyerId, created.id, buyer.addressId);
      await checkoutService.holdStock(buyer.buyerId, created.id);
      const held = await checkoutService.getSession(buyer.buyerId, created.id);
      expect(held.grandTotalMinor).toBe(2706); // 2000 + 500 shipping + 206 tax

      await setPrice(700n, 3000n);
      const place = (key: string, expectedGrandTotalMinor: number) =>
        checkoutService.placeOrder(buyer.buyerId, created.id, `${key}_${stamp}`, {
          paymentMethodRef: 'pm_card_visa',
          expectedGrandTotalMinor,
        });

      const err = await place('idem_ship_old', held.grandTotalMinor).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AppError);
      // Tax is on items + shipping: 8.25% of 2700 = 223
      expect(err).toMatchObject({
        code: 'TOTAL_CHANGED',
        status: 409,
        extra: {
          session: {
            shippingTotalMinor: 700,
            taxTotalMinor: 223,
            grandTotalMinor: 2923,
            groups: [{ shippingMinor: 700, taxMinor: 223, totalMinor: 2923 }],
          },
        },
      });
      expect(await prisma.order.count({ where: { accountId: buyer.buyerId } })).toBe(0);

      // plan/50 SH-T10: a zone switched off at the last moment blocks placement, with no order.
      await setDelivers(false);
      const refused = await place('idem_ship_closed', 2923).catch((e: unknown) => e);
      expect(refused).toMatchObject({
        code: 'ZONE_NOT_SERVED',
        status: 409,
        extra: {
          lineIds: created.lines.map((l) => l.id),
          session: { groups: [{ delivers: false, shippingMinor: 0, deliverBy: null }] },
        },
      });
      expect(await prisma.order.count({ where: { accountId: buyer.buyerId } })).toBe(0);
      await setDelivers(true);

      const placed = await place('idem_ship_new', 2923);
      expect(placed.order.shippingTotalMinor).toBe(700);
      const rest = await prisma.shippingZone.findFirstOrThrow({ where: { isRest: true } });
      expect(
        await prisma.subOrder.findFirstOrThrow({ where: { orderId: placed.order.id } }),
      ).toMatchObject({
        zoneId: rest.id,
        zoneName: rest.name,
        way: 'own_staff',
        weightG: 500, // no weight on the variant: the default one
        daysMin: rest.daysMin,
        daysMax: rest.daysMax,
      });
      expect(placed.order.subOrders[0]?.deliverBy).toBe(
        deliverByDate(
          new Date(placed.order.placedAt),
          placed.order.subOrders[0]?.handlingDays ?? 0,
          rest.daysMax,
        ),
      );

      await setPrice(900n, null);
      const later = await ordersService.getMyOrderByNumber(buyer.buyerId, placed.order.orderNumber);
      expect(later.shippingTotalMinor).toBe(700);
      expect(later.grandTotalMinor).toBe(2923);
    } finally {
      await setPrice(500n, 3000n);
      await setDelivers(true);
      await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
      await prisma.cart.delete({ where: { id: cart.id } });
    }
  });

  it('charges the shipping price once per seller', async () => {
    const buyer = await createTestBuyer('buyer_2fees');
    const account = await prisma.account.create({
      data: { email: s('seller-2fees@test.local'), plane: 'marketplace' },
    });
    const other = await prisma.seller.create({
      data: {
        accountId: account.id,
        legalName: s('Seller 2 Fees'),
        country: 'US',
        status: 'approved',
        shop: { create: { slug: s('shop-2fees'), displayName: 'Shop 2 Fees' } },
      },
    });
    const otherOffer = await prisma.offer.create({
      data: {
        sellerId: other.id,
        variantId,
        priceMinor: 2000n,
        currency: 'USD',
        status: 'active',
      },
    });
    const line = (lineSellerId: string, lineOfferId: string) => ({
      sellerId: lineSellerId,
      offerId: lineOfferId,
      variantId,
      qty: 1,
      unitPriceMinor: 2000n,
      cartItemId: randomUUID(),
      productId,
      titleSnapshot: 'Two Fees',
      sellerNameSnapshot: 'Seller',
    });
    const session = await prisma.checkoutSession.create({
      data: {
        accountId: buyer.buyerId,
        status: 'open',
        expiresAt: new Date(Date.now() + 600_000),
        lines: { create: [line(sellerId, offerId), line(other.id, otherOffer.id)] },
      },
    });

    const view = await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
    // 4000 of items is above the 3000 free-over amount, but no single parcel is.
    expect(view.groups.map((g) => g.shippingMinor)).toEqual([500, 500]);
    expect(view.shippingTotalMinor).toBe(1000);

    await prisma.checkoutSession.delete({ where: { id: session.id } });
    await prisma.offer.delete({ where: { id: otherOffer.id } });
    await prisma.shop.deleteMany({ where: { sellerId: other.id } });
    await prisma.seller.delete({ where: { id: other.id } });
    await prisma.account.delete({ where: { id: account.id } });
  });

  it('hold expiry via the sweeper releases reservations', async () => {
    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 5, reserved: 2 },
    });

    const session = await prisma.checkoutSession.create({
      data: {
        accountId: buyer2Id,
        status: 'open',
        expiresAt: new Date(Date.now() - 1000),
        holdExpiresAt: new Date(Date.now() - 1000),
      },
    });

    const reservation = await prisma.stockReservation.create({
      data: {
        sessionId: session.id,
        stockId,
        offerId,
        qty: 2,
        status: 'held',
        expiresAt: new Date(Date.now() - 1000),
      },
    });

    const result = await sweepCheckoutHolds({
      prisma,
      now: new Date(),
    });

    expect(result.releasedReservations).toBeGreaterThanOrEqual(1);

    const stock = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stock.reserved).toBe(0);

    const updatedRes = await prisma.stockReservation.findUniqueOrThrow({
      where: { id: reservation.id },
    });
    expect(updatedRes.status).toBe('released');

    const updatedSession = await prisma.checkoutSession.findUniqueOrThrow({
      where: { id: session.id },
    });
    expect(updatedSession.status).toBe('expired');

    await prisma.stockReservation.delete({ where: { id: reservation.id } });
    await prisma.checkoutSession.delete({ where: { id: session.id } });
  });

  it('multi-tab placing same session with different idempotency keys returns existing order (D2)', async () => {
    const buyer = await createTestBuyer('buyer_tabs');

    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 10, reserved: 0 },
    });

    const cart = await prisma.cart.create({
      data: {
        accountId: buyer.buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Multi-Tab Test' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Tab Seller',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer.buyerId);
    await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
    await checkoutService.holdStock(buyer.buyerId, session.id);

    const freshSession = await checkoutService.getSession(buyer.buyerId, session.id);

    // Concurrent place with two distinct keys (e.g. Tab A and Tab B)
    const keyTabA = `idem_tabA_${stamp}`;
    const keyTabB = `idem_tabB_${stamp}`;

    const [resA, resB] = await Promise.all([
      checkoutService.placeOrder(buyer.buyerId, session.id, keyTabA, {
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: freshSession.grandTotalMinor,
      }),
      checkoutService.placeOrder(buyer.buyerId, session.id, keyTabB, {
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: freshSession.grandTotalMinor,
      }),
    ]);

    expect(resA.order.orderNumber).toBe(resB.order.orderNumber);
    // One was the original creator, the other was a replay
    const replays = [resA.isReplay, resB.isReplay];
    expect(replays).toContain(true);
    expect(replays).toContain(false);

    // Stock decremented exactly by 1, not 2
    const stock = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stock.onHand).toBe(9);
    expect(stock.reserved).toBe(0);

    // Subsequent call after placement from a third tab with yet another key also gets replay (D2)
    const keyTabC = `idem_tabC_${stamp}`;
    const resC = await checkoutService.placeOrder(buyer.buyerId, session.id, keyTabC, {
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: freshSession.grandTotalMinor,
    });
    expect(resC.isReplay).toBe(true);
    expect(resC.order.orderNumber).toBe(resA.order.orderNumber);

    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await prisma.cart.delete({ where: { id: cart.id } });
  });

  it('redis lock waiter retries and acquires when winner releases lock without order (D3)', async () => {
    const buyer = await createTestBuyer('buyer_lock');

    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 10, reserved: 0 },
    });

    const cart = await prisma.cart.create({
      data: {
        accountId: buyer.buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Lock Retry Test' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Lock Seller',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer.buyerId);
    await checkoutService.setAddress(buyer.buyerId, session.id, buyer.addressId);
    await checkoutService.holdStock(buyer.buyerId, session.id);

    const freshSession = await checkoutService.getSession(buyer.buyerId, session.id);
    const key = `idem_lock_${stamp}`;

    // Simulate lock acquired by a failed process
    const lockKey = `checkout:place:${buyer.buyerId}:${key}`;
    await redisService.client.set(lockKey, 'pending', 'EX', 60, 'NX');

    // Release lock after 300ms so the waiter's loop can acquire it on retry
    setTimeout(async () => {
      await redisService.client.del(lockKey);
    }, 300);

    const res = await checkoutService.placeOrder(buyer.buyerId, session.id, key, {
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: freshSession.grandTotalMinor,
    });

    expect(res.isReplay).toBe(false);
    expect(res.order.orderNumber).toBeDefined();

    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await prisma.cart.delete({ where: { id: cart.id } });
  });

  it('cash on delivery: no hold, never unverified, blocked or over the limit, stock once', async () => {
    const { buyerId, addressId } = await createTestBuyer('cod');
    await prisma.stock.update({ where: { id: stockId }, data: { onHand: 10, reserved: 0 } });
    const cart = await prisma.cart.create({
      data: {
        accountId: buyerId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'COD Test' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'COD Seller',
            },
          },
        },
      },
    });
    const { id } = await checkoutService.createSession(buyerId);
    await checkoutService.setAddress(buyerId, id, addressId);
    await checkoutService.holdStock(buyerId, id);
    const view = () => checkoutService.getSession(buyerId, id);
    const total = (await view()).grandTotalMinor;
    const key = `idem_cod_${stamp}`;
    const place = () =>
      checkoutService.placeOrder(buyerId, id, key, {
        paymentMethodType: 'cod',
        expectedGrandTotalMinor: total,
      });
    const authorize = vi.spyOn(paymentProvider, 'authorize');

    expect((await view()).cod).toBe('email_unverified');
    await expect(place()).rejects.toMatchObject({
      code: 'COD_NOT_AVAILABLE',
      extra: { cod: 'email_unverified' },
    });

    await prisma.account.update({ where: { id: buyerId }, data: { emailVerifiedAt: new Date() } });
    const others = await prisma.subOrder.findMany({ take: 2, select: { id: true } });
    expect(others).toHaveLength(2);
    await prisma.codUnpaid.createMany({
      data: others.map((o) => ({
        subOrderId: o.id,
        accountId: buyerId,
        reason: 'refused' as const,
      })),
      skipDuplicates: true,
    });
    expect((await view()).cod).toBe('blocked');
    await expect(place()).rejects.toMatchObject({ extra: { cod: 'blocked' } });
    await prisma.codUnpaid.deleteMany({ where: { accountId: buyerId } });

    // Over the cash limit: refused; a total equal to the limit is allowed.
    try {
      testEnv.COD_MAX_ORDER_MINOR = Number(total) - 1;
      expect((await view()).cod).toBe('over_limit');
      await expect(place()).rejects.toMatchObject({
        code: 'COD_NOT_AVAILABLE',
        extra: { cod: 'over_limit' },
      });
      testEnv.COD_MAX_ORDER_MINOR = Number(total);
      expect((await view()).cod).toBe('available');
    } finally {
      delete testEnv.COD_MAX_ORDER_MINOR;
    }

    // The stock is still held, so the same session can go on.
    expect((await view()).cod).toBe('available');
    const { order, isReplay } = await place();
    expect(isReplay).toBe(false);
    expect(order.paymentMethodType).toBe('cod');
    expect((await place()).isReplay).toBe(true);

    // The same key sent again with card returns the cash order and takes no hold.
    const asCard = await checkoutService.placeOrder(buyerId, id, key, {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: total,
    });
    expect(asCard.isReplay).toBe(true);
    expect(asCard.order.id).toBe(order.id);
    expect(asCard.order.paymentMethodType).toBe('cod');
    expect(authorize).not.toHaveBeenCalled();
    authorize.mockRestore();
    const subIds = order.subOrders.map((x) => x.id);
    expect(await prisma.paymentAuthorization.count({ where: { subOrderId: { in: subIds } } })).toBe(
      0,
    );
    expect((await prisma.stock.findUniqueOrThrow({ where: { id: stockId } })).onHand).toBe(9);
    const outbox = await prisma.orderOutbox.findFirstOrThrow({ where: { aggregateId: order.id } });
    expect(outbox.payload).toMatchObject({
      paymentMethodType: 'cod',
      parcels: [{ totalMinor: total }],
    });
    await prisma.cart.deleteMany({ where: { id: cart.id } });
  });

  it('two holds with the same two items in opposite order never deadlock (OL-3)', async () => {
    await prisma.stock.update({ where: { id: stockId }, data: { onHand: 100, reserved: 0 } });
    const variantB = await prisma.variant.create({
      data: { productId, skuCode: s('SKU-OL3'), comboSignature: s('ol3'), status: 'active' },
    });
    const offerB = await prisma.offer.create({
      data: {
        variantId: variantB.id,
        sellerId,
        priceMinor: 1500n,
        currency: 'USD',
        status: 'active',
        handlingDays: 2,
      },
    });
    const stockB = await prisma.stock.create({
      data: { offerId: offerB.id, warehouseId, onHand: 100, reserved: 0 },
    });
    const item = (o: string, v: string) => ({
      offerId: o,
      variantId: v,
      sellerId,
      qty: 1,
      addedPriceMinor: 2000n,
      currency: 'USD',
      snapshot: {
        productTitle: { en: 'Checkout Test Product' },
        variantTitle: 'Default',
        sku: 'SKU-OL3',
        sellerName: 'Test Seller Shop',
      },
    });

    const buyers = [await createTestBuyer('ol3_a'), await createTestBuyer('ol3_b')];
    const sessions: string[] = [];
    const carts: string[] = [];
    for (const [i, b] of buyers.entries()) {
      const cart = await prisma.cart.create({
        data: { accountId: b.buyerId, currency: 'USD', status: 'active' },
      });
      carts.push(cart.id);
      // Buyer A adds A then B; buyer B adds B then A.
      const order =
        i === 0
          ? [item(offerId, variantId), item(offerB.id, variantB.id)]
          : [item(offerB.id, variantB.id), item(offerId, variantId)];
      for (const it of order) await prisma.cartItem.create({ data: { cartId: cart.id, ...it } });
      sessions.push((await checkoutService.createSession(b.buyerId)).id);
    }

    for (let round = 0; round < 8; round++) {
      const results = await Promise.allSettled(
        buyers.map((b, i) => checkoutService.holdStock(b.buyerId, sessions[i] ?? '')),
      );
      expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
    }
    for (const id of [stockId, stockB.id]) {
      expect((await prisma.stock.findUniqueOrThrow({ where: { id } })).reserved).toBe(2);
    }

    for (const [i, b] of buyers.entries()) {
      await checkoutService.abandonSession(b.buyerId, sessions[i] ?? '');
    }
    for (const id of [stockId, stockB.id]) {
      expect((await prisma.stock.findUniqueOrThrow({ where: { id } })).reserved).toBe(0);
    }
    await prisma.cart.deleteMany({ where: { id: { in: carts } } });
  });
});

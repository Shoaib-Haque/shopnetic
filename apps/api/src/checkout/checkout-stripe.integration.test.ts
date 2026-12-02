import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import {
  createPaymentProvider,
  FakePaymentProvider,
  requestPickup,
  requestRefund,
  StripePaymentProvider,
  type StripeClient,
} from '@shopnetic/payments';
import { sweepCheckoutHolds } from '../../../workers/src/checkout/checkout-hold-sweeper.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { CheckoutService } from './checkout.service.js';
import { CouponService } from '../coupons/coupon.service.js';
import { AddressService } from '../identity/address.service.js';
import { AppError } from '../common/app-error.js';
import { RedisService } from '../redis/redis.service.js';
import type { ApiEnv } from '../config/env.js';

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

describe.skipIf(!hasDb)('Checkout Stripe S1 flows & provider routing (integration)', () => {
  let prisma: PrismaClient;
  let checkoutService: CheckoutService;
  let addressService: AddressService;
  let paymentProvider: FakePaymentProvider;
  let redisService: RedisService;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-s1-${stamp}-${x}`;

  let seller1Id: string;
  let seller2Id: string;
  let wh1Id: string;
  let wh2Id: string;
  let offer1Id: string;
  let offer2Id: string;
  let buyerId: string;
  let staffId: string;
  let addressId: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    await prisma.$connect();
    const pr = prisma as PrismaService;

    redisService = new RedisService(testEnv);
    await redisService.onModuleInit();

    paymentProvider = new FakePaymentProvider();
    const audit = new AuditService(pr);
    const shippingPrices = new ShippingPriceService(pr, audit);
    const tax = new TaxService(testEnv);
    const coupons = new CouponService(pr, audit);

    checkoutService = new CheckoutService(
      pr,
      shippingPrices,
      tax,
      paymentProvider,
      audit,
      testEnv,
      redisService,
      coupons,
    );
    addressService = new AddressService(pr, audit);

    const sellerAcc1 = await prisma.account.create({
      data: { email: s('sel1@test.local'), plane: 'marketplace' },
    });
    const sellerAcc2 = await prisma.account.create({
      data: { email: s('sel2@test.local'), plane: 'marketplace' },
    });
    const buyerAcc = await prisma.account.create({
      data: { email: s('buyer@test.local'), plane: 'marketplace', emailVerifiedAt: new Date() },
    });
    const staffAcc = await prisma.account.create({
      data: { email: s('staff@test.local'), plane: 'staff' },
    });
    buyerId = buyerAcc.id;
    staffId = staffAcc.id;

    const sel1 = await prisma.seller.create({
      data: {
        accountId: sellerAcc1.id,
        legalName: 'Seller One LLC',
        country: 'US',
        status: 'approved',
        shop: { create: { slug: s('shop1'), displayName: 'Shop One' } },
      },
    });
    const sel2 = await prisma.seller.create({
      data: {
        accountId: sellerAcc2.id,
        legalName: 'Seller Two LLC',
        country: 'US',
        status: 'approved',
        shop: { create: { slug: s('shop2'), displayName: 'Shop Two' } },
      },
    });
    seller1Id = sel1.id;
    seller2Id = sel2.id;

    const wh1 = await prisma.warehouse.create({
      data: {
        sellerId: seller1Id,
        name: s('WH1'),
        isDefault: true,
        address: { line1: '100 Main', city: 'LA', state: 'CA', postalCode: '90001', country: 'US' },
      },
    });
    const wh2 = await prisma.warehouse.create({
      data: {
        sellerId: seller2Id,
        name: s('WH2'),
        isDefault: true,
        address: {
          line1: '200 Main',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
      },
    });
    wh1Id = wh1.id;
    wh2Id = wh2.id;

    const cat = await prisma.category.findFirstOrThrow();
    const brand = await prisma.brand.findFirstOrThrow();
    const prod = await prisma.product.create({
      data: {
        slug: s('prod'),
        titleI18n: { en: 'S1 Product' },
        categoryId: cat.id,
        brandId: brand.id,
        status: 'active',
      },
    });
    const v1 = await prisma.variant.create({
      data: { productId: prod.id, skuCode: s('sku1'), status: 'active', comboSignature: s('sig1') },
    });
    const v2 = await prisma.variant.create({
      data: { productId: prod.id, skuCode: s('sku2'), status: 'active', comboSignature: s('sig2') },
    });
    const o1 = await prisma.offer.create({
      data: {
        sellerId: seller1Id,
        variantId: v1.id,
        priceMinor: 2000n,
        currency: 'USD',
        status: 'active',
      },
    });
    const o2 = await prisma.offer.create({
      data: {
        sellerId: seller2Id,
        variantId: v2.id,
        priceMinor: 3000n,
        currency: 'USD',
        status: 'active',
      },
    });
    offer1Id = o1.id;
    offer2Id = o2.id;

    await prisma.stock.create({
      data: { offerId: offer1Id, warehouseId: wh1Id, onHand: 20, reserved: 0 },
    });
    await prisma.stock.create({
      data: { offerId: offer2Id, warehouseId: wh2Id, onHand: 20, reserved: 0 },
    });

    const addr = await addressService.create(buyerId, {
      fullName: 'Buyer Test',
      line1: '100 Main St',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
      isDefault: true,
    });
    addressId = addr.id;
  });

  afterAll(async () => {
    await redisService.onModuleDestroy();
    await prisma.$disconnect();
  });

  async function setupTwoSellerSession() {
    await prisma.cart.deleteMany({ where: { accountId: buyerId } });
    const cart = await prisma.cart.create({
      data: { accountId: buyerId, status: 'active', currency: 'USD' },
    });
    await prisma.cartItem.createMany({
      data: [
        {
          cartId: cart.id,
          offerId: offer1Id,
          sellerId: seller1Id,
          variantId: (await prisma.offer.findUniqueOrThrow({ where: { id: offer1Id } })).variantId,
          qty: 1,
          currency: 'USD',
          addedPriceMinor: 2000n,
          snapshot: { productTitle: { en: 'Item 1' }, sellerName: 'Shop One' },
        },
        {
          cartId: cart.id,
          offerId: offer2Id,
          sellerId: seller2Id,
          variantId: (await prisma.offer.findUniqueOrThrow({ where: { id: offer2Id } })).variantId,
          qty: 1,
          currency: 'USD',
          addedPriceMinor: 3000n,
          snapshot: { productTitle: { en: 'Item 2' }, sellerName: 'Shop Two' },
        },
      ],
    });
    const sess = await checkoutService.createSession(buyerId);
    const withAddr = await checkoutService.setAddress(buyerId, sess.id, addressId);
    await checkoutService.holdStock(buyerId, withAddr.id);
    return checkoutService.getSession(buyerId, withAddr.id);
  }

  it('voids earlier hold and releases stock when second parcel declines', async () => {
    const sess = await setupTwoSellerSession();
    const origAuth = paymentProvider.authorize.bind(paymentProvider);
    let callIdx = 0;
    const authSpy = vi.spyOn(paymentProvider, 'authorize').mockImplementation(async (params) => {
      callIdx++;
      if (callIdx === 2) {
        return { status: 'declined', declineCode: 'insufficient_funds' };
      }
      return origAuth(params);
    });

    await expect(
      checkoutService.placeOrder(buyerId, sess.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: sess.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_DECLINED' });

    authSpy.mockRestore();

    expect(paymentProvider.voidedRefs.size).toBeGreaterThan(0);
    const reservations = await prisma.stockReservation.findMany({ where: { sessionId: sess.id } });
    expect(reservations.every((r) => r.status === 'released')).toBe(true);
    const authRows = await prisma.checkoutAuthorization.findMany({ where: { sessionId: sess.id } });
    expect(authRows.some((r) => r.status === 'declined')).toBe(true);
    expect(authRows.some((r) => r.status === 'cancelled')).toBe(true);
  });

  it('returns 402 PAYMENT_ACTION_REQUIRED on 3DS, reuses same holds on retry, and places once', async () => {
    const sess = await setupTwoSellerSession();
    const idem = randomUUID();

    let errCaught: AppError | null = null;
    try {
      await checkoutService.placeOrder(buyerId, sess.id, idem, {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_card_authenticationRequired',
        expectedGrandTotalMinor: sess.grandTotalMinor,
      });
    } catch (e) {
      errCaught = e as AppError;
    }
    expect(errCaught?.code).toBe('PAYMENT_ACTION_REQUIRED');

    // Order must NOT be placed yet
    const ordersBefore = await prisma.order.count({ where: { checkoutSessionId: sess.id } });
    expect(ordersBefore).toBe(0);

    const beforeAuths = await prisma.checkoutAuthorization.findMany({
      where: { sessionId: sess.id },
    });
    expect(beforeAuths.length).toBe(2);
    expect(beforeAuths.every((a) => a.status === 'requires_action')).toBe(true);

    // Retry with same idempotencyKey -> getAuthorization reuses the exact same holds
    const getAuthSpy = vi.spyOn(paymentProvider, 'getAuthorization');
    const placed = await checkoutService.placeOrder(buyerId, sess.id, idem, {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_card_authenticationRequired',
      expectedGrandTotalMinor: sess.grandTotalMinor,
    });
    expect(placed.order.orderNumber).toBeTruthy();
    expect(getAuthSpy).toHaveBeenCalledTimes(2);
    getAuthSpy.mockRestore();

    const afterAuths = await prisma.checkoutAuthorization.findMany({
      where: { sessionId: sess.id },
    });
    expect(afterAuths.every((a) => a.status === 'used')).toBe(true);

    // Check hold amount = parcel total (SP-T36)
    const dbAuths = await prisma.paymentAuthorization.findMany({
      where: { subOrderId: { in: placed.order.subOrders.map((so) => so.id) } },
    });
    for (const sub of placed.order.subOrders) {
      const a = dbAuths.find((x) => x.subOrderId === sub.id);
      expect(a?.amountMinor).toBe(BigInt(sub.totalMinor));
    }
  });

  it('cancels old hold when amount changes between attempts', async () => {
    const sess = await setupTwoSellerSession();
    const idem = randomUUID();

    await expect(
      checkoutService.placeOrder(buyerId, sess.id, idem, {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_card_authenticationRequired',
        expectedGrandTotalMinor: sess.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_ACTION_REQUIRED' });

    const beforeAuths = await prisma.checkoutAuthorization.findMany({
      where: { sessionId: sess.id },
    });
    const oldRefs = beforeAuths.map((a) => a.providerRef);

    // Change offer1 price -> triggers TOTAL_CHANGED and new amount on next place
    await prisma.offer.update({ where: { id: offer1Id }, data: { priceMinor: 2500n } });

    let changedErr: AppError | null = null;
    try {
      await checkoutService.placeOrder(buyerId, sess.id, idem, {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_card_authenticationRequired',
        expectedGrandTotalMinor: sess.grandTotalMinor,
      });
    } catch (e) {
      changedErr = e as AppError;
    }
    expect(changedErr?.code).toBe('TOTAL_CHANGED');

    const updatedSess = await checkoutService.getSession(buyerId, sess.id);
    const placed = await checkoutService.placeOrder(buyerId, sess.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: updatedSess.grandTotalMinor,
    });
    expect(placed.order.orderNumber).toBeTruthy();
    expect(oldRefs.every((r) => paymentProvider.voidedRefs.has(r))).toBe(true);

    // Restore offer1 price
    await prisma.offer.update({ where: { id: offer1Id }, data: { priceMinor: 2000n } });
  });

  it('routes capture & refund by authorization provider and posts balanced card_fee journal once', async () => {
    const sess = await setupTwoSellerSession();
    const placed = await checkoutService.placeOrder(buyerId, sess.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: sess.grandTotalMinor,
    });

    const sub = placed.order.subOrders[0]!;
    await prisma.subOrder.update({ where: { id: sub.id }, data: { status: 'packed' } });
    await prisma.parcel.create({
      data: {
        subOrderId: sub.id,
        parcelCode: `P-${randomUUID().slice(0, 5).toUpperCase()}`,
        assignedTo: staffId,
        assignedAt: new Date(),
      },
    });

    // Build a registry with primary='stripe' (dummy test key) and override fake.capture to emit a fee
    const registry = createPaymentProvider('stripe', {
      stripeSecretKey: 'sk_test_dummy_for_routing',
      nodeEnv: 'test',
    });
    const fakeInRegistry = registry.for('fake');
    const captureSpy = vi.spyOn(fakeInRegistry, 'capture').mockResolvedValueOnce({
      status: 'succeeded',
      providerRef: `fake_cap_${randomUUID().slice(0, 8)}`,
      chargeRef: `ch_fake_${randomUUID().slice(0, 8)}`,
      feeMinor: 108n,
    });
    const refundSpy = vi.spyOn(fakeInRegistry, 'refund');

    const parcelRow = await prisma.parcel.findUniqueOrThrow({ where: { subOrderId: sub.id } });
    const ctx = {
      prisma,
      provider: registry.defaultProvider(), // stripe!
      providers: registry,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    };

    const pickupRes = await requestPickup(ctx, sub.id, {
      staffAccountId: staffId,
      parcelCode: parcelRow.parcelCode ?? '',
    });
    expect(pickupRes.status).toBe('succeeded');
    expect(captureSpy).toHaveBeenCalledTimes(1);

    const capRow = await prisma.paymentCapture.findUniqueOrThrow({ where: { subOrderId: sub.id } });
    expect(capRow.feeMinor).toBe(108n);
    expect(capRow.chargeRef).toMatch(/^ch_fake_/);

    const feeJournals = await prisma.ledgerJournal.findMany({
      where: { type: 'card_fee', refType: 'capture', refId: capRow.id },
      include: { entries: { include: { account: true } } },
    });
    expect(feeJournals.length).toBe(1);
    const entries = feeJournals[0]!.entries;
    const dr = entries.reduce((sum, e) => sum + e.debitMinor, 0n);
    const cr = entries.reduce((sum, e) => sum + e.creditMinor, 0n);
    expect(dr).toBe(108n);
    expect(cr).toBe(108n);
    expect(
      entries.some((e) => e.account.code === 'card_fee_expense' && e.debitMinor === 108n),
    ).toBe(true);
    expect(
      entries.some((e) => e.account.code === 'gateway_clearing' && e.creditMinor === 108n),
    ).toBe(true);

    // Refund also routes to fake (the authorization's provider) and uses chargeRef
    const refundRes = await requestRefund(ctx, sub.id, 'full', {
      type: 'staff',
      accountId: staffId,
    });
    expect(refundRes.status).toBe('succeeded');
    expect(refundSpy).toHaveBeenCalledWith(
      expect.objectContaining({ providerRef: capRow.chargeRef }),
    );
  });

  it('H2: uses a distinct provider idempotency key when same placeKey retries with a new PM', async () => {
    const sess = await setupTwoSellerSession();
    const placeKey = randomUUID();
    const recordedKeys: string[] = [];
    const origAuth = paymentProvider.authorize.bind(paymentProvider);
    const spy = vi.spyOn(paymentProvider, 'authorize').mockImplementation(async (params) => {
      recordedKeys.push(params.idempotencyKey);
      return origAuth(params);
    });

    await expect(
      checkoutService.placeOrder(buyerId, sess.id, placeKey, {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_card_authenticationRequired',
        expectedGrandTotalMinor: sess.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_ACTION_REQUIRED' });

    const firstRefs = (
      await prisma.checkoutAuthorization.findMany({ where: { sessionId: sess.id } })
    ).map((a) => a.providerRef);

    const placed = await checkoutService.placeOrder(buyerId, sess.id, placeKey, {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: sess.grandTotalMinor,
    });
    spy.mockRestore();

    expect(placed.order.orderNumber).toBeTruthy();
    expect(recordedKeys.length).toBe(4);
    expect(recordedKeys[0]).toContain(':pm_card_authenticationRequired');
    expect(recordedKeys[2]).toContain(':pm_card_visa');
    expect(new Set(recordedKeys).size).toBe(4);
    expect(firstRefs.every((r) => paymentProvider.voidedRefs.has(r))).toBe(true);
  });

  it('M1: preserves attach-time decline codes and rethrows transient attach errors without releasing stock', async () => {
    const sess = await setupTwoSellerSession();
    const pr = prisma as PrismaService;
    const audit = new AuditService(pr);
    const mockClient: StripeClient = {
      customers: {
        create: vi.fn(async () => ({ id: `cus_${randomUUID()}` }) as Stripe.Customer),
      },
      paymentMethods: {
        attach: vi
          .fn()
          .mockRejectedValueOnce(
            new Stripe.errors.StripeAPIError({ message: 'Stripe 500', type: 'api_error' }),
          )
          .mockRejectedValueOnce(
            new Stripe.errors.StripeCardError({
              message: 'Insufficient funds',
              type: 'card_error',
              code: 'card_declined',
              decline_code: 'insufficient_funds',
            }),
          ),
        detach: vi.fn(async () => ({ id: 'pm_1' }) as Stripe.PaymentMethod),
      },
      paymentIntents: {
        create: vi.fn(),
        retrieve: vi.fn(),
        capture: vi.fn(),
        cancel: vi.fn(),
      },
      refunds: { create: vi.fn() },
    };
    const stripeProv = new StripePaymentProvider(mockClient);
    const stripeCheckout = new CheckoutService(
      pr,
      new ShippingPriceService(pr, audit),
      new TaxService(testEnv),
      stripeProv,
      audit,
      testEnv,
      redisService,
      new CouponService(pr, audit),
    );

    // 1) Transient error -> rethrows, stock stays held
    await expect(
      stripeCheckout.placeOrder(buyerId, sess.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_transient',
        expectedGrandTotalMinor: sess.grandTotalMinor,
      }),
    ).rejects.toThrow(/Stripe 500/);

    const heldAfterTransient = await prisma.stockReservation.findMany({
      where: { sessionId: sess.id },
    });
    expect(heldAfterTransient.every((r) => r.status === 'held')).toBe(true);

    // 2) Card decline at attach -> 402 PAYMENT_DECLINED with insufficient_funds & stock released
    let errCaught: AppError | null = null;
    try {
      await stripeCheckout.placeOrder(buyerId, sess.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_9995',
        expectedGrandTotalMinor: sess.grandTotalMinor,
      });
    } catch (e) {
      errCaught = e as AppError;
    }
    expect(errCaught?.code).toBe('PAYMENT_DECLINED');
    expect(errCaught?.extra?.['declineCode']).toBe('insufficient_funds');
    const releasedAfterDecline = await prisma.stockReservation.findMany({
      where: { sessionId: sess.id },
    });
    expect(releasedAfterDecline.every((r) => r.status === 'released')).toBe(true);
  });

  it('M2: two concurrent placeOrder calls with different keys/PMs place once and keep winner holds unvoided', async () => {
    const sess = await setupTwoSellerSession();
    paymentProvider.voidedRefs.clear();

    const [r1, r2] = await Promise.allSettled([
      checkoutService.placeOrder(buyerId, sess.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: sess.grandTotalMinor,
      }),
      checkoutService.placeOrder(buyerId, sess.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_card_mastercard',
        expectedGrandTotalMinor: sess.grandTotalMinor,
      }),
    ]);

    expect(r1.status).toBe('fulfilled');
    expect(r2.status).toBe('fulfilled');
    if (r1.status === 'fulfilled' && r2.status === 'fulfilled') {
      expect(r1.value.order.id).toBe(r2.value.order.id);
      expect([r1.value.isReplay, r2.value.isReplay].sort()).toEqual([false, true]);
    }

    const checkoutAuths = await prisma.checkoutAuthorization.findMany({
      where: { sessionId: sess.id },
    });
    expect(checkoutAuths.length).toBe(2);
    expect(checkoutAuths.every((a) => a.status === 'used')).toBe(true);

    const subOrders = await prisma.subOrder.findMany({
      where: { order: { checkoutSessionId: sess.id } },
      select: { id: true },
    });
    const dbAuths = await prisma.paymentAuthorization.findMany({
      where: { subOrderId: { in: subOrders.map((s) => s.id) } },
    });
    expect(dbAuths.length).toBe(2);
    for (const a of dbAuths) {
      expect(paymentProvider.voidedRefs.has(a.providerRef)).toBe(false);
    }
  });

  it('M4: decline after a 3DS round voids earlier authorized holds for later sellers', async () => {
    const sess = await setupTwoSellerSession();
    paymentProvider.voidedRefs.clear();

    const origAuth = paymentProvider.authorize.bind(paymentProvider);
    let callIdx = 0;
    const authSpy = vi.spyOn(paymentProvider, 'authorize').mockImplementation(async (params) => {
      callIdx++;
      if (callIdx === 1) {
        return {
          status: 'requires_action',
          providerRef: `fake_auth_3ds_first_${randomUUID().slice(0, 8)}`,
          clientSecret: 'sec_first',
        };
      }
      if (callIdx === 2) {
        return origAuth(params); // authorized for seller 2!
      }
      return { status: 'declined', declineCode: 'card_declined' };
    });

    await expect(
      checkoutService.placeOrder(buyerId, sess.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_card_3ds_mixed',
        expectedGrandTotalMinor: sess.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_ACTION_REQUIRED' });

    const beforeAuths = await prisma.checkoutAuthorization.findMany({
      where: { sessionId: sess.id },
    });
    const seller2Ref = beforeAuths.find((a) => a.status === 'authorized')?.providerRef;
    expect(seller2Ref).toBeTruthy();

    // Attempt 2: seller 1 declines with a new PM -> seller 2's earlier authorized hold MUST be voided!
    await expect(
      checkoutService.placeOrder(buyerId, sess.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_card_new_declined',
        expectedGrandTotalMinor: sess.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_DECLINED' });
    authSpy.mockRestore();

    expect(paymentProvider.voidedRefs.has(seller2Ref!)).toBe(true);
    const afterAuths = await prisma.checkoutAuthorization.findMany({
      where: { sessionId: sess.id },
    });
    expect(afterAuths.every((a) => a.status === 'cancelled' || a.status === 'declined')).toBe(true);
  });

  it('M3 (integration): sweeper voids abandoned hold in one sweep even behind 60 live/open session holds', async () => {
    const registry = createPaymentProvider('fake', { nodeEnv: 'test' });
    const fake = registry.for('fake') as FakePaymentProvider;

    const liveSess = await prisma.checkoutSession.create({
      data: {
        accountId: buyerId,
        status: 'open',
        currency: 'USD',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    for (let i = 0; i < 60; i++) {
      await prisma.checkoutAuthorization.create({
        data: {
          sessionId: liveSess.id,
          sellerId: randomUUID(),
          provider: 'fake',
          providerRef: `fake_auth_live_${i}`,
          amountMinor: 1000n,
          paymentMethodRef: 'pm_card_visa',
          status: 'authorized',
        },
      });
    }

    const abandonedSess = await prisma.checkoutSession.create({
      data: {
        accountId: buyerId,
        status: 'abandoned',
        currency: 'USD',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    await prisma.checkoutAuthorization.create({
      data: {
        sessionId: abandonedSess.id,
        sellerId: seller1Id,
        provider: 'fake',
        providerRef: 'fake_auth_abandoned_behind_60',
        amountMinor: 1000n,
        paymentMethodRef: 'pm_card_visa',
        status: 'authorized',
      },
    });

    const res = await sweepCheckoutHolds({
      prisma,
      paymentProviders: registry,
    });
    expect(res.cancelledHolds).toBeGreaterThanOrEqual(1);
    expect(fake.voidedRefs.has('fake_auth_abandoned_behind_60')).toBe(true);

    // Clean up synthetic test sessions
    await prisma.checkoutAuthorization.deleteMany({
      where: { sessionId: { in: [liveSess.id, abandonedSess.id] } },
    });
    await prisma.checkoutSession.deleteMany({
      where: { id: { in: [liveSess.id, abandonedSess.id] } },
    });
  });
});

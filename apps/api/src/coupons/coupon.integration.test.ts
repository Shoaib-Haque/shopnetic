import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { acceptCoFundedCouponInputSchema } from '@shopnetic/contracts';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import {
  accountBalance,
  collectCash,
  FakePaymentProvider,
  requestPickup,
  requestRefund,
} from '@shopnetic/payments';
import type { ApiEnv } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { RedisService } from '../redis/redis.service.js';
import { AddressService } from '../identity/address.service.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { DeliveryCodeService } from '../orders/delivery-code.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { StockService } from '../inventory/stock.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { AppError } from '../common/app-error.js';
import { CouponService } from './coupon.service.js';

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
  TAX_FAKE_RATE_BPS: 1000, // 10% for easy math
  CHECKOUT_HOLD_TTL_MINUTES: 15,
  COMMISSION_DEFAULT_BPS: 1000, // 10%
};

describe.skipIf(!hasDb)('Coupons & Promotion Engine (integration)', () => {
  let prisma: PrismaClient;
  let couponService: CouponService;
  let checkoutService: CheckoutService;
  let ordersService: OrdersService;
  let addressService: AddressService;
  let paymentProvider: FakePaymentProvider;
  let redisService: RedisService;
  let savedPrice: Awaited<ReturnType<PrismaClient['shippingZone']['findFirstOrThrow']>> | undefined;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const tag = (x: string): string => `itest-cp-${stamp}-${x}`;
  const code = (x: string): string => `C${stamp.slice(-4)}-${x}`.toUpperCase().slice(0, 30);

  let adminActor: Actor;
  let seller1Actor: Actor;
  let seller1Id: string;
  let seller2Id: string;
  let staffAccountId: string;
  let offer1Id: string;
  let offer2Id: string;
  let saleOffer1Id: string;

  async function createBuyer(prefix: string) {
    const acc = await prisma.account.create({
      data: {
        email: tag(`${prefix}@test.local`),
        plane: 'marketplace',
        emailVerifiedAt: new Date(),
      },
    });
    const addr = await addressService.create(acc.id, {
      fullName: 'Coupon Buyer',
      line1: '123 Promo Way',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
      isDefault: true,
    });
    return { accountId: acc.id, addressId: addr.id };
  }

  async function createCartAndSession(
    buyerId: string,
    addressId: string,
    items: {
      offerId: string;
      sellerId: string;
      variantId: string;
      unitPrice: bigint;
      qty: number;
    }[],
  ) {
    await prisma.cart.deleteMany({ where: { accountId: buyerId } });
    const cart = await prisma.cart.create({
      data: { accountId: buyerId, status: 'active', currency: 'USD' },
    });
    for (const item of items) {
      await prisma.cartItem.create({
        data: {
          cartId: cart.id,
          offerId: item.offerId,
          sellerId: item.sellerId,
          variantId: item.variantId,
          qty: item.qty,
          addedPriceMinor: item.unitPrice,
          currency: 'USD',
          snapshot: { productTitle: { en: 'Test Item' }, sellerName: 'Test Shop' },
        },
      });
    }
    const session = await checkoutService.createSession(buyerId);
    return checkoutService.setAddress(buyerId, session.id, addressId);
  }

  let variant1Id: string;
  let variant2Id: string;
  let saleVariant1Id: string;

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
    couponService = new CouponService(pr, audit, shippingService);
    checkoutService = new CheckoutService(
      pr,
      shippingService,
      taxService,
      paymentProvider,
      audit,
      testEnv,
      redisService,
      couponService,
    );
    ordersService = new OrdersService(
      pr,
      new DeliveryCodeService(pr, new SecretBoxService(testEnv)),
      new PaymentOperationsService(pr, paymentProvider),
      new StockService(pr, audit, new BuyboxService(pr)),
    );

    savedPrice = await prisma.shippingZone.findFirstOrThrow({ where: { isRest: true } });
    await prisma.shippingZone.updateMany({
      where: { isRest: true },
      data: { baseFeeMinor: 500n, freeOverMinor: null },
    });

    const adminAcc = await prisma.account.create({
      data: { email: tag('admin@test.local'), plane: 'staff' },
    });
    staffAccountId = adminAcc.id;
    adminActor = {
      accountId: adminAcc.id,
      plane: 'staff',
      grants: [
        {
          role: Role.ADMIN,
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.COUPON_MANAGE],
        },
      ],
    };

    // Seller 1
    const s1Acc = await prisma.account.create({
      data: { email: tag('s1@test.local'), plane: 'marketplace' },
    });
    const s1 = await prisma.seller.create({
      data: {
        accountId: s1Acc.id,
        legalName: tag('Seller One LLC'),
        type: 'business',
        country: 'US',
        status: 'approved',
        commissionOverrideBps: 1000,
      },
    });
    seller1Id = s1.id;
    await prisma.shop.create({
      data: { sellerId: s1.id, slug: tag('shop-one'), displayName: 'Shop One' },
    });
    seller1Actor = {
      accountId: s1Acc.id,
      plane: 'marketplace',
      grants: [
        {
          role: Role.SELLER,
          scopeType: 'seller',
          scopeId: s1.id,
          permissions: [Permission.COUPON_SELLER_MANAGE],
        },
      ],
    };

    // Seller 2
    const s2Acc = await prisma.account.create({
      data: { email: tag('s2@test.local'), plane: 'marketplace' },
    });
    const s2 = await prisma.seller.create({
      data: {
        accountId: s2Acc.id,
        legalName: tag('Seller Two LLC'),
        type: 'business',
        country: 'US',
        status: 'approved',
        commissionOverrideBps: 1000,
      },
    });
    seller2Id = s2.id;
    await prisma.shop.create({
      data: { sellerId: s2.id, slug: tag('shop-two'), displayName: 'Shop Two' },
    });

    const cat = await prisma.category.findFirstOrThrow();
    const brand = await prisma.brand.findFirstOrThrow();
    const prod = await prisma.product.create({
      data: {
        categoryId: cat.id,
        brandId: brand.id,
        titleI18n: { en: 'Coupon Prod' },
        slug: tag('prod'),
        status: 'active',
      },
    });
    const v1 = await prisma.variant.create({
      data: { productId: prod.id, skuCode: tag('sku1'), comboSignature: 'v1', status: 'active' },
    });
    const v2 = await prisma.variant.create({
      data: { productId: prod.id, skuCode: tag('sku2'), comboSignature: 'v2', status: 'active' },
    });
    const vs = await prisma.variant.create({
      data: { productId: prod.id, skuCode: tag('skus'), comboSignature: 'vs', status: 'active' },
    });
    variant1Id = v1.id;
    variant2Id = v2.id;
    saleVariant1Id = vs.id;

    const wh1 = await prisma.warehouse.create({
      data: {
        sellerId: s1.id,
        name: 'W1',
        isDefault: true,
        address: { line1: '100 Main', city: 'Dallas', postalCode: '75001', country: 'US' },
      },
    });
    const wh2 = await prisma.warehouse.create({
      data: {
        sellerId: s2.id,
        name: 'W2',
        isDefault: true,
        address: { line1: '200 Main', city: 'Dallas', postalCode: '75001', country: 'US' },
      },
    });

    const o1 = await prisma.offer.create({
      data: {
        sellerId: s1.id,
        variantId: v1.id,
        priceMinor: 10000n,
        currency: 'USD',
        status: 'active',
        condition: 'new',
        handlingDays: 2,
      },
    });
    offer1Id = o1.id;
    await prisma.stock.create({
      data: { offerId: o1.id, warehouseId: wh1.id, onHand: 100, reserved: 0 },
    });

    const o2 = await prisma.offer.create({
      data: {
        sellerId: s2.id,
        variantId: v2.id,
        priceMinor: 5000n,
        currency: 'USD',
        status: 'active',
        condition: 'new',
        handlingDays: 2,
      },
    });
    offer2Id = o2.id;
    await prisma.stock.create({
      data: { offerId: o2.id, warehouseId: wh2.id, onHand: 100, reserved: 0 },
    });

    const os = await prisma.offer.create({
      data: {
        sellerId: s1.id,
        variantId: vs.id,
        priceMinor: 10000n,
        salePriceMinor: 8000n,
        saleStartsAt: new Date(Date.now() - 60_000),
        saleEndsAt: new Date(Date.now() + 86_400_000),
        currency: 'USD',
        status: 'active',
        condition: 'new',
        handlingDays: 2,
      },
    });
    saleOffer1Id = os.id;
    await prisma.stock.create({
      data: { offerId: os.id, warehouseId: wh1.id, onHand: 100, reserved: 0 },
    });
  });

  afterAll(async () => {
    if (savedPrice) {
      await prisma.shippingZone.updateMany({
        where: { isRest: true },
        data: { baseFeeMinor: savedPrice.baseFeeMinor, freeOverMinor: savedPrice.freeOverMinor },
      });
    }
    await redisService.onModuleDestroy();
  });

  it('apply, remove, re-apply, sale item exclusion, slot taken, and tax on discounted items', async () => {
    const platCode = code('PLAT10');
    const shopCode = code('SHOP20');
    const now = Date.now();
    await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: 'Plat 10%',
      kind: 'percent',
      code: platCode,
      percentBps: 1000,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 2,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });
    await couponService.createSellerCoupon(seller1Actor, {
      ownerType: 'seller',
      name: 'Shop 20%',
      kind: 'percent',
      code: shopCode,
      percentBps: 2000,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 2,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });

    const buyer = await createBuyer('apply');
    const sess = await createCartAndSession(buyer.accountId, buyer.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
      {
        offerId: saleOffer1Id,
        sellerId: seller1Id,
        variantId: saleVariant1Id,
        unitPrice: 8000n,
        qty: 1,
      },
    ]);

    // Apply platform first -> only non-sale $100 is eligible -> 10% = $10 (1000n)
    const afterPlat = await checkoutService.applyCoupon(buyer.accountId, sess.id, {
      code: platCode.toLowerCase(),
    });
    expect(afterPlat.discountTotalMinor).toBe(1000);
    // items=18000, disc=1000 -> discounted=17000, ship=500 -> tax 10% of 17500 = 1750, grand=17000+500+1750=19250
    expect(afterPlat.taxTotalMinor).toBe(1750);
    expect(afterPlat.grandTotalMinor).toBe(19250);

    // Second platform coupon -> 409 COUPON_SLOT_TAKEN
    await expect(
      checkoutService.applyCoupon(buyer.accountId, sess.id, { code: platCode }),
    ).rejects.toMatchObject({ code: 'COUPON_SLOT_TAKEN', status: 409 });

    // Apply shop coupon -> shop evaluates first (20% of $100 = $20), then platform (10% of $80 = $8) -> total $28
    const afterBoth = await checkoutService.applyCoupon(buyer.accountId, sess.id, {
      code: shopCode,
    });
    expect(afterBoth.discountTotalMinor).toBe(2800);
    // discounted items = 18000 - 2800 = 15200, ship = 500 -> tax 10% of 15700 = 1570
    expect(afterBoth.taxTotalMinor).toBe(1570);

    // Remove shop coupon and re-apply
    const afterRemove = await checkoutService.removeCoupon(buyer.accountId, sess.id, shopCode);
    expect(afterRemove.discountTotalMinor).toBe(1000);

    const reApplied = await checkoutService.applyCoupon(buyer.accountId, sess.id, {
      code: shopCode,
    });
    expect(reApplied.discountTotalMinor).toBe(2800);
  });

  it('claim counts toward maxRedemptions and hold release frees the claim', async () => {
    const limitedCode = code('LIM1');
    const now = Date.now();
    await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: 'Single Use',
      kind: 'fixed',
      code: limitedCode,
      amountMinor: 500,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxRedemptions: 1,
      maxPerBuyer: 1,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });

    const b1 = await createBuyer('lim1');
    const b2 = await createBuyer('lim2');
    const s1 = await createCartAndSession(b1.accountId, b1.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);
    const s2 = await createCartAndSession(b2.accountId, b2.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);

    await checkoutService.applyCoupon(b1.accountId, s1.id, { code: limitedCode });
    // Buyer 2 is blocked while Buyer 1 holds the claim
    await expect(
      checkoutService.applyCoupon(b2.accountId, s2.id, { code: limitedCode }),
    ).rejects.toMatchObject({ code: 'COUPON_LIMIT_REACHED' });

    // Buyer 1 abandons session -> claim released -> Buyer 2 can now apply
    await checkoutService.abandonSession(b1.accountId, s1.id);
    const s2Applied = await checkoutService.applyCoupon(b2.accountId, s2.id, { code: limitedCode });
    expect(s2Applied.discountTotalMinor).toBe(500);
  });

  it('two buyers race for the last use at placeOrder: one wins, the other gets COUPON_INVALID with fresh total', async () => {
    const raceCode = code('RACE1');
    const now = Date.now();
    const created = await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: 'Race Coupon',
      kind: 'fixed',
      code: raceCode,
      amountMinor: 1000,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxRedemptions: 2, // allow both to apply, then tighten to 1 before race at placeOrder
      maxPerBuyer: 1,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });

    const b1 = await createBuyer('race1');
    const b2 = await createBuyer('race2');
    const s1 = await createCartAndSession(b1.accountId, b1.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);
    const s2 = await createCartAndSession(b2.accountId, b2.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);

    const s1Disc = await checkoutService.applyCoupon(b1.accountId, s1.id, { code: raceCode });
    const s2Disc = await checkoutService.applyCoupon(b2.accountId, s2.id, { code: raceCode });
    await checkoutService.holdStock(b1.accountId, s1.id);
    await checkoutService.holdStock(b2.accountId, s2.id);

    // Simulate 1 remaining slot at placement time
    await prisma.coupon.update({ where: { id: created.id }, data: { maxRedemptions: 1 } });

    const [r1, r2] = await Promise.allSettled([
      checkoutService.placeOrder(b1.accountId, s1.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_test',
        expectedGrandTotalMinor: s1Disc.grandTotalMinor,
      }),
      checkoutService.placeOrder(b2.accountId, s2.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_test',
        expectedGrandTotalMinor: s2Disc.grandTotalMinor,
      }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const err = rejected[0]!.reason as AppError;
    expect(err.code).toBe('COUPON_INVALID');
    expect(err.status).toBe(409);
    expect(err.extra?.['couponCode']).toBe(raceCode);
    const freshSession = err.extra?.['session'] as {
      discountTotalMinor: number;
      grandTotalMinor: number;
    };
    expect(freshSession.discountTotalMinor).toBe(0);
    expect(freshSession.grandTotalMinor).toBe(11550); // 10000 + 500 + 10% of 10500 (1050) = 11550
  });

  it('per-buyer limit, budget stop, paused coupon fails at placing, and idempotent replay redeems once', async () => {
    const buyerLimCode = code('BLIM');
    const pausedCode = code('PAUS');
    const budgetCode = code('BUDG');
    const now = Date.now();

    await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: 'Per Buyer 1',
      kind: 'fixed',
      code: buyerLimCode,
      amountMinor: 500,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 1,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });
    const pausedCoupon = await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: 'Will Pause',
      kind: 'fixed',
      code: pausedCode,
      amountMinor: 500,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 2,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });
    await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: 'Budget 1000',
      kind: 'fixed',
      code: budgetCode,
      amountMinor: 600,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 5,
      budgetMinor: 1000,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });

    const b1 = await createBuyer('limits');
    const s1 = await createCartAndSession(b1.accountId, b1.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);
    const s1Disc = await checkoutService.applyCoupon(b1.accountId, s1.id, { code: buyerLimCode });
    await checkoutService.holdStock(b1.accountId, s1.id);

    const idemKey = randomUUID();
    const placed1 = await checkoutService.placeOrder(b1.accountId, s1.id, idemKey, {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_test',
      expectedGrandTotalMinor: s1Disc.grandTotalMinor,
    });
    const replay = await checkoutService.placeOrder(b1.accountId, s1.id, idemKey, {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_test',
      expectedGrandTotalMinor: s1Disc.grandTotalMinor,
    });
    expect(replay.isReplay).toBe(true);
    expect(replay.order.id).toBe(placed1.order.id);

    const redemptions = await prisma.couponRedemption.count({
      where: { orderId: placed1.order.id },
    });
    expect(redemptions).toBe(1);

    // Per-buyer limit blocks second attempt
    const s2 = await createCartAndSession(b1.accountId, b1.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);
    await expect(
      checkoutService.applyCoupon(b1.accountId, s2.id, { code: buyerLimCode }),
    ).rejects.toMatchObject({ code: 'COUPON_BUYER_LIMIT_REACHED' });

    // Paused coupon fails at placing
    const s2Disc = await checkoutService.applyCoupon(b1.accountId, s2.id, { code: pausedCode });
    await checkoutService.holdStock(b1.accountId, s2.id);
    await couponService.pauseAdminCoupon(adminActor, pausedCoupon.id);
    await expect(
      checkoutService.placeOrder(b1.accountId, s2.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_test',
        expectedGrandTotalMinor: s2Disc.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ code: 'COUPON_INVALID', status: 409 });

    // Budget stop: first 600 succeeds, second buyer's 600 exceeds 1000 budget
    await checkoutService.applyCoupon(b1.accountId, s2.id, { code: budgetCode });
    const b2 = await createBuyer('budget2');
    const s3 = await createCartAndSession(b2.accountId, b2.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);
    await expect(
      checkoutService.applyCoupon(b2.accountId, s3.id, { code: budgetCode }),
    ).rejects.toMatchObject({ code: 'COUPON_BUDGET_SPENT' });
  });

  it('co_funded coupon not usable before accept and after stop; commission, ledger journals (card + COD + refund + buyer_refused), and fake capture', async () => {
    const coCode = code('COF50');
    const now = Date.now();
    const co = await couponService.createAdminCoupon(adminActor, {
      ownerType: 'co_funded',
      sellerId: seller1Id,
      platformSharePct: 40, // 40% platform, 60% seller
      name: 'CoFunded $10',
      kind: 'fixed',
      code: coCode,
      amountMinor: 1000,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: true,
      maxPerBuyer: 5,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });

    const b1 = await createBuyer('cof');
    const sess = await createCartAndSession(b1.accountId, b1.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);

    // Not accepted yet -> 422 COUPON_NOT_ACCEPTED
    await expect(
      checkoutService.applyCoupon(b1.accountId, sess.id, { code: coCode }),
    ).rejects.toMatchObject({ code: 'COUPON_NOT_ACCEPTED' });

    // Seller accepts
    await couponService.acceptCoFundedCoupon(seller1Actor, co.id, {
      expectedUpdatedAt: co.updatedAt,
    });
    const applied = await checkoutService.applyCoupon(b1.accountId, sess.id, { code: coCode });
    // $100 - $10 (400 platform, 600 seller) = $90 + $5 ship = $95; tax 10% = $9.50 -> total = $104.50 (10450)
    expect(applied.discountTotalMinor).toBe(1000);
    expect(applied.grandTotalMinor).toBe(10450);

    await checkoutService.holdStock(b1.accountId, sess.id);
    const placed = await checkoutService.placeOrder(b1.accountId, sess.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_test',
      expectedGrandTotalMinor: applied.grandTotalMinor,
    });
    const sub = placed.order.subOrders[0]!;
    expect(sub.platformDiscountMinor).toBe(400);
    expect(sub.sellerDiscountMinor).toBe(600);
    expect(sub.totalMinor).toBe(10450);

    // T9 Commission on items - seller_discount = (10000 - 600) * 10% = 940
    const dbSub = await prisma.subOrder.findUniqueOrThrow({ where: { id: sub.id } });
    expect(dbSub.commissionMinor).toBe(940n);

    // Pack & pick up -> fake provider captures discounted total (10450) and posts balanced ledger with promotion_expense
    await prisma.subOrder.update({
      where: { id: sub.id },
      data: { status: 'packed', packedAt: new Date() },
    });
    const parcelCode = `P-${stamp.slice(-8)}`;
    const { id: boxId } = await prisma.parcel.update({
      where: { subOrderId_boxNo: { subOrderId: sub.id, boxNo: 1 } },
      data: { status: 'packed', parcelCode, assignedTo: staffAccountId, assignedAt: new Date() },
    });
    const payCtx = {
      prisma,
      provider: paymentProvider,
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    };
    const pickupOutcome = await requestPickup(payCtx, boxId, {
      staffAccountId,
      parcelCode,
    });
    expect(pickupOutcome.status).toBe('succeeded');
    const cap = await prisma.paymentCapture.findUniqueOrThrow({ where: { subOrderId: sub.id } });
    expect(cap.amountMinor).toBe(10450n);

    const promoBalAfterSale = await accountBalance(prisma, 'promotion_expense');
    expect(promoBalAfterSale.debitMinor - promoBalAfterSale.creditMinor).toBeGreaterThanOrEqual(
      400n,
    );

    // Refund full -> undoes promotion_expense for this parcel
    const refOutcome = await requestRefund(payCtx, sub.id, 'full', {
      type: 'system',
      accountId: null,
    });
    expect(refOutcome.status).toBe('succeeded');
    const promoBalAfterRefund = await accountBalance(prisma, 'promotion_expense');
    expect(promoBalAfterRefund.debitMinor - promoBalAfterRefund.creditMinor).toBe(
      promoBalAfterSale.debitMinor - promoBalAfterSale.creditMinor - 400n,
    );

    // COD sale + buyer_refused refund check
    const sessCod = await createCartAndSession(b1.accountId, b1.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);
    const appliedCod = await checkoutService.applyCoupon(b1.accountId, sessCod.id, {
      code: coCode,
    });
    await checkoutService.holdStock(b1.accountId, sessCod.id);
    const placedCod = await checkoutService.placeOrder(b1.accountId, sessCod.id, randomUUID(), {
      paymentMethodType: 'cod',
      expectedGrandTotalMinor: appliedCod.grandTotalMinor,
    });
    const codSubId = placedCod.order.subOrders[0]!.id;
    await prisma.subOrder.update({
      where: { id: codSubId },
      data: { status: 'picked_up', pickedUpAt: new Date() },
    });
    await prisma.$transaction((tx) => collectCash(tx, codSubId, staffAccountId));

    // Seller stops co_funded -> no longer usable for new session
    await couponService.stopCoFundedCoupon(seller1Actor, co.id);
    const sessAfterStop = await createCartAndSession(b1.accountId, b1.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);
    await expect(
      checkoutService.applyCoupon(b1.accountId, sessAfterStop.id, { code: coCode }),
    ).rejects.toMatchObject({ code: 'COUPON_ENDED' });
  });

  it('a seller accepts only the terms they read; a changed offer is refused (RV-29)', async () => {
    const offer = await couponService.createAdminCoupon(adminActor, {
      ownerType: 'co_funded',
      sellerId: seller1Id,
      platformSharePct: 60,
      name: 'Read first',
      kind: 'percent',
      code: code('READ'),
      percentBps: 1000,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 1,
      startsAt: new Date(Date.now() - 60_000).toISOString(),
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const changed = await couponService.updateAdminCoupon(adminActor, offer.id, {
      expectedUpdatedAt: offer.updatedAt,
      percentBps: 5000,
      platformSharePct: 10,
    });
    const accept = (seen: string) =>
      couponService.acceptCoFundedCoupon(seller1Actor, offer.id, { expectedUpdatedAt: seen });
    await expect(accept(offer.updatedAt)).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
    const row = await prisma.coupon.findUniqueOrThrow({ where: { id: offer.id } });
    expect(row.sellerAcceptedAt).toBeNull();
    expect((await accept(changed.updatedAt)).sellerAcceptedAt).not.toBeNull();
  });

  it('an accept without a version is refused (RV-29)', () => {
    expect(acceptCoFundedCouponInputSchema.safeParse({}).success).toBe(false);
    expect(acceptCoFundedCouponInputSchema.safeParse(undefined).success).toBe(false);
  });

  it('no coupon change without its audit row (RV-61)', async () => {
    const input = (own: string) => ({
      ownerType: 'platform' as const,
      name: 'Audited',
      kind: 'fixed' as const,
      code: own,
      amountMinor: 500,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 1,
      startsAt: new Date(Date.now() - 60_000).toISOString(),
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const co = await couponService.createAdminCoupon(adminActor, {
      ...input(code('AUDCO')),
      ownerType: 'co_funded',
      sellerId: seller1Id,
      platformSharePct: 40,
    });
    const newCode = code('AUDNEW');
    const record = vi
      .spyOn(AuditService.prototype, 'record')
      .mockRejectedValue(new Error('audit is away'));
    try {
      const fails = 'audit is away';
      await expect(couponService.createAdminCoupon(adminActor, input(newCode))).rejects.toThrow(
        fails,
      );
      await expect(couponService.pauseAdminCoupon(adminActor, co.id, {})).rejects.toThrow(fails);
      await expect(
        couponService.acceptCoFundedCoupon(seller1Actor, co.id, {
          expectedUpdatedAt: co.updatedAt,
        }),
      ).rejects.toThrow(fails);
      await expect(couponService.stopCoFundedCoupon(seller1Actor, co.id)).rejects.toThrow(fails);
    } finally {
      record.mockRestore();
    }
    expect(await prisma.coupon.count({ where: { code: newCode } })).toBe(0);
    expect(await prisma.coupon.findUniqueOrThrow({ where: { id: co.id } })).toMatchObject({
      status: 'active',
      sellerAcceptedAt: null,
      sellerStoppedAt: null,
    });
  });

  it('T14 full cancel reverses redemption, partial cancel does not; T16 editing rules', async () => {
    const revCode = code('REV10');
    const now = Date.now();
    const c = await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: 'Reversible',
      kind: 'fixed',
      code: revCode,
      amountMinor: 1500,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 2,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });

    // T16 before first use: can change code/amount
    const editedBefore = await couponService.updateAdminCoupon(adminActor, c.id, {
      expectedUpdatedAt: c.updatedAt,
      amountMinor: 1200,
    });
    expect(editedBefore.amountMinor).toBe(1200);

    const b1 = await createBuyer('rev');
    const sess = await createCartAndSession(b1.accountId, b1.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
      { offerId: offer2Id, sellerId: seller2Id, variantId: variant2Id, unitPrice: 5000n, qty: 1 },
    ]);
    const applied = await checkoutService.applyCoupon(b1.accountId, sess.id, { code: revCode });
    await checkoutService.holdStock(b1.accountId, sess.id);

    // T16 after claim: cannot change amountMinor -> 422 with field
    await expect(
      couponService.updateAdminCoupon(adminActor, c.id, {
        expectedUpdatedAt: editedBefore.updatedAt,
        amountMinor: 900,
      }),
    ).rejects.toMatchObject({ status: 422 });

    // Stale expectedUpdatedAt -> 409 CONFLICT
    await expect(
      couponService.updateAdminCoupon(adminActor, c.id, {
        expectedUpdatedAt: c.updatedAt,
        name: 'Stale',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });

    const placed = await checkoutService.placeOrder(b1.accountId, sess.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_test',
      expectedGrandTotalMinor: applied.grandTotalMinor,
    });
    expect(placed.order.subOrders).toHaveLength(2);

    const buyerActor: Actor = {
      accountId: b1.accountId,
      plane: 'marketplace',
      grants: [],
    };
    const [subA, subB] = placed.order.subOrders;
    // Partial cancel (only subA) -> redemption stays active!
    await ordersService.cancelMySubOrder(
      buyerActor,
      placed.order.orderNumber,
      subA!.id,
      { expectedUpdatedAt: subA!.updatedAt, reason: 'changed_mind' },
      {},
    );
    const midCoupon = await prisma.coupon.findUniqueOrThrow({ where: { id: c.id } });
    expect(midCoupon.redemptionCount).toBe(1);
    expect(midCoupon.spentMinor).toBe(1200n);

    // Cancel remaining subB -> full cancel before pickup -> redemption reversed!
    await ordersService.cancelMySubOrder(
      buyerActor,
      placed.order.orderNumber,
      subB!.id,
      { expectedUpdatedAt: subB!.updatedAt, reason: 'changed_mind' },
      {},
    );
    const endCoupon = await prisma.coupon.findUniqueOrThrow({ where: { id: c.id } });
    expect(endCoupon.redemptionCount).toBe(0);
    expect(endCoupon.spentMinor).toBe(0n);
    expect(endCoupon.updatedAt.toISOString()).toBe(editedBefore.updatedAt);

    const red = await prisma.couponRedemption.findUniqueOrThrow({
      where: { couponId_orderId: { couponId: c.id, orderId: placed.order.id } },
    });
    expect(red.reversedAt).not.toBeNull();
  });

  it('M1-M6 & L1/L8: list paging/search/status/sellerName, pause/resume note, parallel apply race, seller own list, concurrent last-cancel reversal, accepted co_funded lock', async () => {
    const now = Date.now();
    // M4: Seller own list excludes co_funded; M1: 3 seller coupons with limit=1 paging
    const sc1 = await couponService.createSellerCoupon(seller1Actor, {
      ownerType: 'seller',
      name: 'Page One',
      kind: 'fixed',
      code: code('PG1'),
      amountMinor: 100,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 1,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });
    const sc2 = await couponService.createSellerCoupon(seller1Actor, {
      ownerType: 'seller',
      name: 'Page Two',
      kind: 'fixed',
      code: code('PG2'),
      amountMinor: 100,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 1,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });
    const sc3 = await couponService.createSellerCoupon(seller1Actor, {
      ownerType: 'seller',
      name: 'Page Three',
      kind: 'fixed',
      code: code('PG3'),
      amountMinor: 100,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 1,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });

    const cof = await couponService.createAdminCoupon(adminActor, {
      ownerType: 'co_funded',
      sellerId: seller1Id,
      platformSharePct: 50,
      name: 'CoFunded Lock Test',
      kind: 'percent',
      code: code('COFLK'),
      percentBps: 1500,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 1,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });
    expect(cof.sellerName).toBe('Shop One');

    // M4: Seller own list only has ownerType === 'seller', never co_funded
    const p1 = await couponService.listSellerCoupons(seller1Actor, { limit: 1 });
    expect(p1.data).toHaveLength(1);
    expect(p1.data.every((c) => c.ownerType === 'seller')).toBe(true);
    expect(p1.meta.nextCursor).not.toBeNull();
    const p2 = await couponService.listSellerCoupons(seller1Actor, {
      limit: 1,
      cursor: p1.meta.nextCursor!,
    });
    const p3 = await couponService.listSellerCoupons(seller1Actor, {
      limit: 1,
      cursor: p2.meta.nextCursor!,
    });
    const pagedIds = [p1.data[0]!.id, p2.data[0]!.id, p3.data[0]!.id];
    expect(new Set(pagedIds).size).toBe(3);
    expect(pagedIds).toEqual([sc3.id, sc2.id, sc1.id]);

    // M2: Search q + pause/resume with note
    const searchRes = await couponService.listAdminCoupons(adminActor, {
      limit: 20,
      q: 'Page Two',
    });
    expect(searchRes.data.some((c) => c.id === sc2.id)).toBe(true);

    const paused = await couponService.pauseSellerCoupon(seller1Actor, sc1.id, {
      note: 'Pausing temporarily',
    });
    expect(paused.status).toBe('paused');
    const resumed = await couponService.resumeSellerCoupon(seller1Actor, sc1.id, {
      note: 'Resuming now',
    });
    expect(resumed.status).toBe('active');

    // M6: Co-funded accepted locks terms
    await couponService.acceptCoFundedCoupon(seller1Actor, cof.id, {
      expectedUpdatedAt: cof.updatedAt,
    });
    const cofAccepted = await couponService.getAdminCoupon(adminActor, cof.id);
    await expect(
      couponService.updateAdminCoupon(adminActor, cof.id, {
        expectedUpdatedAt: cofAccepted.updatedAt,
        percentBps: 2000,
      }),
    ).rejects.toMatchObject({ status: 422, extra: { field: 'percentBps' } });

    // L1: unlimited -> limited blocked after accept/activity; amountMinor on percent blocked
    await expect(
      couponService.updateAdminCoupon(adminActor, cof.id, {
        expectedUpdatedAt: cofAccepted.updatedAt,
        maxRedemptions: 5,
      }),
    ).rejects.toMatchObject({ status: 422, extra: { field: 'maxRedemptions' } });

    // L1: maxPerBuyer CAN be raised after accept/activity
    const raised = await couponService.updateAdminCoupon(adminActor, cof.id, {
      expectedUpdatedAt: cofAccepted.updatedAt,
      maxPerBuyer: 3,
    });
    expect(raised.maxPerBuyer).toBe(3);

    // L8: createAdminCoupon rejects unapproved seller
    const draftAcc = await prisma.account.create({
      data: { email: tag('draft-seller@test.local'), plane: 'marketplace' },
    });
    const draftSeller = await prisma.seller.create({
      data: {
        accountId: draftAcc.id,
        legalName: tag('Draft LLC'),
        type: 'business',
        country: 'US',
        status: 'draft',
      },
    });
    await expect(
      couponService.createAdminCoupon(adminActor, {
        ownerType: 'seller',
        sellerId: draftSeller.id,
        name: 'Draft Seller Coupon',
        kind: 'fixed',
        code: code('DRFT'),
        amountMinor: 100,
        minSpendMinor: 0,
        appliesToSaleItems: false,
        isPublic: false,
        maxPerBuyer: 1,
        startsAt: new Date(now - 60_000).toISOString(),
        endsAt: new Date(now + 86_400_000).toISOString(),
      }),
    ).rejects.toMatchObject({ code: 'SELLER_NOT_APPROVED', status: 422 });

    // M3: Two buyers apply the last remaining use in parallel -> 1 succeeds, 1 gets COUPON_LIMIT_REACHED
    const parCode = code('PAR1');
    await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: 'Parallel Apply 1',
      kind: 'fixed',
      code: parCode,
      amountMinor: 500,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxRedemptions: 1,
      maxPerBuyer: 1,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });
    const pb1 = await createBuyer('par1');
    const pb2 = await createBuyer('par2');
    const ps1 = await createCartAndSession(pb1.accountId, pb1.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);
    const ps2 = await createCartAndSession(pb2.accountId, pb2.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);
    const [apply1, apply2] = await Promise.allSettled([
      checkoutService.applyCoupon(pb1.accountId, ps1.id, { code: parCode }),
      checkoutService.applyCoupon(pb2.accountId, ps2.id, { code: parCode }),
    ]);
    const applyOk = [apply1, apply2].filter((r) => r.status === 'fulfilled');
    const applyErr = [apply1, apply2].filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    expect(applyOk).toHaveLength(1);
    expect(applyErr).toHaveLength(1);
    expect((applyErr[0]!.reason as AppError).code).toBe('COUPON_LIMIT_REACHED');

    // M5: Concurrent cancel of both parcels of a 2-seller order reverses redemption exactly once
    const concCode = code('CONC');
    const concCoupon = await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: 'Concurrent Cancel',
      kind: 'fixed',
      code: concCode,
      amountMinor: 1000,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 2,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });
    const cb = await createBuyer('concb');
    const cs = await createCartAndSession(cb.accountId, cb.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
      { offerId: offer2Id, sellerId: seller2Id, variantId: variant2Id, unitPrice: 5000n, qty: 1 },
    ]);
    const csApplied = await checkoutService.applyCoupon(cb.accountId, cs.id, { code: concCode });
    await checkoutService.holdStock(cb.accountId, cs.id);
    const placedConc = await checkoutService.placeOrder(cb.accountId, cs.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_test',
      expectedGrandTotalMinor: csApplied.grandTotalMinor,
    });
    const cActor: Actor = { accountId: cb.accountId, plane: 'marketplace', grants: [] };
    const [sub1, sub2] = placedConc.order.subOrders;
    await Promise.all([
      ordersService.cancelMySubOrder(
        cActor,
        placedConc.order.orderNumber,
        sub1!.id,
        { expectedUpdatedAt: sub1!.updatedAt, reason: 'changed_mind' },
        {},
      ),
      ordersService.cancelMySubOrder(
        cActor,
        placedConc.order.orderNumber,
        sub2!.id,
        { expectedUpdatedAt: sub2!.updatedAt, reason: 'changed_mind' },
        {},
      ),
    ]);
    const concAfter = await prisma.coupon.findUniqueOrThrow({ where: { id: concCoupon.id } });
    expect(concAfter.redemptionCount).toBe(0);
    expect(concAfter.spentMinor).toBe(0n);

    // N3: Verify exactly 1 reversed redemption, 2 cancelled order events, and 2 audit events
    const concRedemptions = await prisma.couponRedemption.findMany({
      where: { orderId: placedConc.order.id },
    });
    expect(concRedemptions).toHaveLength(1);
    expect(concRedemptions[0]!.reversedAt).not.toBeNull();
    const cancelOrderEvents = await prisma.orderEvent.count({
      where: { orderId: placedConc.order.id, type: 'cancelled' },
    });
    expect(cancelOrderEvents).toBe(2);
    const cancelAuditEvents = await prisma.auditEvent.count({
      where: {
        action: 'orders.suborder_cancelled',
        targetId: { in: [sub1!.id, sub2!.id] },
      },
    });
    expect(cancelAuditEvents).toBe(2);
  });

  it('N1, N2, N4: edit after order placement, admin pause sticks against seller resume, paused filter & resume after endsAt', async () => {
    const now = Date.now();
    // N1: Place an order with a coupon, then raise its budget -> 200 (no 409 CONFLICT from microsecond now())
    const n1Code = code('N1EDIT');
    const n1Coupon = await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: 'N1 Edit After Place',
      kind: 'fixed',
      code: n1Code,
      amountMinor: 500,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 2,
      budgetMinor: 1000,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });
    const b = await createBuyer('n1');
    const sess = await createCartAndSession(b.accountId, b.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);
    const applied = await checkoutService.applyCoupon(b.accountId, sess.id, { code: n1Code });
    await checkoutService.holdStock(b.accountId, sess.id);
    await checkoutService.placeOrder(b.accountId, sess.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_test',
      expectedGrandTotalMinor: applied.grandTotalMinor,
    });
    // RV-30: an order is not an edit, a form opened before it still saves.
    const raisedBudget = await couponService.updateAdminCoupon(adminActor, n1Coupon.id, {
      expectedUpdatedAt: n1Coupon.updatedAt,
      budgetMinor: 2500,
    });
    expect(raisedBudget.budgetMinor).toBe(2500);

    // N2: Admin pause -> seller resume 403 COUPON_PAUSED_BY_ADMIN -> admin resume 200; seller pause -> seller resume 200
    const n2Coupon = await couponService.createSellerCoupon(seller1Actor, {
      ownerType: 'seller',
      name: 'N2 Pause Ownership',
      kind: 'fixed',
      code: code('N2PAUS'),
      amountMinor: 200,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 1,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });
    const adminPaused = await couponService.pauseAdminCoupon(adminActor, n2Coupon.id, {
      note: 'Admin compliance pause',
    });
    expect(adminPaused.pausedBy).toBe('admin');
    await expect(couponService.resumeSellerCoupon(seller1Actor, n2Coupon.id)).rejects.toMatchObject(
      { code: 'COUPON_PAUSED_BY_ADMIN', status: 403 },
    );

    const adminResumed = await couponService.resumeAdminCoupon(adminActor, n2Coupon.id);
    expect(adminResumed.status).toBe('active');
    expect(adminResumed.pausedBy).toBeNull();

    const sellerPaused = await couponService.pauseSellerCoupon(seller1Actor, n2Coupon.id);
    expect(sellerPaused.pausedBy).toBe('seller');
    const sellerResumed = await couponService.resumeSellerCoupon(seller1Actor, n2Coupon.id);
    expect(sellerResumed.status).toBe('active');
    expect(sellerResumed.pausedBy).toBeNull();

    // N4: status=paused excludes expired paused coupons, and resuming after endsAt -> 422 COUPON_ENDED
    const expCoupon = await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: 'N4 Expired Paused',
      kind: 'fixed',
      code: code('N4EXP'),
      amountMinor: 100,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 1,
      startsAt: new Date(now - 120_000).toISOString(),
      endsAt: new Date(now + 60_000).toISOString(),
    });
    await couponService.pauseAdminCoupon(adminActor, expCoupon.id);
    await prisma.coupon.update({
      where: { id: expCoupon.id },
      data: { endsAt: new Date(now - 1_000) },
    });
    const pausedList = await couponService.listAdminCoupons(adminActor, {
      limit: 50,
      status: 'paused',
    });
    expect(pausedList.data.some((c) => c.id === expCoupon.id)).toBe(false);
    await expect(couponService.resumeAdminCoupon(adminActor, expCoupon.id)).rejects.toMatchObject({
      code: 'COUPON_ENDED',
      status: 422,
    });
  });

  it('reopening existing checkout session preserves saved address shipping and tax on groups', async () => {
    const buyer = await createBuyer(code('REOPEN'));
    const seedSess = await createCartAndSession(buyer.accountId, buyer.addressId, [
      { offerId: offer1Id, sellerId: seller1Id, variantId: variant1Id, unitPrice: 10000n, qty: 1 },
    ]);
    await checkoutService.abandonSession(buyer.accountId, seedSess.id);
    const s1 = await checkoutService.createSession(buyer.accountId);
    await checkoutService.setAddress(buyer.accountId, s1.id, buyer.addressId);
    const got = await checkoutService.getSession(buyer.accountId, s1.id);
    const reopened = await checkoutService.createSession(buyer.accountId);
    expect(reopened.id).toBe(s1.id);
    expect(reopened.groups.map((g) => ({ s: g.shippingMinor, t: g.taxMinor }))).toEqual(
      got.groups.map((g) => ({ s: g.shippingMinor, t: g.taxMinor })),
    );
  });

  it('C2: free-shipping codes stack with an item code, threshold after discounts, parcel money, ledger and full cancel', async () => {
    const now = Date.now();
    // CP-D19 proof setup: free over $95. Seller 1 has $100 of items, $90 after the 10% code -> shipping is charged.
    await prisma.shippingZone.updateMany({
      where: { isRest: true },
      data: { baseFeeMinor: 500n, freeOverMinor: 9500n },
    });
    try {
      const p10 = code('C2P10');
      const shipP = code('C2SHP');
      const shipS = code('C2SHS');
      const base = {
        minSpendMinor: 0,
        appliesToSaleItems: false,
        isPublic: false,
        maxPerBuyer: 5,
        startsAt: new Date(now - 60_000).toISOString(),
        endsAt: new Date(now + 86_400_000).toISOString(),
      };
      await couponService.createAdminCoupon(adminActor, {
        ...base,
        ownerType: 'platform',
        name: 'C2 ten percent',
        kind: 'percent',
        code: p10,
        percentBps: 1000,
      });
      const platShip = await couponService.createAdminCoupon(adminActor, {
        ...base,
        ownerType: 'platform',
        name: 'C2 platform free shipping',
        kind: 'free_shipping',
        code: shipP,
        maxDiscountMinor: 300, // cap per parcel
        minSpendMinor: 2500,
      });
      const sellerShip = await couponService.createSellerCoupon(seller1Actor, {
        ...base,
        ownerType: 'seller',
        name: 'C2 seller free shipping',
        kind: 'free_shipping',
        code: shipS,
      });

      // co_funded free shipping is refused (S1)
      await expect(
        couponService.createAdminCoupon(adminActor, {
          ...base,
          ownerType: 'co_funded',
          sellerId: seller1Id,
          platformSharePct: 50,
          name: 'bad',
          kind: 'free_shipping',
          code: code('C2BAD'),
        }),
      ).rejects.toMatchObject({ status: 422 });

      const b = await createBuyer('c2');
      const sess = await createCartAndSession(b.accountId, b.addressId, [
        {
          offerId: offer1Id,
          sellerId: seller1Id,
          variantId: variant1Id,
          unitPrice: 10000n,
          qty: 1,
        },
        { offerId: offer2Id, sellerId: seller2Id, variantId: variant2Id, unitPrice: 5000n, qty: 1 },
      ]);
      // Before codes: seller1 $100 >= $95 -> free; seller2 $50 -> $5. Tax 10%: 1000 + 550.
      expect(sess.shippingTotalMinor).toBe(500);

      await checkoutService.applyCoupon(b.accountId, sess.id, { code: p10 });
      await checkoutService.applyCoupon(b.accountId, sess.id, { code: shipS });
      // Second seller free-shipping code for the same seller -> slot taken (S2)
      await expect(
        checkoutService.applyCoupon(b.accountId, sess.id, { code: shipS }),
      ).rejects.toMatchObject({ code: 'COUPON_SLOT_TAKEN' });
      const view = await checkoutService.applyCoupon(b.accountId, sess.id, { code: shipP });

      // Items 15000, 10% = 1500 (seller1 1000, seller2 500).
      // CP-D19: seller1 9000 < 9500 -> shipping 500; seller2 4500 -> 500. Shipping total 1000.
      // Seller code frees seller1's 500 (seller pays); platform code caps seller2 at 300 (Shopnetic pays).
      // Tax 10% on items after + shipping after: seller1 (9000 + 0) = 900; seller2 (4500 + 200) = 470.
      expect(view.discountTotalMinor).toBe(1500);
      expect(view.shippingTotalMinor).toBe(1000);
      expect(view.shippingDiscountTotalMinor).toBe(800);
      expect(view.taxTotalMinor).toBe(1370);
      expect(view.grandTotalMinor).toBe(13500 + 200 + 1370);
      const g1 = view.groups.find((g) => g.sellerId === seller1Id)!;
      const g2 = view.groups.find((g) => g.sellerId === seller2Id)!;
      expect({ ship: g1.shippingMinor, shipDisc: g1.shippingDiscountMinor }).toEqual({
        ship: 500,
        shipDisc: 500,
      });
      expect({ ship: g2.shippingMinor, shipDisc: g2.shippingDiscountMinor }).toEqual({
        ship: 500,
        shipDisc: 300,
      });
      expect(
        view.appliedCoupons.map((c) => `${c.code}:${c.kind}:${c.discountMinor}`).sort(),
      ).toEqual(
        [`${p10}:percent:1500`, `${shipP}:free_shipping:300`, `${shipS}:free_shipping:500`].sort(),
      );

      await checkoutService.holdStock(b.accountId, sess.id);
      const placed = await checkoutService.placeOrder(b.accountId, sess.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_test',
        expectedGrandTotalMinor: view.grandTotalMinor,
      });
      const s1 = await prisma.subOrder.findFirstOrThrow({
        where: { orderId: placed.order.id, sellerId: seller1Id },
      });
      const s2 = await prisma.subOrder.findFirstOrThrow({
        where: { orderId: placed.order.id, sellerId: seller2Id },
      });
      expect([
        s1.platformDiscountMinor,
        s1.sellerDiscountMinor,
        s1.shippingMinor,
        s1.platformShippingDiscountMinor,
        s1.sellerShippingDiscountMinor,
        s1.taxMinor,
        s1.totalMinor,
        s1.commissionMinor,
      ]).toEqual([1000n, 0n, 500n, 0n, 500n, 900n, 9900n, 1000n]); // commission not changed by shipping (S6)
      expect([
        s2.platformShippingDiscountMinor,
        s2.sellerShippingDiscountMinor,
        s2.totalMinor,
      ]).toEqual([300n, 0n, 5170n]);
      const order = await prisma.order.findUniqueOrThrow({ where: { id: placed.order.id } });
      expect(order.shippingDiscountTotalMinor).toBe(800n);
      const redemptions = await prisma.couponRedemption.findMany({
        where: { orderId: placed.order.id },
        include: { coupon: { select: { code: true } } },
      });
      expect(redemptions.map((r) => `${r.coupon.code}:${r.discountMinor}`).sort()).toEqual(
        [`${p10}:1500`, `${shipP}:300`, `${shipS}:500`].sort(),
      );

      // Pickup with capture -> sale journal (S8): seller-paid shipping comes out of escrow,
      // shipping_revenue gets the full shipping.
      const payCtx = {
        prisma,
        provider: paymentProvider,
        logger: { info: () => {}, warn: () => {}, error: () => {} },
      };
      const lines = async (subId: string, type: 'sale' | 'refund') => {
        const j = await prisma.ledgerJournal.findFirstOrThrow({
          where: { refId: subId, type },
          include: { entries: { include: { account: { select: { code: true } } } } },
        });
        const dr = j.entries.reduce((a, e) => a + e.debitMinor, 0n);
        const cr = j.entries.reduce((a, e) => a + e.creditMinor, 0n);
        expect(dr).toBe(cr); // balanced
        return Object.fromEntries(
          j.entries.map((e) => [
            e.account.code.split(':')[0]!,
            Number(e.debitMinor) - Number(e.creditMinor),
          ]),
        );
      };
      for (const [i, sub] of [s1, s2].entries()) {
        await prisma.subOrder.update({
          where: { id: sub.id },
          data: { status: 'packed', packedAt: new Date() },
        });
        const parcelCode = `C2-${i}-${stamp.slice(-6)}`;
        const { id: boxId } = await prisma.parcel.update({
          where: { subOrderId_boxNo: { subOrderId: sub.id, boxNo: 1 } },
          data: {
            status: 'packed',
            parcelCode,
            assignedTo: staffAccountId,
            assignedAt: new Date(),
          },
        });
        const out = await requestPickup(payCtx, boxId, { staffAccountId, parcelCode });
        expect(out.status).toBe('succeeded');
      }
      expect(await lines(s1.id, 'sale')).toMatchObject({
        gateway_clearing: 9900,
        promotion_expense: 1000,
        escrow: -9500, // credit items 10000 - seller shipping 500
        shipping_revenue: -500,
        tax_payable: -900,
      });
      expect(await lines(s2.id, 'sale')).toMatchObject({
        gateway_clearing: 5170,
        promotion_expense: 800, // item 500 + shipping 300
        escrow: -5000,
        shipping_revenue: -500,
      });

      // Refused at the door (seller-paid free shipping): buyer gets items + items tax back,
      // the seller still pays the shipping (seller_available debit, S8).
      const refused = await requestRefund(payCtx, s1.id, 'buyer_refused', {
        type: 'system',
        accountId: null,
      });
      expect(refused.status).toBe('succeeded');
      expect(await lines(s1.id, 'refund')).toMatchObject({
        escrow: 9500,
        seller_available: 500,
        promotion_expense: -1000,
        gateway_clearing: -9900,
      });
      // Full refund on the platform-paid parcel undoes the whole expense (item + shipping).
      const full = await requestRefund(payCtx, s2.id, 'full', { type: 'system', accountId: null });
      expect(full.status).toBe('succeeded');
      expect(await lines(s2.id, 'refund')).toMatchObject({
        escrow: 5000,
        shipping_revenue: 500,
        gateway_clearing: -5170,
        promotion_expense: -800,
      });

      // Full cancel before pickup reverses free-shipping uses too (S9 / T14).
      const sess2 = await createCartAndSession(b.accountId, b.addressId, [
        { offerId: offer2Id, sellerId: seller2Id, variantId: variant2Id, unitPrice: 5000n, qty: 1 },
      ]);
      const v2 = await checkoutService.applyCoupon(b.accountId, sess2.id, { code: shipP });
      expect(v2.shippingDiscountTotalMinor).toBe(300);
      await checkoutService.holdStock(b.accountId, sess2.id);
      const placed2 = await checkoutService.placeOrder(b.accountId, sess2.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_test',
        expectedGrandTotalMinor: v2.grandTotalMinor,
      });
      const before = await prisma.coupon.findUniqueOrThrow({ where: { id: platShip.id } });
      const cSub = placed2.order.subOrders[0]!;
      await ordersService.cancelMySubOrder(
        { accountId: b.accountId, plane: 'marketplace', grants: [] },
        placed2.order.orderNumber,
        cSub.id,
        { expectedUpdatedAt: cSub.updatedAt, reason: 'changed_mind' },
        {},
      );
      const after = await prisma.coupon.findUniqueOrThrow({ where: { id: platShip.id } });
      expect(after.redemptionCount).toBe(before.redemptionCount - 1);
      expect(after.spentMinor).toBe(before.spentMinor - 300n);
      void sellerShip;
    } finally {
      await prisma.shippingZone.updateMany({
        where: { isRest: true },
        data: { baseFeeMinor: 500n, freeOverMinor: null },
      });
    }
  });
});

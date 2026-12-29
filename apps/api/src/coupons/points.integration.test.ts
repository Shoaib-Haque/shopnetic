import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import {
  adjustPoints,
  earnPointsForParcel,
  FakePaymentProvider,
  returnSpentPoints,
} from '@shopnetic/payments';
import type { ApiEnv } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { RedisService } from '../redis/redis.service.js';
import { AddressService } from '../identity/address.service.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { CouponService } from './coupon.service.js';
import { PointsService } from './points.service.js';
import { SpendTierService } from './spend-tier.service.js';
import { BogoDealService } from './bogo-deal.service.js';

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
  TAX_FAKE_RATE_BPS: 1000,
  CHECKOUT_HOLD_TTL_MINUTES: 15,
  COMMISSION_DEFAULT_BPS: 1000,
};

describe.skipIf(!hasDb)('Loyalty points at checkout (C6a integration)', () => {
  let prisma: PrismaClient;
  let checkoutService: CheckoutService;
  let addressService: AddressService;
  let redisService: RedisService;
  let savedPrice: Awaited<ReturnType<PrismaClient['shippingZone']['findFirstOrThrow']>> | undefined;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const tag = (x: string): string => `itest-pts-${stamp}-${x}`;
  /** One seller, a $20.00 tee, commission 10 %. */
  let teeOffer = '';

  beforeAll(async () => {
    prisma = getPrismaClient();
    const prismaSvc = prisma as PrismaService;
    const audit = new AuditService(prismaSvc);
    const shippingPrices = new ShippingPriceService(prismaSvc);
    redisService = new RedisService(testEnv);
    const couponService = new CouponService(prismaSvc, audit, shippingPrices);
    const spendTierService = new SpendTierService(prismaSvc, audit, couponService);
    const dealService = new BogoDealService(prismaSvc, audit, couponService);
    checkoutService = new CheckoutService(
      prismaSvc,
      shippingPrices,
      new TaxService(testEnv),
      new FakePaymentProvider(),
      audit,
      testEnv,
      redisService,
      couponService,
      spendTierService,
      dealService,
    );
    addressService = new AddressService(prismaSvc, audit);

    savedPrice = await prisma.shippingZone.findFirstOrThrow({ where: { isRest: true } });
    await prisma.shippingZone.updateMany({
      where: { isRest: true },
      data: { baseFeeMinor: 499n, freeOverMinor: 15_000n },
    });

    const acc = await prisma.account.create({
      data: {
        email: `${tag('seller')}@test.local`,
        plane: 'marketplace',
        status: 'active',
        emailVerifiedAt: new Date(),
      },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: acc.id,
        legalName: 'Points Seller LLC',
        country: 'US',
        status: 'approved',
        commissionOverrideBps: 1000,
      },
    });
    await prisma.shop.create({
      data: {
        sellerId: seller.id,
        slug: tag('shop'),
        displayName: 'Points Shop',
        autoAcceptOrders: true,
      },
    });
    const wh = await prisma.warehouse.create({
      data: {
        sellerId: seller.id,
        name: 'Main',
        isDefault: true,
        address: {
          line1: '100 Market St',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
      },
    });
    const product = await prisma.product.create({
      data: {
        slug: tag('tee'),
        titleI18n: { en: 'Points tee' },
        categoryId: (await prisma.category.findFirstOrThrow()).id,
        brandId: (await prisma.brand.findFirstOrThrow()).id,
        status: 'active',
      },
    });
    const variant = await prisma.variant.create({
      data: {
        productId: product.id,
        skuCode: tag('sku').slice(0, 64),
        comboSignature: `sig-pts-${stamp}`,
        status: 'active',
      },
    });
    const offer = await prisma.offer.create({
      data: {
        sellerId: seller.id,
        variantId: variant.id,
        priceMinor: 2000n,
        currency: 'USD',
        condition: 'new',
        status: 'active',
        handlingDays: 1,
      },
    });
    await prisma.stock.create({
      data: { offerId: offer.id, warehouseId: wh.id, onHand: 500, reserved: 0 },
    });
    teeOffer = offer.id;
  });

  afterAll(async () => {
    if (savedPrice) {
      await prisma.shippingZone.updateMany({
        where: { isRest: true },
        data: { baseFeeMinor: savedPrice.baseFeeMinor, freeOverMinor: savedPrice.freeOverMinor },
      });
    }
    await redisService?.onModuleDestroy();
  });

  async function buyerWith(points: number, qty: number) {
    const acc = await prisma.account.create({
      data: {
        email: `${tag(`b-${randomUUID().slice(0, 6)}`)}@test.local`,
        plane: 'marketplace',
        status: 'active',
        emailVerifiedAt: new Date(),
      },
    });
    const addr = await addressService.create(acc.id, {
      fullName: 'Buyer Test',
      line1: '100 Main St',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
      phone: '+15125550101',
      isDefault: true,
    });
    const cart = await prisma.cart.create({
      data: { accountId: acc.id, status: 'active', currency: 'USD' },
    });
    const offer = await prisma.offer.findUniqueOrThrow({ where: { id: teeOffer } });
    await prisma.cartItem.create({
      data: {
        cartId: cart.id,
        offerId: offer.id,
        variantId: offer.variantId,
        sellerId: offer.sellerId,
        qty,
        addedPriceMinor: offer.priceMinor,
        currency: 'USD',
        snapshot: {
          productTitle: { en: 'Points tee' },
          variantTitle: 'Default',
          sku: 'SKU-1',
          mediaStorageKey: null,
          sellerName: 'Points Shop',
          condition: 'new',
        },
      },
    });
    if (points > 0) {
      await prisma.$transaction((tx) =>
        adjustPoints(tx, {
          accountId: acc.id,
          points,
          staffAccountId: randomUUID(),
          reason: 'itest',
        }),
      );
    }
    const session = await checkoutService.createSession(acc.id);
    await checkoutService.setAddress(acc.id, session.id, addr.id);
    return { accountId: acc.id, sessionId: session.id };
  }

  const balance = async (accountId: string) =>
    (await prisma.pointsAccount.findUnique({ where: { accountId } }))?.balance ?? 0;

  it('needs 500 points and refuses more than half the items (CP-D44)', async () => {
    const poor = await buyerWith(400, 2);
    await expect(
      checkoutService.setPoints(poor.accountId, poor.sessionId, { points: 100 }),
    ).rejects.toMatchObject({ code: 'POINTS_BELOW_MINIMUM', status: 422 });

    // $40.00 items: half is 2,000 points.
    const b = await buyerWith(5000, 2);
    await expect(
      checkoutService.setPoints(b.accountId, b.sessionId, { points: 2100 }),
    ).rejects.toMatchObject({ code: 'POINTS_OVER_LIMIT', status: 422 });
    const view = await checkoutService.getSession(b.accountId, b.sessionId);
    expect(view.points).toMatchObject({ balance: 5000, requested: 0, applied: 0, maxUsable: 2000 });
    expect(view.pointsDiscountMinor).toBe(0);
  });

  it('no staff adjustment without its audit row (RV-61)', async () => {
    const b = await buyerWith(1500, 1);
    const svc = prisma as PrismaService;
    const points = new PointsService(svc, new AuditService(svc));
    const record = vi
      .spyOn(AuditService.prototype, 'record')
      .mockRejectedValue(new Error('audit is away'));
    try {
      await expect(
        points.adjust(randomUUID(), b.accountId, { points: 300, reason: 'itest goodwill' }, {}),
      ).rejects.toThrow('audit is away');
    } finally {
      record.mockRestore();
    }
    expect(await balance(b.accountId)).toBe(1500);
  });

  it('applies, places, spends under lock; commission ignores points; earns on delivery', async () => {
    const b = await buyerWith(1500, 2);
    const view = await checkoutService.setPoints(b.accountId, b.sessionId, { points: 1000 });
    expect(view.points).toMatchObject({ applied: 1000, requested: 1000 });
    expect(view.pointsDiscountMinor).toBe(1000);
    expect(view.discountTotalMinor).toBe(1000);
    // $40.00 − $10.00 points + $4.99 shipping, tax 10 % on both.
    expect(view.grandTotalMinor).toBe(3000 + 499 + 300 + 50);

    await checkoutService.holdStock(b.accountId, b.sessionId);
    const { order } = await checkoutService.placeOrder(
      b.accountId,
      b.sessionId,
      `idem-${randomUUID()}`,
      { paymentMethodType: 'cod', expectedGrandTotalMinor: view.grandTotalMinor },
    );
    expect(order.pointsDiscountMinor).toBe(1000);
    const sub = await prisma.subOrder.findFirstOrThrow({ where: { orderId: order.id } });
    expect(sub).toMatchObject({
      pointsDiscountMinor: 1000n,
      platformDiscountMinor: 1000n,
      sellerDiscountMinor: 0n,
      // Commission on items minus seller discounts only (CP-D4): 10 % of $40.00.
      commissionMinor: 400n,
    });
    expect(await balance(b.accountId)).toBe(500);
    const spend = await prisma.pointsEntry.findFirstOrThrow({
      where: { subOrderId: sub.id, kind: 'spend' },
    });
    expect(spend.points).toBe(-1000);

    // LP2: $30.00 paid for items → 30 points.
    await prisma.subOrder.update({ where: { id: sub.id }, data: { status: 'delivered' } });
    expect(await prisma.$transaction((tx) => earnPointsForParcel(tx, sub.id))).toBe(30);

    // LP5: the parcel's points come back once.
    expect(await prisma.$transaction((tx) => returnSpentPoints(tx, sub.id))).toBe(1000);
    expect(await balance(b.accountId)).toBe(1530);
  });

  it('balance spent elsewhere between review and place: 409 with the new total, nothing spent', async () => {
    const b = await buyerWith(600, 2);
    const view = await checkoutService.setPoints(b.accountId, b.sessionId, { points: 600 });
    expect(view.points?.applied).toBe(600);
    await prisma.$transaction((tx) =>
      adjustPoints(tx, {
        accountId: b.accountId,
        points: -200,
        staffAccountId: randomUUID(),
        reason: 'itest',
      }),
    );
    await checkoutService.holdStock(b.accountId, b.sessionId);
    // The evaluation lowers the points to what is left (400 < 500 minimum → 0): the total moves.
    await expect(
      checkoutService.placeOrder(b.accountId, b.sessionId, `idem-${randomUUID()}`, {
        paymentMethodType: 'cod',
        expectedGrandTotalMinor: view.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ code: 'TOTAL_CHANGED', status: 409 });
    expect(await balance(b.accountId)).toBe(400);
    expect(
      await prisma.pointsEntry.count({ where: { accountId: b.accountId, kind: 'spend' } }),
    ).toBe(0);
  });
});

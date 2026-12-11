import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { FakePaymentProvider } from '@shopnetic/payments';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ApiEnv } from '../config/env.js';
import { AuditService } from '../audit/audit.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { CouponService } from '../coupons/coupon.service.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { RedisService } from '../redis/redis.service.js';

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
  SELLER_APP_URL: 'http://localhost:3001',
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
  RETURN_WINDOW_DAYS: 14,
};

describe.skipIf(!hasDb)('Returns RT0 (integration)', () => {
  let prisma: PrismaClient;
  let checkoutService: CheckoutService;
  let redisService: RedisService;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-rt0-${stamp}-${x}`;

  let grandparentCatId: string;
  let childCatId: string;
  let sellerId: string;
  let buyerAccountId: string;
  let addressId: string;
  let variantId: string;
  let offerId: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const prismaSvc = prisma as PrismaService;
    redisService = new RedisService(testEnv);
    await redisService.onModuleInit();
    const audit = new AuditService(prismaSvc);
    const shippingService = new ShippingPriceService(prismaSvc, audit);
    const taxService = new TaxService(testEnv);
    const paymentProvider = new FakePaymentProvider();
    paymentProvider.onModuleInit();
    checkoutService = new CheckoutService(
      prismaSvc,
      shippingService,
      taxService,
      paymentProvider,
      audit,
      testEnv,
      redisService,
      new CouponService(prismaSvc, audit),
    );

    // Grandparent category (changedMindReturnable = false) -> child category (null = inherit)
    const gp = await prisma.category.create({
      data: {
        slug: s('gp'),
        nameI18n: { en: s('gp') },
        changedMindReturnable: false,
      },
    });
    grandparentCatId = gp.id;
    const gpLabel = gp.id.replace(/-/g, '');
    await prisma.$executeRawUnsafe(
      `UPDATE catalog.category SET path = $1::ltree WHERE id = $2::uuid`,
      gpLabel,
      gp.id,
    );

    const child = await prisma.category.create({
      data: {
        slug: s('child'),
        nameI18n: { en: s('child') },
        parentId: gp.id,
        changedMindReturnable: null,
      },
    });
    childCatId = child.id;
    const childLabel = `${gpLabel}.${child.id.replace(/-/g, '')}`;
    await prisma.$executeRawUnsafe(
      `UPDATE catalog.category SET path = $1::ltree WHERE id = $2::uuid`,
      childLabel,
      child.id,
    );

    const sellerAcc = await prisma.account.create({
      data: { email: `${s('seller')}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAcc.id,
        legalName: s('seller'),
        type: 'business',
        country: 'US',
        status: 'approved',
        shop: { create: { slug: s('seller'), displayName: 'RT0 Seller' } },
      },
    });
    sellerId = seller.id;
    const wh = await prisma.warehouse.create({
      data: {
        sellerId,
        name: s('wh'),
        isDefault: true,
        address: { country: 'US', state: 'TX', postalCode: '75201' },
      },
    });
    const prod = await prisma.product.create({
      data: {
        slug: s('prod'),
        titleI18n: { en: 'RT0 Product' },
        categoryId: childCatId,
        status: 'active',
        currency: 'USD',
      },
    });
    const variant = await prisma.variant.create({
      data: {
        productId: prod.id,
        skuCode: s('sku'),
        comboSignature: 'default',
        status: 'active',
      },
    });
    variantId = variant.id;
    const offer = await prisma.offer.create({
      data: {
        sellerId,
        variantId,
        priceMinor: 2500n,
        currency: 'USD',
        condition: 'new',
        status: 'active',
        handlingDays: 1,
        changedMindReturnable: true,
      },
    });
    offerId = offer.id;
    await prisma.stock.create({
      data: { offerId, warehouseId: wh.id, onHand: 10 },
    });

    const buyer = await prisma.account.create({
      data: {
        email: `${s('buyer')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
        emailVerifiedAt: new Date(),
      },
    });
    buyerAccountId = buyer.id;
    const addr = await prisma.address.create({
      data: {
        accountId: buyerAccountId,
        fullName: 'RT0 Buyer',
        phone: '+15125550100',
        line1: '301 W 2nd St',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
        country: 'US',
        isDefault: true,
      },
    });
    addressId = addr.id;
  });

  afterAll(async () => {
    await redisService.onModuleDestroy();
  });

  it('snapshots changedMindReturnable on order_line at placement and resists later category edits', async () => {
    // 1. Add item to cart and start checkout while grandparent category is false
    await prisma.cart.create({
      data: {
        accountId: buyerAccountId,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2500n,
            currency: 'USD',
            snapshot: { title: { en: 'RT0 Product' } },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyerAccountId);
    const addressed = await checkoutService.setAddress(buyerAccountId, session.id, addressId);
    await checkoutService.holdStock(buyerAccountId, session.id);

    const placed = await checkoutService.placeOrder(
      buyerAccountId,
      session.id,
      `rt0-place-${randomUUID()}`,
      { paymentMethodType: 'cod', expectedGrandTotalMinor: addressed.grandTotalMinor },
    );

    const subId = placed.order.subOrders[0]!.id;
    const orderLine = await prisma.orderLine.findFirstOrThrow({
      where: { subOrderId: subId },
    });
    expect(orderLine.changedMindReturnable).toBe(false);

    // 2. Edit grandparent category to allow changed-mind returns -> old orderLine stays false
    await prisma.category.update({
      where: { id: grandparentCatId },
      data: { changedMindReturnable: true },
    });
    const afterEdit = await prisma.orderLine.findUniqueOrThrow({
      where: { id: orderLine.id },
    });
    expect(afterEdit.changedMindReturnable).toBe(false);
  });

  it('partial unique index refuses a second open return_line on the same order_line, and allows after close', async () => {
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-261211-${randomUUID().slice(0, 6).toUpperCase()}`,
        accountId: buyerAccountId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: `rt0-idx-${randomUUID()}`,
        itemsSubtotalMinor: 2500n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 2500n,
        shippingAddress: { city: 'Austin' },
        subOrders: {
          create: {
            sellerId,
            sellerNameSnapshot: 'RT0 Seller',
            itemsSubtotalMinor: 2500n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 2500n,
            lines: {
              create: {
                offerId,
                variantId,
                productId: randomUUID(),
                titleSnapshot: { en: 'RT0 Item' },
                qty: 2,
                unitPriceMinor: 1250n,
                lineTotalMinor: 2500n,
                taxMinor: 0n,
              },
            },
          },
        },
      },
      include: { subOrders: { include: { lines: true } } },
    });
    const subOrderId = order.subOrders[0]!.id;
    const orderLineId = order.subOrders[0]!.lines[0]!.id;

    const r1 = await prisma.returnRequest.create({
      data: {
        returnNumber: `RT-261211-${randomUUID().slice(0, 6).toUpperCase()}`,
        orderId: order.id,
        subOrderId,
        buyerAccountId,
        sellerId,
        status: 'approved',
        resolution: 'refund',
        reasonKind: 'changed_mind',
      },
    });
    const r2 = await prisma.returnRequest.create({
      data: {
        returnNumber: `RT-261211-${randomUUID().slice(0, 6).toUpperCase()}`,
        orderId: order.id,
        subOrderId,
        buyerAccountId,
        sellerId,
        status: 'approved',
        resolution: 'refund',
        reasonKind: 'changed_mind',
      },
    });

    // First open return_line succeeds
    const rl1 = await prisma.returnLine.create({
      data: {
        returnId: r1.id,
        orderLineId,
        qty: 1,
        reason: 'no_longer_needed',
        isOpen: true,
      },
    });

    // Second open return_line on the same orderLineId must fail due to partial unique index
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "orders"."return_line" ("return_id", "order_line_id", "qty", "reason", "is_open")
         VALUES ($1::uuid, $2::uuid, 1, 'no_longer_needed'::"orders"."ReturnReason", true)`,
        r2.id,
        orderLineId,
      ),
    ).rejects.toThrow(/23505|already exists/i);

    // Mark first closed -> second open return_line now succeeds
    await prisma.returnLine.update({
      where: { id: rl1.id },
      data: { isOpen: false },
    });
    const rl2 = await prisma.returnLine.create({
      data: {
        returnId: r2.id,
        orderLineId,
        qty: 1,
        reason: 'no_longer_needed',
        isOpen: true,
      },
    });
    expect(rl2.isOpen).toBe(true);
  });
});

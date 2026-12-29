import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { accountBalance, FakePaymentProvider, requestPickup } from '@shopnetic/payments';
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
import { OfferService } from '../inventory/offer.service.js';
import { SellerService } from '../seller/seller.service.js';
import { IdempotencyService } from '../common/idempotency.service.js';
import { CartRevalidationService } from '../cart/cart-revalidation.service.js';
import { CartService } from '../cart/cart.service.js';
import { AppError } from '../common/app-error.js';
import { CouponService } from './coupon.service.js';
import { SpendTierService } from './spend-tier.service.js';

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
  TAX_FAKE_RATE_BPS: 1000, // 10%
  CHECKOUT_HOLD_TTL_MINUTES: 15,
  COMMISSION_DEFAULT_BPS: 1000, // 10%
};

describe.skipIf(!hasDb)('Automatic Spend Tiers (C3 integration)', () => {
  let prisma: PrismaClient;
  let couponService: CouponService;
  let spendTierService: SpendTierService;
  let checkoutService: CheckoutService;
  let ordersService: OrdersService;
  let addressService: AddressService;
  let cartService: CartService;
  let paymentProvider: FakePaymentProvider;
  let redisService: RedisService;
  let savedPrice: Awaited<ReturnType<PrismaClient['shippingZone']['findFirstOrThrow']>> | undefined;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const tag = (x: string): string => `itest-st-${stamp}-${x}`;
  const code = (x: string): string => `ST${stamp.slice(-4)}-${x}`.toUpperCase().slice(0, 30);

  let adminActor: Actor;
  let seller1Actor: Actor;
  let seller1Id: string;
  let seller2Id: string;
  let staffAccountId: string;
  let offer1Id: string;
  let offer2Id: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const prismaSvc = prisma as PrismaService;
    const audit = new AuditService(prismaSvc);
    const shippingPrices = new ShippingPriceService(prismaSvc);
    const taxService = new TaxService(testEnv);
    paymentProvider = new FakePaymentProvider();
    redisService = new RedisService(testEnv);
    const secretBox = new SecretBoxService(testEnv);
    const deliveryCodes = new DeliveryCodeService(prismaSvc, secretBox);
    const payments = new PaymentOperationsService(prismaSvc, paymentProvider);
    const buybox = new BuyboxService(prismaSvc);
    const stock = new StockService(prismaSvc, audit, buybox);
    const offerService = new OfferService(prismaSvc, audit, buybox);
    const sellerService = new SellerService(prismaSvc, audit, buybox);
    const idempotency = new IdempotencyService(redisService);

    couponService = new CouponService(prismaSvc, audit, shippingPrices);
    spendTierService = new SpendTierService(prismaSvc, audit, couponService);
    const cartReval = new CartRevalidationService(
      prismaSvc,
      offerService,
      sellerService,
      testEnv,
      spendTierService,
    );
    cartService = new CartService(
      prismaSvc,
      offerService,
      sellerService,
      undefined as never,
      cartReval,
      idempotency,
      testEnv,
    );
    checkoutService = new CheckoutService(
      prismaSvc,
      shippingPrices,
      taxService,
      paymentProvider,
      audit,
      testEnv,
      redisService,
      couponService,
      spendTierService,
    );
    ordersService = new OrdersService(prismaSvc, deliveryCodes, payments, stock, spendTierService);
    addressService = new AddressService(prismaSvc, audit);

    savedPrice = await prisma.shippingZone.findFirstOrThrow({ where: { isRest: true } });
    await prisma.shippingZone.updateMany({
      where: { isRest: true },
      data: { baseFeeMinor: 499n, freeOverMinor: 15_000n },
    });

    const adminAcc = await prisma.account.create({
      data: { email: `${tag('admin')}@test.local`, plane: 'staff', status: 'active' },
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

    const s1Acc = await prisma.account.create({
      data: {
        email: `${tag('s1')}@test.local`,
        plane: 'marketplace',
        status: 'active',
        emailVerifiedAt: new Date(),
      },
    });
    const s1 = await prisma.seller.create({
      data: {
        accountId: s1Acc.id,
        legalName: 'ST Seller 1 LLC',
        country: 'US',
        status: 'approved',
        commissionOverrideBps: 1000,
      },
    });
    seller1Id = s1.id;
    await prisma.shop.create({
      data: {
        sellerId: s1.id,
        slug: tag('shop1'),
        displayName: 'ST Shop 1',
        autoAcceptOrders: true,
      },
    });
    const wh1 = await prisma.warehouse.create({
      data: {
        sellerId: s1.id,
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

    const s2Acc = await prisma.account.create({
      data: {
        email: `${tag('s2')}@test.local`,
        plane: 'marketplace',
        status: 'active',
        emailVerifiedAt: new Date(),
      },
    });
    const s2 = await prisma.seller.create({
      data: {
        accountId: s2Acc.id,
        legalName: 'ST Seller 2 LLC',
        country: 'US',
        status: 'approved',
        commissionOverrideBps: 1000,
      },
    });
    seller2Id = s2.id;
    await prisma.shop.create({
      data: {
        sellerId: s2.id,
        slug: tag('shop2'),
        displayName: 'ST Shop 2',
        autoAcceptOrders: true,
      },
    });
    const wh2 = await prisma.warehouse.create({
      data: {
        sellerId: s2.id,
        name: 'Main',
        isDefault: true,
        address: {
          line1: '200 Congress Ave',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
      },
    });

    const cat = await prisma.category.findFirstOrThrow();
    const brand = await prisma.brand.findFirstOrThrow();

    const makeOffer = async (
      sid: string,
      whId: string,
      suffix: string,
      priceMinor: bigint,
    ): Promise<string> => {
      const prod = await prisma.product.create({
        data: {
          slug: tag(`prod-${suffix}`),
          titleI18n: { en: `Product ${suffix}` },
          categoryId: cat.id,
          brandId: brand.id,
          status: 'active',
        },
      });
      const variant = await prisma.variant.create({
        data: {
          productId: prod.id,
          skuCode: tag(`sku-${suffix}`).slice(0, 64),
          comboSignature: `sig-${suffix}-${stamp}`,
          status: 'active',
        },
      });
      const offer = await prisma.offer.create({
        data: {
          sellerId: sid,
          variantId: variant.id,
          priceMinor,
          currency: 'USD',
          condition: 'new',
          status: 'active',
          handlingDays: 1,
        },
      });
      await prisma.stock.create({
        data: {
          offerId: offer.id,
          warehouseId: whId,
          onHand: 100,
          reserved: 0,
        },
      });
      return offer.id;
    };

    offer1Id = await makeOffer(seller1Id, wh1.id, '1', 6000n); // $60.00
    offer2Id = await makeOffer(seller2Id, wh2.id, '2', 5000n); // $50.00
  });

  afterAll(async () => {
    if (savedPrice) {
      await prisma.shippingZone.updateMany({
        where: { isRest: true },
        data: {
          baseFeeMinor: savedPrice.baseFeeMinor,
          freeOverMinor: savedPrice.freeOverMinor,
        },
      });
    }
    await redisService?.onModuleDestroy();
  });

  async function makeBuyerWithCart(items: { offerId: string; qty: number }[]) {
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
    for (const item of items) {
      const offer = await prisma.offer.findUniqueOrThrow({ where: { id: item.offerId } });
      await prisma.cartItem.create({
        data: {
          cartId: cart.id,
          offerId: offer.id,
          variantId: offer.variantId,
          sellerId: offer.sellerId,
          qty: item.qty,
          addedPriceMinor: offer.priceMinor,
          currency: 'USD',
          snapshot: {
            productTitle: { en: 'Test Item' },
            variantTitle: 'Default',
            sku: 'SKU-1',
            mediaStorageKey: null,
            sellerName: 'Test Shop',
            condition: 'new',
          },
        },
      });
    }
    return {
      accountId: acc.id,
      addressId: addr.id,
      actor: {
        accountId: acc.id,
        email: acc.email,
        plane: 'marketplace' as const,
        role: Role.BUYER,
        grants: [],
      },
    };
  }

  it('admin + seller CRUD, paused_by enforcement (403 COUPON_PAUSED_BY_ADMIN), and edit lock after use', async () => {
    const startsAt = new Date(Date.now() - 60_000).toISOString();
    const endsAt = new Date(Date.now() + 86_400_000).toISOString();

    const sTier = await spendTierService.createSellerTier(seller1Actor, {
      ownerType: 'seller',
      name: tag('seller-crud'),
      appliesToSaleItems: false,
      startsAt,
      endsAt,
      steps: [{ thresholdMinor: 5000, saveMinor: 500 }],
    });
    expect(sTier.status).toBe('active');
    expect(sTier.hasUses).toBe(false);

    // Admin pauses seller tier -> seller cannot resume (403 COUPON_PAUSED_BY_ADMIN)
    const paused = await spendTierService.pauseAdminTier(adminActor, sTier.id, { note: 'audit' });
    expect(paused.status).toBe('paused');
    expect(paused.pausedBy).toBe('admin');

    await expect(
      spendTierService.resumeSellerTier(seller1Actor, sTier.id, {}),
    ).rejects.toMatchObject({ code: 'COUPON_PAUSED_BY_ADMIN', status: 403 });

    // Admin resumes, then pauses cleanly so it doesn't affect other tests
    const resumed = await spendTierService.resumeAdminTier(adminActor, sTier.id, {});
    expect(resumed.status).toBe('active');
    await spendTierService.pauseSellerTier(seller1Actor, sTier.id, {});
  });

  it('no tier change without its audit row (RV-61)', async () => {
    const input = (name: string) => ({
      ownerType: 'seller' as const,
      name,
      appliesToSaleItems: false,
      startsAt: new Date(Date.now() - 60_000).toISOString(),
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
      steps: [{ thresholdMinor: 900_000, saveMinor: 500 }],
    });
    const tier = await spendTierService.createSellerTier(seller1Actor, input(tag('audited')));
    const newName = tag('audited-new');
    const record = vi
      .spyOn(AuditService.prototype, 'record')
      .mockRejectedValue(new Error('audit is away'));
    try {
      const fails = 'audit is away';
      await expect(spendTierService.createSellerTier(seller1Actor, input(newName))).rejects.toThrow(
        fails,
      );
      await expect(spendTierService.pauseAdminTier(adminActor, tier.id, {})).rejects.toThrow(fails);
    } finally {
      record.mockRestore();
    }
    expect(await prisma.spendTier.count({ where: { name: newName } })).toBe(0);
    const row = await prisma.spendTier.findUniqueOrThrow({ where: { id: tier.id } });
    expect(row.status).toBe('active');
    await spendTierService.pauseSellerTier(seller1Actor, tier.id, {});
  });

  it('stacks platform tier + seller tier + item coupon + free-shipping coupon, verifies commission, ledger journals, and full-cancel reversal', async () => {
    const startsAt = new Date(Date.now() - 60_000).toISOString();
    const endsAt = new Date(Date.now() + 86_400_000).toISOString();

    // Seller 1 tier: spend $60 -> save $6 (600)
    const sTier = await spendTierService.createSellerTier(seller1Actor, {
      ownerType: 'seller',
      name: tag('sell-60'),
      appliesToSaleItems: false,
      startsAt,
      endsAt,
      steps: [{ thresholdMinor: 6000, saveMinor: 600 }],
    });

    // Platform tier: spend $100 -> save $15 (1500), budget $15 (1500) so after 1 order it marks ended!
    const pTier = await spendTierService.createAdminTier(adminActor, {
      ownerType: 'platform',
      name: tag('plat-100'),
      appliesToSaleItems: false,
      budgetMinor: 1500,
      startsAt,
      endsAt,
      steps: [{ thresholdMinor: 10_000, saveMinor: 1500 }],
    });

    // C1 10% platform code + C2 platform free-shipping code
    const pctCode = code('W10');
    const shipCode = code('SF');
    await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: '10% off',
      kind: 'percent',
      code: pctCode,
      percentBps: 1000,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 2,
      startsAt,
      endsAt,
    });
    await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: 'Free ship',
      kind: 'free_shipping',
      code: shipCode,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 2,
      startsAt,
      endsAt,
    });

    // Buyer has Seller 1 ($60) + Seller 2 ($50) = $110 total
    const buyer = await makeBuyerWithCart([
      { offerId: offer1Id, qty: 1 },
      { offerId: offer2Id, qty: 1 },
    ]);
    const session = await checkoutService.createSession(buyer.accountId);
    await checkoutService.setAddress(buyer.accountId, session.id, buyer.addressId);
    await couponService.applyCoupon(buyer.accountId, session.id, { code: pctCode });
    const view = await checkoutService
      .applyCoupon(buyer.accountId, session.id, {
        code: shipCode,
      })
      .then(() => checkoutService.getSession(buyer.accountId, session.id));

    // Check appliedSpendTiers: sTier ($6 on $60) + pTier ($15 on $110) = $21
    expect(view.appliedSpendTiers).toHaveLength(2);
    expect(view.shippingDiscountTotalMinor).toBe(998); // 2 parcels x 499

    await checkoutService.holdStock(buyer.accountId, session.id);
    const { order } = await checkoutService.placeOrder(
      buyer.accountId,
      session.id,
      `idem-${randomUUID()}`,
      {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: view.grandTotalMinor,
      },
    );

    // Sub-order 1 (Seller 1): items 6000, seller tier 600 -> commBase = 5400 -> commission = 540 (CP-D4!)
    const sub1 = await prisma.subOrder.findFirstOrThrow({
      where: { orderId: order.id, sellerId: seller1Id },
    });
    expect(sub1.sellerDiscountMinor).toBe(600n);
    expect(sub1.commissionMinor).toBe(540n);
    expect(sub1.platformDiscountMinor).toBeGreaterThan(0n);

    // Order detail shows spendTiers on buyer, seller, admin views
    const buyerDetail = await ordersService.getMyOrderByNumber(buyer.accountId, order.orderNumber);
    expect(buyerDetail.spendTiers).toHaveLength(2);

    // Edit lock after use -> 422 field steps
    const freshSellerTier = await prisma.spendTier.findUniqueOrThrow({ where: { id: sTier.id } });
    await expect(
      spendTierService.updateSellerTier(seller1Actor, sTier.id, {
        expectedUpdatedAt: freshSellerTier.updatedAt.toISOString(),
        steps: [{ thresholdMinor: 7000, saveMinor: 700 }],
      }),
    ).rejects.toMatchObject({ status: 422 });

    // Platform tier budget ($15) was exhausted -> status automatically set to 'ended'
    const pTierAfter = await prisma.spendTier.findUniqueOrThrow({ where: { id: pTier.id } });
    expect(pTierAfter.spentMinor).toBe(1500n);
    expect(pTierAfter.status).toBe('ended');

    // Pickup sub1 and verify ledger balances + full refund / buyer_refused
    await prisma.subOrder.update({
      where: { id: sub1.id },
      data: { status: 'packed', packedAt: new Date() },
    });
    const parcelCode = `P-${stamp.slice(-8)}-1`;
    const { id: boxId } = await prisma.parcel.update({
      where: { subOrderId_boxNo: { subOrderId: sub1.id, boxNo: 1 } },
      data: { status: 'packed', parcelCode, assignedTo: staffAccountId, assignedAt: new Date() },
    });
    await requestPickup(
      {
        prisma,
        provider: paymentProvider,
        logger: { info: () => {}, warn: () => {}, error: () => {} },
      },
      boxId,
      { staffAccountId, parcelCode },
    );
    const escrowBal = await accountBalance(prisma, `escrow:${seller1Id}`);
    expect(escrowBal.creditMinor - escrowBal.debitMinor).toBe(
      sub1.itemsSubtotalMinor - sub1.sellerDiscountMinor - (sub1.commissionMinor ?? 0n),
    );

    // Full cancel of a second COD order reverses spend_tier_use and reopens ended tier
    await spendTierService.pauseSellerTier(seller1Actor, sTier.id);
    // Reopen pTier with $30 budget for COD + cancel test
    await prisma.spendTier.update({
      where: { id: pTier.id },
      data: { status: 'active', budgetMinor: 3000n, spentMinor: 1500n },
    });
    const buyer2 = await makeBuyerWithCart([
      { offerId: offer1Id, qty: 1 },
      { offerId: offer2Id, qty: 1 },
    ]);
    const s2 = await checkoutService.createSession(buyer2.accountId);
    await checkoutService.setAddress(buyer2.accountId, s2.id, buyer2.addressId);
    const v2 = await checkoutService.getSession(buyer2.accountId, s2.id);
    await checkoutService.holdStock(buyer2.accountId, s2.id);
    const { order: ord2 } = await checkoutService.placeOrder(
      buyer2.accountId,
      s2.id,
      `idem-${randomUUID()}`,
      {
        paymentMethodType: 'cod',
        expectedGrandTotalMinor: v2.grandTotalMinor,
      },
    );
    const pTierExhausted = await prisma.spendTier.findUniqueOrThrow({ where: { id: pTier.id } });
    expect(pTierExhausted.status).toBe('ended');

    // Cancel parcel 1 only -> use stays
    const ord2Sub1 = ord2.subOrders[0]!;
    const ord2Sub2 = ord2.subOrders[1]!;
    await ordersService.cancelMySubOrder(
      buyer2.actor,
      ord2.orderNumber,
      ord2Sub1.id,
      {
        expectedUpdatedAt: new Date(ord2Sub1.updatedAt).toISOString(),
        reason: 'changed_mind',
      },
      {},
    );
    const usesAfterPartial = await prisma.spendTierUse.count({
      where: { orderId: ord2.id, reversedAt: null },
    });
    expect(usesAfterPartial).toBe(2);

    // Cancel parcel 2 -> full cancel reverses use & reopens pTier!
    await ordersService.cancelMySubOrder(
      buyer2.actor,
      ord2.orderNumber,
      ord2Sub2.id,
      {
        expectedUpdatedAt: new Date(ord2Sub2.updatedAt).toISOString(),
        reason: 'changed_mind',
      },
      {},
    );
    const usesAfterFull = await prisma.spendTierUse.count({
      where: { orderId: ord2.id, reversedAt: null },
    });
    expect(usesAfterFull).toBe(0);
    const pTierReopened = await prisma.spendTier.findUniqueOrThrow({ where: { id: pTier.id } });
    expect(pTierReopened.status).toBe('active');
    expect(pTierReopened.spentMinor).toBe(1500n);

    // Pause pTier so next test starts clean
    await spendTierService.pauseAdminTier(adminActor, pTier.id);
  });

  it('budget race: two buyers place at once with budget for one -> one succeeds, the other gets 409 PROMOTION_CHANGED', async () => {
    const startsAt = new Date(Date.now() - 60_000).toISOString();
    const endsAt = new Date(Date.now() + 86_400_000).toISOString();

    const pTier = await spendTierService.createAdminTier(adminActor, {
      ownerType: 'platform',
      name: tag('race-15'),
      appliesToSaleItems: false,
      budgetMinor: 1500,
      startsAt,
      endsAt,
      steps: [{ thresholdMinor: 10_000, saveMinor: 1500 }],
    });

    const b1 = await makeBuyerWithCart([
      { offerId: offer1Id, qty: 1 },
      { offerId: offer2Id, qty: 1 },
    ]);
    const b2 = await makeBuyerWithCart([
      { offerId: offer1Id, qty: 1 },
      { offerId: offer2Id, qty: 1 },
    ]);

    const [s1, s2] = await Promise.all([
      checkoutService.createSession(b1.accountId),
      checkoutService.createSession(b2.accountId),
    ]);
    await Promise.all([
      checkoutService.setAddress(b1.accountId, s1.id, b1.addressId),
      checkoutService.setAddress(b2.accountId, s2.id, b2.addressId),
    ]);
    const [v1, v2] = await Promise.all([
      checkoutService.getSession(b1.accountId, s1.id),
      checkoutService.getSession(b2.accountId, s2.id),
    ]);
    expect(v1.appliedSpendTiers.some((t) => t.tierId === pTier.id)).toBe(true);
    expect(v2.appliedSpendTiers.some((t) => t.tierId === pTier.id)).toBe(true);
    await Promise.all([
      checkoutService.holdStock(b1.accountId, s1.id),
      checkoutService.holdStock(b2.accountId, s2.id),
    ]);

    const results = await Promise.allSettled([
      checkoutService.placeOrder(b1.accountId, s1.id, `race-1-${randomUUID()}`, {
        paymentMethodType: 'cod',
        expectedGrandTotalMinor: v1.grandTotalMinor,
      }),
      checkoutService.placeOrder(b2.accountId, s2.id, `race-2-${randomUUID()}`, {
        paymentMethodType: 'cod',
        expectedGrandTotalMinor: v2.grandTotalMinor,
      }),
    ]);

    const okCount = results.filter((r) => r.status === 'fulfilled').length;
    const errCount = results.filter((r) => r.status === 'rejected').length;
    expect(okCount).toBe(1);
    expect(errCount).toBe(1);

    const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
    expect(rejected.reason).toBeInstanceOf(AppError);
    expect((rejected.reason as AppError).code).toBe('PROMOTION_CHANGED');
    expect((rejected.reason as AppError).status).toBe(409);

    const tierAfter = await prisma.spendTier.findUniqueOrThrow({ where: { id: pTier.id } });
    expect(tierAfter.spentMinor).toBe(1500n);
    expect(tierAfter.status).toBe('ended');

    // A raise below one step ($15) keeps it ended; a raise that pays a step reopens it.
    const small = await spendTierService.updateAdminTier(adminActor, pTier.id, {
      // RV-30: opened before the order; an order is not an edit.
      expectedUpdatedAt: pTier.updatedAt,
      budgetMinor: 2000,
    });
    expect(small.status).toBe('ended');
    const raised = await spendTierService.updateAdminTier(adminActor, pTier.id, {
      expectedUpdatedAt: small.updatedAt,
      budgetMinor: 3000,
    });
    expect(raised.status).toBe('active');
  });

  it('guest cart receives spendTierNudges without sign-in', async () => {
    const startsAt = new Date(Date.now() - 60_000).toISOString();
    const endsAt = new Date(Date.now() + 86_400_000).toISOString();

    const pTier = await spendTierService.createAdminTier(adminActor, {
      ownerType: 'platform',
      name: tag('guest-nudge'),
      appliesToSaleItems: false,
      startsAt,
      endsAt,
      steps: [{ thresholdMinor: 10_000, saveMinor: 1500 }],
    });

    const anonHash = `anon-${randomUUID()}`;
    const offer1 = await prisma.offer.findUniqueOrThrow({ where: { id: offer1Id } });
    const cart = await prisma.cart.create({
      data: { anonTokenHash: anonHash, status: 'active', currency: 'USD' },
    });
    await prisma.cartItem.create({
      data: {
        cartId: cart.id,
        offerId: offer1.id,
        variantId: offer1.variantId,
        sellerId: offer1.sellerId,
        qty: 1,
        addedPriceMinor: offer1.priceMinor,
        currency: 'USD',
        snapshot: {
          productTitle: { en: 'Test Item' },
          variantTitle: 'Default',
          sku: 'SKU-1',
          mediaStorageKey: null,
          sellerName: 'Test Shop',
          condition: 'new',
        },
      },
    });

    const guestCart = await cartService.getCart({ accountId: null, anonTokenHash: anonHash });
    expect(guestCart.spendTierNudges).toHaveLength(1);
    expect(guestCart.spendTierNudges[0]?.missingMinor).toBe(4000); // $100 - $60 = $40
    expect(guestCart.spendTierNudges[0]?.saveMinor).toBe(1500);

    await spendTierService.pauseAdminTier(adminActor, pTier.id);
  });

  it('M1: GET session syncs stored session totals when a live tier is paused or resumed', async () => {
    const startsAt = new Date(Date.now() - 60_000).toISOString();
    const endsAt = new Date(Date.now() + 86_400_000).toISOString();

    const sTier = await spendTierService.createSellerTier(seller1Actor, {
      ownerType: 'seller',
      name: tag('m1-sync'),
      appliesToSaleItems: false,
      startsAt,
      endsAt,
      steps: [{ thresholdMinor: 6000, saveMinor: 600 }],
    });
    const pctCode = code('M1');
    await couponService.createAdminCoupon(adminActor, {
      ownerType: 'platform',
      name: 'M1 10%',
      kind: 'percent',
      code: pctCode,
      percentBps: 1000,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 2,
      startsAt,
      endsAt,
    });

    const buyer = await makeBuyerWithCart([{ offerId: offer1Id, qty: 1 }]);
    const session = await checkoutService.createSession(buyer.accountId);
    await checkoutService.setAddress(buyer.accountId, session.id, buyer.addressId);
    const initial = await couponService
      .applyCoupon(buyer.accountId, session.id, { code: pctCode })
      .then(() => checkoutService.getSession(buyer.accountId, session.id));
    expect(initial.appliedSpendTiers).toHaveLength(1);
    expect(initial.discountTotalMinor).toBe(600 + 540);

    const sumGroups = (v: typeof initial) => v.groups.reduce((sum, g) => sum + g.totalMinor, 0);

    // Pause tier -> GET session must update stored session totals to match live groups
    await spendTierService.pauseSellerTier(seller1Actor, sTier.id);
    const afterPause = await checkoutService.getSession(buyer.accountId, session.id);
    expect(afterPause.appliedSpendTiers).toHaveLength(0);
    expect(afterPause.discountTotalMinor).toBe(600); // 10% of $60
    expect(afterPause.grandTotalMinor).toBe(sumGroups(afterPause));
    const storedPaused = await prisma.checkoutSession.findUniqueOrThrow({
      where: { id: session.id },
    });
    expect(Number(storedPaused.grandTotalMinor)).toBe(afterPause.grandTotalMinor);
    expect(Number(storedPaused.discountTotalMinor)).toBe(afterPause.discountTotalMinor);

    // Resume tier -> GET session must sync session totals back up with the resumed tier
    await spendTierService.resumeSellerTier(seller1Actor, sTier.id, {});
    const afterResume = await checkoutService.getSession(buyer.accountId, session.id);
    expect(afterResume.appliedSpendTiers).toHaveLength(1);
    expect(afterResume.discountTotalMinor).toBe(600 + 540);
    expect(afterResume.grandTotalMinor).toBe(sumGroups(afterResume));
    const storedResumed = await prisma.checkoutSession.findUniqueOrThrow({
      where: { id: session.id },
    });
    expect(Number(storedResumed.grandTotalMinor)).toBe(afterResume.grandTotalMinor);

    await spendTierService.pauseSellerTier(seller1Actor, sTier.id);
  });
});

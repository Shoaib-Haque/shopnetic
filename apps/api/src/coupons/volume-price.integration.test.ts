import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { FakePaymentProvider } from '@shopnetic/payments';
import type { ApiEnv } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { RedisService } from '../redis/redis.service.js';
import { AddressService } from '../identity/address.service.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { OfferService } from '../inventory/offer.service.js';
import { SellerService } from '../seller/seller.service.js';
import { IdempotencyService } from '../common/idempotency.service.js';
import { CartRevalidationService } from '../cart/cart-revalidation.service.js';
import { CartService } from '../cart/cart.service.js';
import { CouponService } from './coupon.service.js';
import { SpendTierService } from './spend-tier.service.js';
import { BogoDealService } from './bogo-deal.service.js';
import { VolumePriceService } from './volume-price.service.js';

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

describe.skipIf(!hasDb)('Seller volume prices (C5 integration)', () => {
  let prisma: PrismaClient;
  let couponService: CouponService;
  let dealService: BogoDealService;
  let volumeService: VolumePriceService;
  let checkoutService: CheckoutService;
  let addressService: AddressService;
  let cartService: CartService;
  let redisService: RedisService;
  let savedPrice: Awaited<ReturnType<PrismaClient['shippingZone']['findFirstOrThrow']>> | undefined;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const tag = (x: string): string => `itest-vp-${stamp}-${x}`;

  let adminActor: Actor;
  let sellerActor: Actor;
  let otherSellerActor: Actor;
  let sellerId: string;
  /** Seller 1: tee in two variants ($20.00 and $24.00), cap $10.00 with a $8.50 sale. */
  const offers = { teeA: '', teeB: '', cap: '' };
  let teeProductId = '';
  let capProductId = '';
  let otherProductId = '';

  beforeAll(async () => {
    prisma = getPrismaClient();
    const prismaSvc = prisma as PrismaService;
    const audit = new AuditService(prismaSvc);
    const shippingPrices = new ShippingPriceService(prismaSvc);
    const paymentProvider = new FakePaymentProvider();
    redisService = new RedisService(testEnv);
    const buybox = new BuyboxService(prismaSvc);
    const offerService = new OfferService(prismaSvc, audit, buybox);
    const sellerService = new SellerService(prismaSvc, audit, buybox);
    couponService = new CouponService(prismaSvc, audit, shippingPrices);
    const spendTierService = new SpendTierService(prismaSvc, audit, couponService);
    dealService = new BogoDealService(prismaSvc, audit, couponService);
    volumeService = new VolumePriceService(prismaSvc, audit, couponService);
    const cartReval = new CartRevalidationService(
      prismaSvc,
      offerService,
      sellerService,
      testEnv,
      spendTierService,
      dealService,
    );
    cartService = new CartService(
      prismaSvc,
      offerService,
      sellerService,
      undefined as never,
      cartReval,
      new IdempotencyService(redisService),
      testEnv,
    );
    checkoutService = new CheckoutService(
      prismaSvc,
      shippingPrices,
      new TaxService(testEnv),
      paymentProvider,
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

    const adminAcc = await prisma.account.create({
      data: { email: `${tag('admin')}@test.local`, plane: 'staff', status: 'active' },
    });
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

    const makeSeller = async (n: string) => {
      const acc = await prisma.account.create({
        data: {
          email: `${tag(`s${n}`)}@test.local`,
          plane: 'marketplace',
          status: 'active',
          emailVerifiedAt: new Date(),
        },
      });
      const seller = await prisma.seller.create({
        data: {
          accountId: acc.id,
          legalName: `VP Seller ${n} LLC`,
          country: 'US',
          status: 'approved',
          commissionOverrideBps: 1000,
        },
      });
      await prisma.shop.create({
        data: {
          sellerId: seller.id,
          slug: tag(`shop${n}`),
          displayName: `VP Shop ${n}`,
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
      const actor: Actor = {
        accountId: acc.id,
        plane: 'marketplace',
        grants: [
          {
            role: Role.SELLER,
            scopeType: 'seller',
            scopeId: seller.id,
            permissions: [
              Permission.SELLER_CATALOG_MANAGE,
              Permission.COUPON_SELLER_MANAGE,
              Permission.SELLER_ORDER_FULFIL,
            ],
          },
        ],
      };
      return { sellerId: seller.id, warehouseId: wh.id, actor };
    };
    const one = await makeSeller('1');
    const two = await makeSeller('2');
    sellerId = one.sellerId;
    sellerActor = one.actor;
    otherSellerActor = two.actor;

    const cat = await prisma.category.findFirstOrThrow();
    const brand = await prisma.brand.findFirstOrThrow();
    const makeProduct = async (suffix: string) =>
      prisma.product.create({
        data: {
          slug: tag(`prod-${suffix}`),
          titleI18n: { en: `VP ${suffix}` },
          categoryId: cat.id,
          brandId: brand.id,
          status: 'active',
        },
      });
    const makeOffer = async (
      productId: string,
      seller: { sellerId: string; warehouseId: string },
      suffix: string,
      priceMinor: bigint,
      salePriceMinor: bigint | null = null,
    ) => {
      const variant = await prisma.variant.create({
        data: {
          productId,
          skuCode: tag(`sku-${suffix}`).slice(0, 64),
          comboSignature: `sig-${suffix}-${stamp}`,
          status: 'active',
        },
      });
      const offer = await prisma.offer.create({
        data: {
          sellerId: seller.sellerId,
          variantId: variant.id,
          priceMinor,
          salePriceMinor,
          currency: 'USD',
          condition: 'new',
          status: 'active',
          handlingDays: 1,
        },
      });
      await prisma.stock.create({
        data: { offerId: offer.id, warehouseId: seller.warehouseId, onHand: 200, reserved: 0 },
      });
      return offer.id;
    };
    const tee = await makeProduct('tee');
    const cap = await makeProduct('cap');
    const other = await makeProduct('other');
    teeProductId = tee.id;
    capProductId = cap.id;
    otherProductId = other.id;
    offers.teeA = await makeOffer(tee.id, one, 'tee-a', 2000n);
    offers.teeB = await makeOffer(tee.id, one, 'tee-b', 2400n);
    offers.cap = await makeOffer(cap.id, one, 'cap', 1000n, 850n);
    await makeOffer(other.id, two, 'other', 3000n);
  });

  afterEach(async () => {
    await prisma.volumePrice.updateMany({
      where: { sellerId, status: 'active' },
      data: { status: 'paused', pausedBy: 'admin' },
    });
    await prisma.bogoDeal.updateMany({
      where: { name: { startsWith: tag('') }, status: 'active' },
      data: { status: 'paused', pausedBy: 'admin' },
    });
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
          addedPriceMinor: offer.salePriceMinor ?? offer.priceMinor,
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
    return { accountId: acc.id, addressId: addr.id };
  }

  async function freshRule(
    steps = [
      { minQty: 3, percentBps: 500 },
      { minQty: 5, percentBps: 1000 },
    ],
  ) {
    await prisma.volumePrice.updateMany({
      where: { sellerId, productId: teeProductId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    return volumeService.createSeller(sellerActor, { productId: teeProductId, steps });
  }

  it('create: rules checked, one live rule per product, audited, search event written (VP1, VP2, VP8, VP10)', async () => {
    const rule = await freshRule();
    expect(rule).toMatchObject({
      status: 'active',
      scheduled: false,
      startsAt: null,
      endsAt: null,
    });
    expect(rule.steps).toEqual([
      { minQty: 3, percentBps: 500 },
      { minQty: 5, percentBps: 1000 },
    ]);

    await expect(
      volumeService.createSeller(sellerActor, {
        productId: teeProductId,
        steps: [{ minQty: 2, percentBps: 100 }],
      }),
    ).rejects.toMatchObject({ code: 'VOLUME_PRICE_EXISTS', status: 409 });
    // Another seller's product, or one this seller does not sell.
    await expect(
      volumeService.createSeller(sellerActor, {
        productId: otherProductId,
        steps: [{ minQty: 2, percentBps: 100 }],
      }),
    ).rejects.toMatchObject({ status: 422 });
    // Another seller cannot read it (looks missing).
    await expect(volumeService.getSeller(otherSellerActor, rule.id)).rejects.toMatchObject({
      status: 404,
    });

    const options = await volumeService.listSellerProductOptions(sellerActor, { limit: 50 });
    expect(options.map((o) => o.productId)).toContain(capProductId);
    expect(options.map((o) => o.productId)).not.toContain(teeProductId);

    const audit = await prisma.auditEvent.findFirstOrThrow({
      where: { targetId: rule.id, action: 'coupons.volume_price_created' },
    });
    expect(audit.after).toMatchObject({ product: 'VP tee', steps: '3+ 5%, 5+ 10%' });
    const outbox = await prisma.inventoryOutbox.findFirst({
      where: { aggregateId: teeProductId, eventType: 'offer.volume_price_changed' },
    });
    expect(outbox).not.toBeNull();
  });

  it('no volume price change without its audit row (RV-61)', async () => {
    const rule = await freshRule();
    const record = vi
      .spyOn(AuditService.prototype, 'record')
      .mockRejectedValue(new Error('audit is away'));
    try {
      const fails = 'audit is away';
      await expect(volumeService.pauseSeller(sellerActor, rule.id)).rejects.toThrow(fails);
      await expect(volumeService.deleteSeller(sellerActor, rule.id)).rejects.toThrow(fails);
      await expect(
        volumeService.createSeller(sellerActor, {
          productId: capProductId,
          steps: [{ minQty: 2, percentBps: 100 }],
        }),
      ).rejects.toThrow(fails);
    } finally {
      record.mockRestore();
    }
    expect(await prisma.volumePrice.findUniqueOrThrow({ where: { id: rule.id } })).toMatchObject({
      status: 'active',
      deletedAt: null,
    });
    expect(await prisma.volumePrice.count({ where: { productId: capProductId } })).toBe(0);
  });

  it('cart: variants count together, struck list price, nudge, no price alert (VP3, VP5, VP9)', async () => {
    await freshRule();
    const buyer = await makeBuyerWithCart([
      { offerId: offers.teeA, qty: 2 },
      { offerId: offers.teeB, qty: 1 },
    ]);
    const cart = await cartService.getCart({ accountId: buyer.accountId, anonTokenHash: null });
    const lines = cart.groups.flatMap((g) => g.items);
    const a = lines.find((l) => l.offerId === offers.teeA)!;
    const b = lines.find((l) => l.offerId === offers.teeB)!;
    // 3 units reach 5 %: $20.00 → $19.00, $24.00 → $22.80.
    expect(a).toMatchObject({ unitPriceMinor: 1900, listUnitPriceMinor: 2000, volumeBps: 500 });
    expect(b).toMatchObject({ unitPriceMinor: 2280, listUnitPriceMinor: 2400, volumeBps: 500 });
    expect(cart.subtotalMinor).toBe(1900 * 2 + 2280);
    expect(cart.volumeNudges).toEqual([
      expect.objectContaining({
        productId: teeProductId,
        missingQty: 2,
        nextBps: 1000,
        currentBps: 500,
      }),
    ]);
    expect(lines.flatMap((l) => l.alerts)).toEqual([]);
    expect(cart.unacknowledgedAlerts).toEqual([]);
  });

  it('checkout and order: volume is the price; a deal and commission work on it (CP-D38, VP6)', async () => {
    await freshRule();
    const deal = await dealService.createSellerDeal(sellerActor, {
      ownerType: 'seller',
      name: tag('3for2'),
      buyQty: 2,
      getQty: 1,
      rewardKind: 'free',
      appliesToSaleItems: false,
      startsAt: new Date(Date.now() - 60_000).toISOString(),
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
      buyProductIds: [teeProductId],
      getProductIds: [teeProductId],
    });
    const buyer = await makeBuyerWithCart([{ offerId: offers.teeA, qty: 5 }]);
    const session = await checkoutService.createSession(buyer.accountId);
    await checkoutService.setAddress(buyer.accountId, session.id, buyer.addressId);
    const view = await checkoutService.getSession(buyer.accountId, session.id);
    const line = view.groups[0]!.lines[0]!;
    // 5 units: 10 % → $18.00 each; the deal makes one unit free at that price.
    expect(line).toMatchObject({ unitPriceMinor: 1800, listUnitPriceMinor: 2000, volumeBps: 1000 });
    expect(line.dealDiscountMinor).toBe(1800);
    expect(view.itemsSubtotalMinor).toBe(9000);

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
    const sub = await prisma.subOrder.findFirstOrThrow({
      where: { orderId: order.id },
      include: { lines: true },
    });
    expect(sub.lines[0]).toMatchObject({
      unitPriceMinor: 1800n,
      listUnitPriceMinor: 2000n,
      volumeBps: 1000,
      onSale: false,
    });
    expect(sub.itemsSubtotalMinor).toBe(9000n);
    // Commission (10 %) on the volume price after the seller-paid deal: (9000 − 1800) × 10 %.
    expect(sub.commissionMinor).toBe(720n);
    expect(deal.id).toBeTruthy();
  });

  it('sale lower than the volume price keeps the sale (CP-D37)', async () => {
    await prisma.volumePrice.updateMany({
      where: { sellerId, productId: capProductId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    await volumeService.createSeller(sellerActor, {
      productId: capProductId,
      steps: [{ minQty: 2, percentBps: 500 }],
    });
    const buyer = await makeBuyerWithCart([{ offerId: offers.cap, qty: 2 }]);
    const cart = await cartService.getCart({ accountId: buyer.accountId, anonTokenHash: null });
    const cap = cart.groups[0]!.items[0]!;
    // 5 % off $10.00 = $9.50; the $8.50 sale is lower, so it stays.
    expect(cap).toMatchObject({ unitPriceMinor: 850, volumeBps: 0, listUnitPriceMinor: null });
  });

  it('pause between review and place: 409 TOTAL_CHANGED with the new total (VP5)', async () => {
    const rule = await freshRule();
    const buyer = await makeBuyerWithCart([{ offerId: offers.teeA, qty: 3 }]);
    const session = await checkoutService.createSession(buyer.accountId);
    await checkoutService.setAddress(buyer.accountId, session.id, buyer.addressId);
    const view = await checkoutService.getSession(buyer.accountId, session.id);
    expect(view.itemsSubtotalMinor).toBe(5700);
    await volumeService.pauseSeller(sellerActor, rule.id);
    await checkoutService.holdStock(buyer.accountId, session.id);
    await expect(
      checkoutService.placeOrder(buyer.accountId, session.id, `idem-${randomUUID()}`, {
        paymentMethodType: 'cod',
        expectedGrandTotalMinor: view.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ code: 'TOTAL_CHANGED', status: 409 });
    const lines = await prisma.checkoutLine.findMany({ where: { sessionId: session.id } });
    expect(lines[0]).toMatchObject({ unitPriceMinor: 2000n, volumeBps: 0 });
  });

  it('dates, admin pause, edit conflict, delete and restore (CP-D39, CP-D41, VP4)', async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const rule = await freshRule();
    const scheduled = await volumeService.updateSeller(sellerActor, rule.id, {
      expectedUpdatedAt: rule.updatedAt,
      startsAt: future,
    });
    expect(scheduled).toMatchObject({ status: 'active', scheduled: true });
    const buyer = await makeBuyerWithCart([{ offerId: offers.teeA, qty: 5 }]);
    let cart = await cartService.getCart({ accountId: buyer.accountId, anonTokenHash: null });
    expect(cart.groups[0]!.items[0]!.volumeBps).toBe(0);

    // Stale edit.
    await expect(
      volumeService.updateSeller(sellerActor, rule.id, {
        expectedUpdatedAt: rule.updatedAt,
        startsAt: null,
      }),
    ).rejects.toMatchObject({ status: 409 });
    const live = await volumeService.updateSeller(sellerActor, rule.id, {
      expectedUpdatedAt: scheduled.updatedAt,
      startsAt: null,
    });
    cart = await cartService.getCart({ accountId: buyer.accountId, anonTokenHash: null });
    expect(cart.groups[0]!.items[0]!.volumeBps).toBe(1000);
    const edited = await prisma.auditEvent.findFirstOrThrow({
      where: { targetId: rule.id, action: 'coupons.volume_price_updated' },
      orderBy: { createdAt: 'desc' },
    });
    expect(edited.after).toMatchObject({ startsAt: null });
    expect(edited.after).not.toHaveProperty('steps');

    // Admin pause: the seller cannot resume it.
    await volumeService.pauseAdmin(adminActor, live.id, { note: 'check' });
    await expect(volumeService.resumeSeller(sellerActor, live.id)).rejects.toMatchObject({
      code: 'COUPON_PAUSED_BY_ADMIN',
    });
    const adminList = await volumeService.listAdmin(adminActor, {
      limit: 20,
      status: 'paused',
      sellerId,
    });
    expect(adminList.data.map((r) => r.id)).toContain(live.id);
    await volumeService.resumeAdmin(adminActor, live.id);

    // Delete then undo.
    await volumeService.deleteSeller(sellerActor, live.id);
    cart = await cartService.getCart({ accountId: buyer.accountId, anonTokenHash: null });
    expect(cart.groups[0]!.items[0]!.volumeBps).toBe(0);
    const sellerList = await volumeService.listSeller(sellerActor, { limit: 20 });
    expect(sellerList.data.map((r) => r.id)).not.toContain(live.id);
    const restored = await volumeService.restoreSeller(sellerActor, live.id);
    expect(restored.status).toBe('active');
    // A restore while another live rule exists is refused.
    await volumeService.deleteSeller(sellerActor, live.id);
    await volumeService.createSeller(sellerActor, {
      productId: teeProductId,
      steps: [{ minQty: 2, percentBps: 200 }],
    });
    await expect(volumeService.restoreSeller(sellerActor, live.id)).rejects.toMatchObject({
      code: 'VOLUME_PRICE_EXISTS',
    });
  });
});

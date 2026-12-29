import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import {
  FakePaymentProvider,
  postJournal,
  releaseJournal,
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
import { AdminOrdersService } from '../orders/admin-orders.service.js';
import { SellerOrdersService } from '../orders/seller-orders.service.js';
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

const noLog = { info: () => {}, warn: () => {}, error: () => {} };

describe.skipIf(!hasDb)('Buy X get Y deals (C4 integration)', () => {
  let prisma: PrismaClient;
  let couponService: CouponService;
  let spendTierService: SpendTierService;
  let dealService: BogoDealService;
  let checkoutService: CheckoutService;
  let ordersService: OrdersService;
  let adminOrders: AdminOrdersService;
  let sellerOrders: SellerOrdersService;
  let addressService: AddressService;
  let cartService: CartService;
  let paymentProvider: FakePaymentProvider;
  let redisService: RedisService;
  let savedPrice: Awaited<ReturnType<PrismaClient['shippingZone']['findFirstOrThrow']>> | undefined;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const tag = (x: string): string => `itest-bg-${stamp}-${x}`;
  const code = (x: string): string => `BG${stamp.slice(-4)}-${x}`.toUpperCase().slice(0, 30);
  const startsAt = new Date(Date.now() - 60_000).toISOString();
  const endsAt = new Date(Date.now() + 86_400_000).toISOString();

  let adminActor: Actor;
  let seller1Actor: Actor;
  let seller1Id: string;
  let seller2Id: string;
  let staffAccountId: string;
  /** Seller 1: tee $20, cap $10, hat $15. Seller 2: lamp $50. */
  const s1: Record<'tee' | 'cap' | 'hat', { offerId: string; productId: string }> = {
    tee: { offerId: '', productId: '' },
    cap: { offerId: '', productId: '' },
    hat: { offerId: '', productId: '' },
  };
  let lampOfferId: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const prismaSvc = prisma as PrismaService;
    const audit = new AuditService(prismaSvc);
    const shippingPrices = new ShippingPriceService(prismaSvc);
    paymentProvider = new FakePaymentProvider();
    redisService = new RedisService(testEnv);
    const payments = new PaymentOperationsService(prismaSvc, paymentProvider);
    const buybox = new BuyboxService(prismaSvc);
    const stock = new StockService(prismaSvc, audit, buybox);
    const offerService = new OfferService(prismaSvc, audit, buybox);
    const sellerService = new SellerService(prismaSvc, audit, buybox);

    couponService = new CouponService(prismaSvc, audit, shippingPrices);
    spendTierService = new SpendTierService(prismaSvc, audit, couponService);
    dealService = new BogoDealService(prismaSvc, audit, couponService);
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
    const deliveryCodes = new DeliveryCodeService(prismaSvc, new SecretBoxService(testEnv));
    ordersService = new OrdersService(
      prismaSvc,
      deliveryCodes,
      payments,
      stock,
      spendTierService,
      dealService,
    );
    adminOrders = new AdminOrdersService(prismaSvc, payments, stock, spendTierService, dealService);
    sellerOrders = new SellerOrdersService(
      prismaSvc,
      payments,
      stock,
      spendTierService,
      dealService,
    );
    addressService = new AddressService(prismaSvc, audit);

    // Leftovers of an earlier run that stopped midway must not compete with this run's deals.
    await prisma.bogoDeal.updateMany({
      where: { name: { startsWith: 'itest-bg-' }, status: 'active' },
      data: { status: 'paused', pausedBy: 'admin' },
    });
    await prisma.spendTier.updateMany({
      where: { name: { startsWith: 'itest-bg-' }, status: 'active' },
      data: { status: 'paused', pausedBy: 'admin' },
    });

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
          legalName: `BG Seller ${n} LLC`,
          country: 'US',
          status: 'approved',
          commissionOverrideBps: 1000,
        },
      });
      await prisma.shop.create({
        data: {
          sellerId: seller.id,
          slug: tag(`shop${n}`),
          displayName: `BG Shop ${n}`,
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
      return { accountId: acc.id, sellerId: seller.id, warehouseId: wh.id };
    };
    const one = await makeSeller('1');
    const two = await makeSeller('2');
    seller1Id = one.sellerId;
    seller2Id = two.sellerId;
    seller1Actor = {
      accountId: one.accountId,
      plane: 'marketplace',
      grants: [
        {
          role: Role.SELLER,
          scopeType: 'seller',
          scopeId: one.sellerId,
          permissions: [Permission.COUPON_SELLER_MANAGE, Permission.SELLER_ORDER_FULFIL],
        },
      ],
    };

    const cat = await prisma.category.findFirstOrThrow();
    const brand = await prisma.brand.findFirstOrThrow();
    const makeOffer = async (
      sellerId: string,
      warehouseId: string,
      suffix: string,
      priceMinor: bigint,
    ) => {
      const product = await prisma.product.create({
        data: {
          slug: tag(`prod-${suffix}`),
          titleI18n: { en: `BG ${suffix}` },
          categoryId: cat.id,
          brandId: brand.id,
          status: 'active',
        },
      });
      const variant = await prisma.variant.create({
        data: {
          productId: product.id,
          skuCode: tag(`sku-${suffix}`).slice(0, 64),
          comboSignature: `sig-${suffix}-${stamp}`,
          status: 'active',
        },
      });
      const offer = await prisma.offer.create({
        data: {
          sellerId,
          variantId: variant.id,
          priceMinor,
          currency: 'USD',
          condition: 'new',
          status: 'active',
          handlingDays: 1,
        },
      });
      await prisma.stock.create({
        data: { offerId: offer.id, warehouseId, onHand: 200, reserved: 0 },
      });
      return { offerId: offer.id, productId: product.id };
    };
    s1.tee = await makeOffer(seller1Id, one.warehouseId, 'tee', 2000n);
    s1.cap = await makeOffer(seller1Id, one.warehouseId, 'cap', 1000n);
    s1.hat = await makeOffer(seller1Id, one.warehouseId, 'hat', 1500n);
    lampOfferId = (await makeOffer(seller2Id, two.warehouseId, 'lamp', 5000n)).offerId;
  });

  // Each test starts with none of this run's deals or tiers live, even when one failed midway.
  afterEach(async () => {
    await prisma.bogoDeal.updateMany({
      where: { name: { startsWith: tag('') }, status: 'active' },
      data: { status: 'paused', pausedBy: 'admin' },
    });
    await prisma.spendTier.updateMany({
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

  async function openSession(items: { offerId: string; qty: number }[]) {
    const buyer = await makeBuyerWithCart(items);
    const session = await checkoutService.createSession(buyer.accountId);
    await checkoutService.setAddress(buyer.accountId, session.id, buyer.addressId);
    return { buyer, sessionId: session.id };
  }

  async function place(buyer: { accountId: string }, sessionId: string, method: 'card' | 'cod') {
    const view = await checkoutService.getSession(buyer.accountId, sessionId);
    await checkoutService.holdStock(buyer.accountId, sessionId);
    const { order } = await checkoutService.placeOrder(
      buyer.accountId,
      sessionId,
      `idem-${randomUUID()}`,
      method === 'card'
        ? {
            paymentMethodType: 'card',
            paymentMethodRef: 'pm_card_visa',
            expectedGrandTotalMinor: view.grandTotalMinor,
          }
        : { paymentMethodType: 'cod', expectedGrandTotalMinor: view.grandTotalMinor },
    );
    return { order, view };
  }

  /** Net (credit − debit) per ledger account code over the journals of one sub-order. */
  async function ledgerNet(subOrderId: string): Promise<Map<string, bigint>> {
    const entries = await prisma.ledgerEntry.findMany({
      where: { journal: { refType: 'sub_order', refId: subOrderId } },
      include: { account: { select: { code: true } } },
    });
    const out = new Map<string, bigint>();
    for (const e of entries) {
      out.set(e.account.code, (out.get(e.account.code) ?? 0n) + e.creditMinor - e.debitMinor);
    }
    return out;
  }

  async function pickUp(subOrderId: string, n: string): Promise<void> {
    await prisma.subOrder.update({
      where: { id: subOrderId },
      data: { status: 'packed', packedAt: new Date() },
    });
    const parcelCode = `P-${stamp.slice(-6)}-${n}`;
    const { id: boxId } = await prisma.parcel.update({
      where: { subOrderId_boxNo: { subOrderId: subOrderId, boxNo: 1 } },
      data: { status: 'packed', parcelCode, assignedTo: staffAccountId, assignedAt: new Date() },
    });
    await requestPickup({ prisma, provider: paymentProvider, logger: noLog }, boxId, {
      staffAccountId,
      parcelCode,
    });
  }

  it('admin and seller create, pause and resume; the seller cannot resume an admin pause', async () => {
    const created = await dealService.createSellerDeal(seller1Actor, {
      ownerType: 'seller',
      name: tag('crud'),
      buyQty: 2,
      getQty: 1,
      rewardKind: 'free',
      appliesToSaleItems: false,
      startsAt,
      endsAt,
      buyProductIds: [s1.tee.productId],
      getProductIds: [s1.tee.productId],
    });
    expect(created.status).toBe('active');
    expect(created.buyProducts.map((p) => p.productId)).toEqual([s1.tee.productId]);
    expect(created.hasUses).toBe(false);

    const paused = await dealService.pauseAdminDeal(adminActor, created.id, { note: 'check' });
    expect(paused.pausedBy).toBe('admin');
    await expect(dealService.resumeSellerDeal(seller1Actor, created.id)).rejects.toMatchObject({
      code: 'COUPON_PAUSED_BY_ADMIN',
      status: 403,
    });
    const resumed = await dealService.resumeAdminDeal(adminActor, created.id);
    expect(resumed.status).toBe('active');
    await dealService.pauseSellerDeal(seller1Actor, created.id);

    // A product without an active offer from the seller is refused.
    await expect(
      dealService.createAdminDeal(adminActor, {
        ownerType: 'platform',
        sellerId: seller2Id,
        name: tag('wrong-seller'),
        buyQty: 1,
        getQty: 1,
        rewardKind: 'free',
        appliesToSaleItems: false,
        startsAt,
        endsAt,
        buyProductIds: [s1.tee.productId],
        getProductIds: [s1.tee.productId],
      }),
    ).rejects.toMatchObject({ status: 422 });

    // Stale write
    await expect(
      dealService.updateSellerDeal(seller1Actor, created.id, {
        expectedUpdatedAt: created.updatedAt,
        name: 'stale',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });

    const audits = await prisma.auditEvent.count({
      where: { targetType: 'bogo_deal', targetId: created.id },
    });
    expect(audits).toBe(4); // created, admin pause, admin resume, seller pause (none for refused)
  });

  it('no deal change without its audit row (RV-61)', async () => {
    const input = (name: string) => ({
      ownerType: 'seller' as const,
      name,
      buyQty: 2,
      getQty: 1,
      rewardKind: 'free' as const,
      appliesToSaleItems: false,
      startsAt,
      endsAt,
      buyProductIds: [s1.tee.productId],
      getProductIds: [s1.tee.productId],
    });
    const deal = await dealService.createSellerDeal(seller1Actor, input(tag('audited')));
    const newName = tag('audited-new');
    const record = vi
      .spyOn(AuditService.prototype, 'record')
      .mockRejectedValue(new Error('audit is away'));
    try {
      const fails = 'audit is away';
      await expect(dealService.createSellerDeal(seller1Actor, input(newName))).rejects.toThrow(
        fails,
      );
      await expect(dealService.pauseAdminDeal(adminActor, deal.id, {})).rejects.toThrow(fails);
    } finally {
      record.mockRestore();
    }
    expect(await prisma.bogoDeal.count({ where: { name: newName } })).toBe(0);
    const row = await prisma.bogoDeal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(row.status).toBe('active');
    await dealService.pauseSellerDeal(seller1Actor, deal.id, {});
  });

  it('seller deal + platform deal + platform tier + 10% code + free shipping all stack; card place, commission, ledger', async () => {
    const sellerDeal = await dealService.createSellerDeal(seller1Actor, {
      ownerType: 'seller',
      name: tag('3for2'),
      buyQty: 2,
      getQty: 1,
      rewardKind: 'free',
      appliesToSaleItems: false,
      startsAt,
      endsAt,
      buyProductIds: [s1.tee.productId],
      getProductIds: [s1.tee.productId],
    });
    const platformDeal = await dealService.createAdminDeal(adminActor, {
      ownerType: 'platform',
      sellerId: seller1Id,
      name: tag('cap-hat'),
      buyQty: 1,
      getQty: 1,
      rewardKind: 'percent',
      percentBps: 5000,
      appliesToSaleItems: false,
      startsAt,
      endsAt,
      buyProductIds: [s1.cap.productId],
      getProductIds: [s1.hat.productId],
    });
    const tier = await spendTierService.createAdminTier(adminActor, {
      ownerType: 'platform',
      name: tag('tier-100'),
      appliesToSaleItems: false,
      startsAt,
      endsAt,
      steps: [{ thresholdMinor: 10_000, saveMinor: 1500 }],
    });
    const pct = code('W10');
    const ship = code('SF');
    for (const c of [
      { code: pct, kind: 'percent' as const, percentBps: 1000 },
      { code: ship, kind: 'free_shipping' as const },
    ]) {
      await couponService.createAdminCoupon(adminActor, {
        ownerType: 'platform',
        name: c.code,
        minSpendMinor: 0,
        appliesToSaleItems: false,
        isPublic: false,
        maxPerBuyer: 2,
        startsAt,
        endsAt,
        ...c,
      });
    }

    // Seller 1: 3 tees ($60) + cap ($10) + hat ($15) = $85; seller 2: lamp $50. Items $135.
    const { buyer, sessionId } = await openSession([
      { offerId: s1.tee.offerId, qty: 3 },
      { offerId: s1.cap.offerId, qty: 1 },
      { offerId: s1.hat.offerId, qty: 1 },
      { offerId: lampOfferId, qty: 1 },
    ]);
    await couponService.applyCoupon(buyer.accountId, sessionId, { code: pct });
    await couponService.applyCoupon(buyer.accountId, sessionId, { code: ship });
    const view = await checkoutService.getSession(buyer.accountId, sessionId);

    // Deals: tee free ($20, seller) and hat 50% ($7.50, platform).
    expect(view.appliedDeals.map((d) => [d.dealId, d.discountMinor, d.sets])).toEqual([
      [sellerDeal.id, 2000, 1],
      [platformDeal.id, 750, 1],
    ]);
    // Tier: $135 − $27.50 = $107.50 ≥ $100 → $15. Code: 10% of $92.50 = $9.25.
    expect(view.appliedSpendTiers.map((t) => [t.tierId, t.discountMinor])).toEqual([
      [tier.id, 1500],
    ]);
    expect(view.discountTotalMinor).toBe(2000 + 750 + 1500 + 925);
    expect(view.shippingDiscountTotalMinor).toBe(998);
    const g1 = view.groups.find((g) => g.sellerId === seller1Id)!;
    expect(g1.dealDiscountMinor).toBe(2750);
    expect(view.lines.find((l) => l.offerId === s1.tee.offerId)!.dealDiscountMinor).toBe(2000);
    expect(view.lines.find((l) => l.offerId === s1.hat.offerId)!.dealDiscountMinor).toBe(750);
    expect(view.lines.find((l) => l.offerId === s1.cap.offerId)!.dealDiscountMinor).toBe(0);
    expect(view.grandTotalMinor).toBe(view.groups.reduce((s, g) => s + g.totalMinor, 0));

    const { order } = await place(buyer, sessionId, 'card');
    const sub1 = await prisma.subOrder.findFirstOrThrow({
      where: { orderId: order.id, sellerId: seller1Id },
      include: { lines: true },
    });
    // BG8: seller deal on seller_discount (lowers commission), platform deal on platform_discount.
    expect(sub1.sellerDiscountMinor).toBe(2000n);
    expect(sub1.commissionMinor).toBe(650n); // 10% of ($85 − $20)
    const hatLine = sub1.lines.find((l) => l.offerId === s1.hat.offerId)!;
    expect(hatLine.dealDiscountMinor).toBe(750n);
    expect(hatLine.sellerDiscountMinor).toBe(0n);
    expect(hatLine.platformDiscountMinor).toBeGreaterThanOrEqual(750n);
    const teeLine = sub1.lines.find((l) => l.offerId === s1.tee.offerId)!;
    expect(teeLine.dealDiscountMinor).toBe(2000n);
    expect(teeLine.sellerDiscountMinor).toBe(2000n);

    const uses = await prisma.bogoDealUse.findMany({ where: { orderId: order.id } });
    expect(uses.map((u) => [u.dealId, u.subOrderId, u.sets, u.discountMinor]).sort()).toEqual(
      [
        [sellerDeal.id, sub1.id, 1, 2000n],
        [platformDeal.id, sub1.id, 1, 750n],
      ].sort(),
    );
    expect(
      (await prisma.bogoDeal.findUniqueOrThrow({ where: { id: sellerDeal.id } })).spentMinor,
    ).toBe(2000n);

    // Buyer, seller and admin order views show the deals and per-line savings.
    const buyerView = await ordersService.getMyOrderByNumber(buyer.accountId, order.orderNumber);
    expect(buyerView.deals.map((d) => d.discountMinor).sort((x, y) => x - y)).toEqual([750, 2000]);
    const sellerView = await sellerOrders.get(seller1Actor, sub1.id);
    expect(sellerView.deals).toHaveLength(2);
    expect(sellerView.lines.find((l) => l.dealDiscountMinor === 2000)).toBeTruthy();
    const adminView = await adminOrders.get(order.id);
    expect(adminView.deals).toHaveLength(2);

    // BG14a: a GET of the placed session after the deals are paused keeps its totals.
    await dealService.pauseSellerDeal(seller1Actor, sellerDeal.id);
    const before = await prisma.checkoutSession.findUniqueOrThrow({ where: { id: sessionId } });
    await checkoutService.getSession(buyer.accountId, sessionId);
    const after = await prisma.checkoutSession.findUniqueOrThrow({ where: { id: sessionId } });
    expect(after.grandTotalMinor).toBe(before.grandTotalMinor);
    expect(after.discountTotalMinor).toBe(before.discountTotalMinor);

    // Edit lock (BG10): an active use locks the terms, not the name.
    const fresh = await prisma.bogoDeal.findUniqueOrThrow({ where: { id: sellerDeal.id } });
    await expect(
      dealService.updateSellerDeal(seller1Actor, sellerDeal.id, {
        expectedUpdatedAt: fresh.updatedAt.toISOString(),
        buyQty: 3,
      }),
    ).rejects.toMatchObject({ status: 422 });
    const renamed = await dealService.updateSellerDeal(seller1Actor, sellerDeal.id, {
      expectedUpdatedAt: fresh.updatedAt.toISOString(),
      name: tag('3for2-renamed'),
      budgetMinor: 900_000,
    });
    expect(renamed.hasUses).toBe(true);

    // The audit row names what changed (budget included), not only the name.
    const auditRow = await prisma.auditEvent.findFirstOrThrow({
      where: { targetId: sellerDeal.id, action: 'coupons.bogo_deal_updated' },
      orderBy: { createdAt: 'desc' },
    });
    expect(auditRow.after).toMatchObject({ name: tag('3for2-renamed'), budgetMinor: 900_000 });
    expect(auditRow.before).toMatchObject({ budgetMinor: sellerDeal.budgetMinor });
    expect(auditRow.after).not.toHaveProperty('endsAt');

    // Ledger: sale + commission at pickup, then release; the escrow moves exactly
    // items − seller discount − commission, and Shopnetic's part is promotion expense.
    await pickUp(sub1.id, '1');
    const atSale = await ledgerNet(sub1.id);
    expect(atSale.get(`escrow:${seller1Id}`)).toBe(8500n - 2000n - 650n);
    expect(atSale.get('promotion_expense')).toBe(
      -(sub1.platformDiscountMinor + sub1.platformShippingDiscountMinor),
    );
    const release = releaseJournal(
      { subOrderId: sub1.id, sellerId: seller1Id },
      {
        itemsMinor: sub1.itemsSubtotalMinor,
        shippingMinor: sub1.shippingMinor,
        taxMinor: sub1.taxMinor,
        totalMinor: sub1.totalMinor,
        platformDiscountMinor: sub1.platformDiscountMinor,
        sellerDiscountMinor: sub1.sellerDiscountMinor,
        platformShippingDiscountMinor: sub1.platformShippingDiscountMinor,
        sellerShippingDiscountMinor: sub1.sellerShippingDiscountMinor,
      },
      sub1.commissionMinor,
    );
    await prisma.$transaction(async (tx) => {
      await postJournal(tx, release!);
    });
    const afterRelease = await ledgerNet(sub1.id);
    expect(afterRelease.get(`escrow:${seller1Id}`)).toBe(0n);
    expect(afterRelease.get(`seller_available:${seller1Id}`)).toBe(5850n);

    // Full refund of the other parcel and buyer_refused of a new one balance to zero escrow.
    const sub2 = await prisma.subOrder.findFirstOrThrow({
      where: { orderId: order.id, sellerId: seller2Id },
    });
    await pickUp(sub2.id, '2');
    const refund = await requestRefund(
      { prisma, provider: paymentProvider, logger: noLog },
      sub2.id,
      'full',
      { type: 'staff', accountId: staffAccountId },
    );
    expect(refund.status).toBe('succeeded');
    const afterRefund = await ledgerNet(sub2.id);
    // Full refund: escrow and all of Shopnetic's promotion expense come back.
    expect(afterRefund.get(`escrow:${seller2Id}`) ?? 0n).toBe(0n);
    expect(afterRefund.get('promotion_expense') ?? 0n).toBe(0n);

    // buyer_refused on a parcel with the platform deal: the item discount (deal included)
    // comes back, the free-shipping discount stays as Shopnetic's expense.
    await dealService.pauseSellerDeal(seller1Actor, sellerDeal.id).catch(() => undefined);
    const refused = await openSession([
      { offerId: s1.cap.offerId, qty: 1 },
      { offerId: s1.hat.offerId, qty: 1 },
    ]);
    await couponService.applyCoupon(refused.buyer.accountId, refused.sessionId, { code: ship });
    const refusedView = await checkoutService.getSession(
      refused.buyer.accountId,
      refused.sessionId,
    );
    expect(refusedView.appliedDeals.map((d) => [d.dealId, d.discountMinor])).toEqual([
      [platformDeal.id, 750],
    ]);
    const { order: order3 } = await place(refused.buyer, refused.sessionId, 'card');
    const sub3 = await prisma.subOrder.findFirstOrThrow({ where: { orderId: order3.id } });
    expect(sub3.platformDiscountMinor).toBe(750n);
    expect(sub3.platformShippingDiscountMinor).toBe(499n);
    await pickUp(sub3.id, '3');
    const refusedOutcome = await requestRefund(
      { prisma, provider: paymentProvider, logger: noLog },
      sub3.id,
      'buyer_refused',
      { type: 'staff', accountId: staffAccountId },
    );
    expect(refusedOutcome.status).toBe('succeeded');
    const afterRefused = await ledgerNet(sub3.id);
    expect(afterRefused.get(`escrow:${seller1Id}`) ?? 0n).toBe(0n);
    expect(afterRefused.get('promotion_expense') ?? 0n).toBe(-499n);

    await dealService.pauseAdminDeal(adminActor, platformDeal.id);
    await spendTierService.pauseAdminTier(adminActor, tier.id);
  });

  it('COD: a parcel cancel keeps the use; the full cancel reverses it, reopens the deal and unlocks edits (BG9, BG14b)', async () => {
    // Budget for exactly one set: the order ends the deal.
    const deal = await dealService.createSellerDeal(seller1Actor, {
      ownerType: 'seller',
      name: tag('cod-cancel'),
      buyQty: 2,
      getQty: 1,
      rewardKind: 'free',
      appliesToSaleItems: false,
      budgetMinor: 2000,
      startsAt,
      endsAt,
      buyProductIds: [s1.tee.productId],
      getProductIds: [s1.tee.productId],
    });
    const tier = await spendTierService.createSellerTier(seller1Actor, {
      ownerType: 'seller',
      name: tag('cod-tier'),
      appliesToSaleItems: false,
      startsAt,
      endsAt,
      steps: [{ thresholdMinor: 3000, saveMinor: 300 }],
    });

    const { buyer, sessionId } = await openSession([
      { offerId: s1.tee.offerId, qty: 3 },
      { offerId: lampOfferId, qty: 1 },
    ]);
    const { order, view } = await place(buyer, sessionId, 'cod');
    expect(view.appliedDeals.map((d) => d.discountMinor)).toEqual([2000]);
    expect((await prisma.bogoDeal.findUniqueOrThrow({ where: { id: deal.id } })).status).toBe(
      'ended',
    );

    const subS1 = order.subOrders.find((s) => s.sellerId === seller1Id)!;
    const subS2 = order.subOrders.find((s) => s.sellerId === seller2Id)!;
    await ordersService.cancelMySubOrder(
      buyer.actor,
      order.orderNumber,
      subS2.id,
      { expectedUpdatedAt: new Date(subS2.updatedAt).toISOString(), reason: 'changed_mind' },
      {},
    );
    expect(await prisma.bogoDealUse.count({ where: { orderId: order.id, reversedAt: null } })).toBe(
      1,
    );

    await ordersService.cancelMySubOrder(
      buyer.actor,
      order.orderNumber,
      subS1.id,
      { expectedUpdatedAt: new Date(subS1.updatedAt).toISOString(), reason: 'changed_mind' },
      {},
    );
    expect(await prisma.bogoDealUse.count({ where: { orderId: order.id, reversedAt: null } })).toBe(
      0,
    );
    const reopened = await prisma.bogoDeal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(reopened.status).toBe('active');
    expect(reopened.spentMinor).toBe(0n);

    // Only reversed uses left: terms are editable again, for the deal and the tier.
    const edited = await dealService.updateSellerDeal(seller1Actor, deal.id, {
      expectedUpdatedAt: reopened.updatedAt.toISOString(),
      buyQty: 3,
    });
    expect(edited.buyQty).toBe(3);
    expect(edited.hasUses).toBe(false);
    const tierRow = await prisma.spendTier.findUniqueOrThrow({ where: { id: tier.id } });
    const tierEdited = await spendTierService.updateSellerTier(seller1Actor, tier.id, {
      expectedUpdatedAt: tierRow.updatedAt.toISOString(),
      steps: [{ thresholdMinor: 4000, saveMinor: 400 }],
    });
    expect(tierEdited.steps[0]!.thresholdMinor).toBe(4000);

    await dealService.pauseSellerDeal(seller1Actor, deal.id);
    await spendTierService.pauseSellerTier(seller1Actor, tier.id);
  });

  it('budget race: budget for one set, two buyers at once → one order, the other 409 PROMOTION_CHANGED', async () => {
    const deal = await dealService.createAdminDeal(adminActor, {
      ownerType: 'platform',
      sellerId: seller1Id,
      name: tag('race'),
      buyQty: 2,
      getQty: 1,
      rewardKind: 'free',
      appliesToSaleItems: false,
      budgetMinor: 2000,
      startsAt,
      endsAt,
      buyProductIds: [s1.tee.productId],
      getProductIds: [s1.tee.productId],
    });
    const a = await openSession([{ offerId: s1.tee.offerId, qty: 3 }]);
    const b = await openSession([{ offerId: s1.tee.offerId, qty: 3 }]);
    const [va, vb] = await Promise.all([
      checkoutService.getSession(a.buyer.accountId, a.sessionId),
      checkoutService.getSession(b.buyer.accountId, b.sessionId),
    ]);
    expect(va.appliedDeals[0]?.discountMinor).toBe(2000);
    expect(vb.appliedDeals[0]?.discountMinor).toBe(2000);
    await Promise.all([
      checkoutService.holdStock(a.buyer.accountId, a.sessionId),
      checkoutService.holdStock(b.buyer.accountId, b.sessionId),
    ]);
    const results = await Promise.allSettled([
      checkoutService.placeOrder(a.buyer.accountId, a.sessionId, `race-a-${randomUUID()}`, {
        paymentMethodType: 'cod',
        expectedGrandTotalMinor: va.grandTotalMinor,
      }),
      checkoutService.placeOrder(b.buyer.accountId, b.sessionId, `race-b-${randomUUID()}`, {
        paymentMethodType: 'cod',
        expectedGrandTotalMinor: vb.grandTotalMinor,
      }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
    expect(rejected.reason).toBeInstanceOf(AppError);
    expect((rejected.reason as AppError).code).toBe('PROMOTION_CHANGED');
    const after = await prisma.bogoDeal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(after.spentMinor).toBe(2000n);
    expect(after.status).toBe('ended');

    // An ended deal cannot be paused: the guarded write never puts "paused" over "ended".
    await expect(dealService.pauseAdminDeal(adminActor, deal.id, {})).rejects.toMatchObject({
      status: 422,
    });

    // A raise that still cannot pay one more set ($20.00) keeps it ended.
    const small = await dealService.updateAdminDeal(adminActor, deal.id, {
      // RV-30: opened before the order; an order is not an edit.
      expectedUpdatedAt: deal.updatedAt,
      budgetMinor: 3000,
    });
    expect(small.status).toBe('ended');
    // A raise that pays one more set reopens it.
    const raised = await dealService.updateAdminDeal(adminActor, deal.id, {
      expectedUpdatedAt: small.updatedAt,
      budgetMinor: 4000,
    });
    expect(raised.status).toBe('active');
    const auditRow = await prisma.auditEvent.findFirstOrThrow({
      where: { targetId: deal.id, action: 'coupons.bogo_deal_updated' },
      orderBy: { createdAt: 'desc' },
    });
    expect(auditRow.before).toMatchObject({ status: 'ended', budgetMinor: 3000 });
    expect(auditRow.after).toMatchObject({ status: 'active', budgetMinor: 4000 });
  });

  it('the budget is re-checked under the row lock even while the deal is still active (BG6)', async () => {
    const deal = await dealService.createSellerDeal(seller1Actor, {
      ownerType: 'seller',
      name: tag('lock-budget'),
      buyQty: 2,
      getQty: 1,
      rewardKind: 'free',
      appliesToSaleItems: false,
      budgetMinor: 2500,
      startsAt,
      endsAt,
      buyProductIds: [s1.tee.productId, s1.cap.productId],
      getProductIds: [s1.tee.productId, s1.cap.productId],
    });
    // Another order already used $10 of the $25: the deal stays active ($15 left ≥ a $10 set).
    await prisma.bogoDeal.update({ where: { id: deal.id }, data: { spentMinor: 1000n } });
    const [live] = await dealService
      .getLiveDealsForEval([seller1Id])
      .then((all) => all.filter((d) => d.id === deal.id));
    expect(live).toBeDefined();
    // A buyer who saw a $20 set before that order was placed arrives at placement.
    const stale = {
      deal: { ...live!, spentMinor: 0n },
      sets: 1,
      discountMinor: 2000n,
      perLine: new Map([['line-x', 2000n]]),
      usedUnitKeys: [],
    };
    await expect(
      prisma.$transaction((tx) =>
        dealService.recordAtPlacement(
          tx,
          randomUUID(),
          randomUUID(),
          [stale],
          new Map([[seller1Id, randomUUID()]]),
        ),
      ),
    ).rejects.toMatchObject({ code: 'PROMOTION_CHANGED', status: 409 });
    const after = await prisma.bogoDeal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(after.spentMinor).toBe(1000n);
    expect(after.status).toBe('active');
  });

  it('guest cart: deal applied, FREE line and nudges without sign-in (BG13)', async () => {
    const deal = await dealService.createSellerDeal(seller1Actor, {
      ownerType: 'seller',
      name: tag('guest'),
      buyQty: 2,
      getQty: 1,
      rewardKind: 'free',
      maxSetsPerOrder: 2,
      appliesToSaleItems: false,
      startsAt,
      endsAt,
      buyProductIds: [s1.tee.productId],
      getProductIds: [s1.cap.productId],
    });
    const anon = `anon-${randomUUID()}`;
    const cart = await prisma.cart.create({
      data: { anonTokenHash: anon, status: 'active', currency: 'USD' },
    });
    const addItem = async (offerId: string, qty: number) => {
      const offer = await prisma.offer.findUniqueOrThrow({ where: { id: offerId } });
      await prisma.cartItem.create({
        data: {
          cartId: cart.id,
          offerId,
          variantId: offer.variantId,
          sellerId: offer.sellerId,
          qty,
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
    };
    await addItem(s1.tee.offerId, 2);
    const owner = { accountId: null, anonTokenHash: anon };

    let guest = await cartService.getCart(owner);
    expect(guest.appliedDeals).toEqual([]);
    expect(guest.dealNudges).toHaveLength(1);
    expect(guest.dealNudges[0]).toMatchObject({
      dealId: deal.id,
      missingBuyQty: 0,
      missingGetQty: 1,
      targetProduct: { productId: s1.cap.productId },
    });
    // "View product" opens the variant this seller sells (`?v=`), not the PDP default.
    const capOffer = await prisma.offer.findUniqueOrThrow({ where: { id: s1.cap.offerId } });
    expect(guest.dealNudges[0]?.targetProduct?.variantId).toBe(capOffer.variantId);

    await addItem(s1.cap.offerId, 1);
    guest = await cartService.getCart(owner);
    expect(guest.appliedDeals[0]).toMatchObject({ dealId: deal.id, sets: 1, discountMinor: 1000 });
    const capItem = guest.groups[0]!.items.find((i) => i.offerId === s1.cap.offerId)!;
    expect(capItem.dealDiscountMinor).toBe(1000);
    expect(guest.dealNudges[0]).toMatchObject({ missingBuyQty: 2, missingGetQty: 1 });

    await dealService.pauseSellerDeal(seller1Actor, deal.id);
  });

  it('public deals: live deals with the product in the buy list, for the PDP badge', async () => {
    const deal = await dealService.createSellerDeal(seller1Actor, {
      ownerType: 'seller',
      name: tag('public'),
      buyQty: 1,
      getQty: 1,
      rewardKind: 'fixed',
      amountMinor: 500,
      appliesToSaleItems: false,
      startsAt,
      endsAt,
      buyProductIds: [s1.tee.productId],
      getProductIds: [s1.cap.productId],
    });
    const forTee = await dealService.listPublicDeals({ productId: s1.tee.productId });
    expect(forTee.find((d) => d.id === deal.id)).toMatchObject({
      rewardKind: 'fixed',
      amountMinor: 500,
      getProductTitle: 'BG cap',
    });
    const forCap = await dealService.listPublicDeals({ productId: s1.cap.productId });
    expect(forCap.find((d) => d.id === deal.id)).toBeUndefined();
    await dealService.pauseSellerDeal(seller1Actor, deal.id);
    const afterPause = await dealService.listPublicDeals({ productId: s1.tee.productId });
    expect(afterPause.find((d) => d.id === deal.id)).toBeUndefined();
  });
});

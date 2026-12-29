import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, PrismaClient } from '@shopnetic/db';
import { FakePaymentProvider, type StripeClient } from '@shopnetic/payments';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { CheckoutService } from './checkout.service.js';
import { CouponService } from '../coupons/coupon.service.js';
import { AddressService } from '../identity/address.service.js';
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
  TAX_PROVIDER: 'stripe_tax',
  TAX_FAKE_RATE_BPS: 825,
  CHECKOUT_HOLD_TTL_MINUTES: 15,
  COMMISSION_DEFAULT_BPS: 1000,
};

const CLOTHING = 'txcd_30011000';

/**
 * A Stripe Tax stand-in: 10 % on each line, 5 % on shipping, half-down like whole cents.
 * Records every request so the tests can check what was sent.
 */
function fakeCalculation(
  params: Stripe.Tax.CalculationCreateParams,
  n: number,
): Stripe.Tax.Calculation {
  const exempt = params.customer_details?.taxability_override === 'customer_exempt';
  const lines = params.line_items.map((li) => ({
    reference: li.reference ?? '',
    amount_tax: exempt ? 0 : Math.floor(li.amount / 10),
  }));
  const shippingTax = exempt ? 0 : Math.floor((params.shipping_cost?.amount ?? 0) / 20);
  const tax = lines.reduce((a, l) => a + l.amount_tax, 0) + shippingTax;
  return {
    id: `taxcalc_test_${n}`,
    object: 'tax.calculation',
    tax_amount_exclusive: tax,
    expires_at: Math.floor(Date.now() / 1000) + 90 * 24 * 3600,
    shipping_cost: { amount: params.shipping_cost?.amount ?? 0, amount_tax: shippingTax },
    line_items: { object: 'list', data: lines, has_more: false, url: '' },
  } as Stripe.Tax.Calculation;
}

describe.skipIf(!hasDb)('Checkout with Stripe Tax (plan/33 TX2, integration)', () => {
  let prisma: PrismaClient;
  let checkoutService: CheckoutService;
  let makeService: (db: PrismaService) => CheckoutService;
  let addressService: AddressService;
  let redisService: RedisService;
  let create: ReturnType<typeof vi.fn>;
  let failWith: Error | null = null;
  let calls = 0;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-tax-${stamp}-${x}`;

  let sellerId: string;
  let sellerAccountId: string;
  let productId: string;
  let variantId: string;
  let offerId: string;

  async function buyerWithCart(prefix: string, opts: { exempt?: boolean } = {}) {
    const buyer = await prisma.account.create({
      data: {
        email: s(`${prefix}@test.local`),
        plane: 'marketplace',
        emailVerifiedAt: new Date(),
        ...(opts.exempt
          ? {
              taxExemptReason: 'Resale certificate',
              taxExemptSetBy: sellerAccountId,
              taxExemptSetAt: new Date(),
            }
          : {}),
      },
    });
    const addr = await addressService.create(buyer.id, {
      fullName: 'Tax Buyer',
      line1: '100 Congress Ave',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
      isDefault: true,
    });
    await prisma.cart.create({
      data: {
        accountId: buyer.id,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 2,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Tax Shirt' },
              variantTitle: 'Default',
              sku: 'SKU-TAX',
              sellerName: 'Tax Seller',
            },
          },
        },
      },
    });
    const session = await checkoutService.createSession(buyer.id);
    return { buyerId: buyer.id, addressId: addr.id, sessionId: session.id };
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    const audit = new AuditService(pr);

    create = vi.fn(async (params: Stripe.Tax.CalculationCreateParams) => {
      calls += 1;
      if (failWith) throw failWith;
      return fakeCalculation(params, calls);
    });
    const stripe: StripeClient = {
      customers: { create: vi.fn() },
      paymentMethods: { attach: vi.fn(), detach: vi.fn() },
      paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
      refunds: { create: vi.fn() },
      tax: {
        settings: { retrieve: vi.fn(), update: vi.fn() },
        registrations: { list: vi.fn(), create: vi.fn() },
        calculations: { create, listLineItems: vi.fn() },
        transactions: {
          createFromCalculation: vi.fn(),
          createReversal: vi.fn(),
          retrieve: vi.fn(),
          listLineItems: vi.fn(),
        },
        codes: { retrieve: vi.fn(), list: vi.fn() },
      },
    };
    const paymentProvider = new FakePaymentProvider();
    paymentProvider.onModuleInit();
    redisService = new RedisService(testEnv);
    await redisService.onModuleInit();
    addressService = new AddressService(pr, audit);
    makeService = (db) =>
      new CheckoutService(
        db,
        new ShippingPriceService(db),
        new TaxService(testEnv, stripe),
        paymentProvider,
        audit,
        testEnv,
        redisService,
        new CouponService(db, audit),
      );
    checkoutService = makeService(pr);

    const sellerAccount = await prisma.account.create({
      data: { email: s('seller@test.local'), plane: 'marketplace' },
    });
    sellerAccountId = sellerAccount.id;
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAccount.id,
        legalName: s('Tax Seller Inc'),
        country: 'US',
        status: 'approved',
        shop: { create: { slug: s('shop'), displayName: 'Tax Seller' } },
      },
    });
    sellerId = seller.id;
    const warehouse = await prisma.warehouse.create({
      data: {
        sellerId,
        name: s('Dallas'),
        isDefault: true,
        address: {
          line1: '1 Elm St',
          city: 'Dallas',
          state: 'TX',
          postalCode: '75201',
          country: 'US',
        },
      },
    });
    const category = await prisma.category.findFirstOrThrow();
    const brand = await prisma.brand.findFirstOrThrow();
    const product = await prisma.product.create({
      data: {
        titleI18n: { en: s('Tax Shirt') },
        slug: s('tax-shirt'),
        categoryId: category.id,
        brandId: brand.id,
        status: 'active',
        taxCode: CLOTHING,
      },
    });
    productId = product.id;
    const variant = await prisma.variant.create({
      data: { productId, skuCode: s('SKU'), comboSignature: 'default', status: 'active' },
    });
    variantId = variant.id;
    const offer = await prisma.offer.create({
      data: { variantId, sellerId, priceMinor: 2000n, currency: 'USD', status: 'active' },
    });
    offerId = offer.id;
    await prisma.stock.create({
      data: { offerId, warehouseId: warehouse.id, onHand: 50, reserved: 0 },
    });
  });

  afterAll(async () => {
    await redisService.onModuleDestroy();
  });

  it('a rush on few connections: every checkout opens (RV-14)', async () => {
    const buyers: string[] = [];
    for (let i = 0; i < 16; i += 1) buyers.push((await buyerWithCart(`rush${i}`)).buyerId);
    const url = new URL(testEnv.DATABASE_URL);
    url.searchParams.set('connection_limit', '3');
    const small = new PrismaClient({ datasourceUrl: url.toString() });
    try {
      const service = makeService(small as PrismaService);
      const opened = await Promise.allSettled(buyers.map((id) => service.createSession(id)));
      expect(opened.filter((o) => o.status === 'rejected')).toEqual([]);
    } finally {
      await small.$disconnect();
    }
  }, 30_000);

  it('quotes with the address, tax code and ship-from, then reuses the calculation', async () => {
    const { buyerId, addressId, sessionId } = await buyerWithCart('quote');
    const before = calls;
    const view = await checkoutService.setAddress(buyerId, sessionId, addressId);

    expect(view.taxStatus).toBe('ok');
    expect(view.taxExempt).toBeNull();
    const params = create.mock.calls.at(-1)?.[0] as Stripe.Tax.CalculationCreateParams;
    expect(params.line_items).toEqual([
      expect.objectContaining({ amount: 4000, quantity: 2, tax_code: CLOTHING }),
    ]);
    expect(params.customer_details?.address).toMatchObject({ state: 'TX', postal_code: '78701' });
    expect(params.ship_from_details?.address).toMatchObject({ city: 'Dallas', state: 'TX' });
    const shipping = view.groups[0]!.shippingMinor - view.groups[0]!.shippingDiscountMinor;
    expect(view.taxTotalMinor).toBe(400 + Math.floor(shipping / 20));

    const stored = await prisma.checkoutSession.findUniqueOrThrow({ where: { id: sessionId } });
    expect(JSON.stringify(stored.taxQuote)).toContain('taxcalc_test_');

    const callsAfterAddress = calls;
    expect(callsAfterAddress).toBeGreaterThan(before);
    const again = await checkoutService.getSession(buyerId, sessionId);
    expect(again.taxTotalMinor).toBe(view.taxTotalMinor);
    expect(calls).toBe(callsAfterAddress);
  });

  it('places with the stored calculation: parcel ref, shipping tax, line code; no new call', async () => {
    const { buyerId, addressId, sessionId } = await buyerWithCart('place');
    await checkoutService.setAddress(buyerId, sessionId, addressId);
    await checkoutService.holdStock(buyerId, sessionId);
    const view = await checkoutService.getSession(buyerId, sessionId);
    const callsBefore = calls;

    const res = await checkoutService.placeOrder(buyerId, sessionId, `idem_tax_${stamp}`, {
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: view.grandTotalMinor,
    });
    expect(calls).toBe(callsBefore);

    const sub = await prisma.subOrder.findFirstOrThrow({
      where: { orderId: res.order.id },
      include: { lines: true },
    });
    expect(sub.taxCalculationRef).toMatch(/^taxcalc_test_/);
    expect(sub.taxExempt).toBe(false);
    expect(sub.taxMinor).toBe(BigInt(view.taxTotalMinor));
    expect(sub.shippingTaxMinor).toBe(sub.taxMinor - 400n);
    expect(sub.lines).toHaveLength(1);
    expect(sub.lines[0]?.taxCode).toBe(CLOTHING);
    expect(sub.lines[0]?.taxMinor).toBe(sub.taxMinor);
  });

  it('exempt buyer: customer_exempt is sent, tax is 0, the view says so', async () => {
    const { buyerId, addressId, sessionId } = await buyerWithCart('exempt', { exempt: true });
    const view = await checkoutService.setAddress(buyerId, sessionId, addressId);
    const params = create.mock.calls.at(-1)?.[0] as Stripe.Tax.CalculationCreateParams;
    expect(params.customer_details?.taxability_override).toBe('customer_exempt');
    expect(view.taxTotalMinor).toBe(0);
    expect(view.taxExempt).toEqual({ until: null });

    // plan/33 TX-T19: the parcel remembers the buyer was exempt.
    await checkoutService.holdStock(buyerId, sessionId);
    const res = await checkoutService.placeOrder(buyerId, sessionId, `idem_exempt_${stamp}`, {
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: view.grandTotalMinor,
    });
    const sub = await prisma.subOrder.findFirstOrThrow({ where: { orderId: res.order.id } });
    expect(sub.taxExempt).toBe(true);
    expect(sub.taxMinor).toBe(0n);
  });

  it('Stripe down: the view says unavailable and placing gives 503 with no order', async () => {
    const { buyerId, addressId, sessionId } = await buyerWithCart('down');
    failWith = new Stripe.errors.StripeAPIError({ type: 'api_error', message: 'down' });
    try {
      const view = await checkoutService.setAddress(buyerId, sessionId, addressId);
      expect(view.taxStatus).toBe('unavailable');
      await checkoutService.holdStock(buyerId, sessionId);
      await expect(
        checkoutService.placeOrder(buyerId, sessionId, `idem_down_${stamp}`, {
          paymentMethodRef: 'pm_card_visa',
          expectedGrandTotalMinor: view.grandTotalMinor,
        }),
      ).rejects.toMatchObject({ code: 'TAX_UNAVAILABLE', status: 503 });
      expect(await prisma.order.count({ where: { accountId: buyerId } })).toBe(0);
    } finally {
      failWith = null;
    }
    // Back up: Try again gives the tax.
    const view = await checkoutService.getSession(buyerId, sessionId);
    expect(view.taxStatus).toBe('ok');
    expect(view.taxTotalMinor).toBeGreaterThan(0);
  });

  it('an address Stripe cannot place: address_invalid, placing gives 422', async () => {
    const { buyerId, addressId, sessionId } = await buyerWithCart('badaddr');
    failWith = new Stripe.errors.StripeInvalidRequestError({
      type: 'invalid_request_error',
      code: 'customer_tax_location_invalid',
      message: 'location',
    });
    try {
      const view = await checkoutService.setAddress(buyerId, sessionId, addressId);
      expect(view.taxStatus).toBe('address_invalid');
      await checkoutService.holdStock(buyerId, sessionId);
      await expect(
        checkoutService.placeOrder(buyerId, sessionId, `idem_bad_${stamp}`, {
          paymentMethodRef: 'pm_card_visa',
          expectedGrandTotalMinor: view.grandTotalMinor,
        }),
      ).rejects.toMatchObject({ code: 'TAX_ADDRESS_INVALID', status: 422 });
    } finally {
      failWith = null;
    }
  });
});

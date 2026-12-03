import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import {
  clearBuyerData,
  StripePaymentProvider,
  type LedgerTx,
  type StripeClient,
} from '@shopnetic/payments';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { CheckoutService, releaseOwnedRedisLock } from './checkout.service.js';
import { SavedCardsService } from '../payment/saved-cards.service.js';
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
  PAYMENT_PROVIDER: 'stripe',
  TAX_PROVIDER: 'fake',
  TAX_FAKE_RATE_BPS: 825,
  CHECKOUT_HOLD_TTL_MINUTES: 15,
  COMMISSION_DEFAULT_BPS: 1000,
};

interface MockStripeRecorder {
  attached: string[];
  detached: string[];
  createdPis: { pm: string; key: string }[];
  customerCounter: number;
  piCounter: number;
}

function makeMockStripeClient(
  opts: {
    fingerprintForPm?: (pm: string) => string;
    last4ForPm?: (pm: string) => string;
    declinePm?: (pm: string) => boolean;
    requires3dsPm?: (pm: string) => boolean;
    onPiCreate?: () => Promise<void>;
    detachErrorForPm?: (pm: string) => Error | null;
    attachIdForPm?: (pm: string) => string;
    missingPm?: (pm: string) => boolean;
    detachedPm?: (pm: string) => boolean;
  } = {},
): { client: StripeClient; rec: MockStripeRecorder } {
  const rec: MockStripeRecorder = {
    attached: [],
    detached: [],
    createdPis: [],
    customerCounter: 0,
    piCounter: 0,
  };
  const confirmed3ds = new Set<string>();

  const client: StripeClient = {
    customers: {
      create: async () => {
        rec.customerCounter++;
        return {
          id: `cus_test_${rec.customerCounter}_${randomUUID().slice(0, 6)}`,
        } as Stripe.Customer;
      },
      del: async (id: string) => ({ id, object: 'customer', deleted: true }),
    },
    paymentMethods: {
      attach: async (pm: string) => {
        rec.attached.push(pm);
        return {
          id: opts.attachIdForPm?.(pm) ?? pm,
          card: {
            brand: 'visa',
            last4: opts.last4ForPm?.(pm) ?? '4242',
            exp_month: 12,
            exp_year: 2030,
            fingerprint: opts.fingerprintForPm?.(pm) ?? `fp_${pm}`,
          },
        } as Stripe.PaymentMethod;
      },
      detach: async (pm: string) => {
        const err = opts.detachErrorForPm?.(pm);
        if (err) throw err;
        rec.detached.push(pm);
        return { id: pm } as Stripe.PaymentMethod;
      },
    },
    paymentIntents: {
      create: async (params, reqOpts) => {
        if (opts.onPiCreate) await opts.onPiCreate();
        rec.piCounter++;
        const pm = typeof params.payment_method === 'string' ? params.payment_method : '';
        if (opts.missingPm?.(pm)) {
          throw new Stripe.errors.StripeInvalidRequestError({
            message: `No such PaymentMethod: ${pm}`,
            code: 'resource_missing',
            type: 'invalid_request_error',
          });
        }
        if (opts.detachedPm?.(pm)) {
          throw new Stripe.errors.StripeInvalidRequestError({
            message:
              'The provided PaymentMethod was previously used with a PaymentIntent without Customer attachment, shared with a connected account without Customer attachment, or was detached from a Customer. It may not be used again.',
            statusCode: 400,
            type: 'invalid_request_error',
          });
        }
        const piId = `pi_test_${rec.piCounter}_${randomUUID().slice(0, 6)}`;
        rec.createdPis.push({ pm, key: reqOpts?.idempotencyKey ?? '' });
        if (opts.declinePm?.(pm)) {
          return {
            id: piId,
            status: 'requires_payment_method',
            created: Math.floor(Date.now() / 1000),
            last_payment_error: { decline_code: 'generic_decline' },
          } as Stripe.PaymentIntent;
        }
        if (opts.requires3dsPm?.(pm)) {
          return {
            id: piId,
            status: 'requires_action',
            client_secret: `sec_${piId}`,
            created: Math.floor(Date.now() / 1000),
          } as Stripe.PaymentIntent;
        }
        return {
          id: piId,
          status: 'requires_capture',
          created: Math.floor(Date.now() / 1000),
        } as Stripe.PaymentIntent;
      },
      retrieve: async (id: string) => {
        const status = confirmed3ds.has(id) ? 'requires_capture' : 'requires_capture';
        return {
          id,
          status,
          created: Math.floor(Date.now() / 1000),
        } as Stripe.PaymentIntent;
      },
      capture: async (id: string) => ({ id, status: 'succeeded' }) as Stripe.PaymentIntent,
      cancel: async (id: string) => ({ id, status: 'canceled' }) as Stripe.PaymentIntent,
    },
    refunds: {
      create: async () =>
        ({ id: `re_${randomUUID().slice(0, 6)}`, status: 'succeeded' }) as Stripe.Refund,
    },
  };
  return { client, rec };
}

describe.skipIf(!hasDb)('Checkout Stripe S2 saved cards + L1/L2 (integration)', () => {
  let prisma: PrismaClient;
  let redisService: RedisService;
  let addressService: AddressService;
  let shippingPrices: ShippingPriceService;
  let tax: TaxService;
  let coupons: CouponService;
  let audit: AuditService;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string) => `itest-s2-${stamp}-${x}`;
  const pmId = (x: string) => `pm_s2_${stamp}_${x}`;

  let sellerId: string;
  let whId: string;
  let offerId: string;
  let variantId: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    await prisma.$connect();
    const pr = prisma as PrismaService;
    redisService = new RedisService(testEnv);
    await redisService.onModuleInit();
    audit = new AuditService(pr);
    shippingPrices = new ShippingPriceService(pr, audit);
    tax = new TaxService(testEnv);
    coupons = new CouponService(pr, audit);
    addressService = new AddressService(pr, audit);

    const sellerAcc = await prisma.account.create({
      data: { email: s('sel@test.local'), plane: 'marketplace' },
    });
    const sel = await prisma.seller.create({
      data: {
        accountId: sellerAcc.id,
        legalName: 'S2 Seller LLC',
        country: 'US',
        status: 'approved',
        shop: { create: { slug: s('shop'), displayName: 'S2 Shop' } },
      },
    });
    sellerId = sel.id;
    const wh = await prisma.warehouse.create({
      data: {
        sellerId,
        name: s('WH'),
        isDefault: true,
        address: { line1: '1 Main', city: 'LA', state: 'CA', postalCode: '90001', country: 'US' },
      },
    });
    whId = wh.id;

    const cat = await prisma.category.findFirstOrThrow();
    const brand = await prisma.brand.findFirstOrThrow();
    const prod = await prisma.product.create({
      data: {
        slug: s('prod'),
        titleI18n: { en: 'S2 Tee' },
        categoryId: cat.id,
        brandId: brand.id,
        status: 'active',
      },
    });
    const variant = await prisma.variant.create({
      data: { productId: prod.id, skuCode: s('sku'), status: 'active', comboSignature: s('sig') },
    });
    variantId = variant.id;
    const offer = await prisma.offer.create({
      data: {
        sellerId,
        variantId: variant.id,
        priceMinor: 2000n,
        currency: 'USD',
        handlingDays: 2,
        status: 'active',
      },
    });
    offerId = offer.id;
    await prisma.stock.create({
      data: { offerId, warehouseId: whId, onHand: 500, reserved: 0 },
    });
  });

  afterAll(async () => {
    await redisService.onModuleDestroy();
    await prisma.$disconnect();
  });

  function makeServices(client: StripeClient) {
    const provider = new StripePaymentProvider(client);
    const pr = prisma as PrismaService;
    const checkout = new CheckoutService(
      pr,
      shippingPrices,
      tax,
      provider,
      audit,
      testEnv,
      redisService,
      coupons,
    );
    const savedCards = new SavedCardsService(pr, provider);
    return { checkout, savedCards, provider };
  }

  async function createHeldSession(checkout: CheckoutService, buyerId: string, addressId: string) {
    await prisma.cart.deleteMany({ where: { accountId: buyerId } });
    const cart = await prisma.cart.create({ data: { accountId: buyerId, status: 'active' } });
    await prisma.cartItem.create({
      data: {
        cartId: cart.id,
        offerId,
        variantId,
        sellerId,
        qty: 1,
        addedPriceMinor: 2000n,
        currency: 'USD',
        snapshot: { title: 'S2 Tee' },
      },
    });
    const sess = await checkout.createSession(buyerId);
    await checkout.setAddress(buyerId, sess.id, addressId);
    await checkout.holdStock(buyerId, sess.id);
    return checkout.getSession(buyerId, sess.id);
  }

  async function createBuyer(tag: string) {
    const acc = await prisma.account.create({
      data: { email: s(`${tag}@test.local`), plane: 'marketplace', emailVerifiedAt: new Date() },
    });
    const addr = await addressService.create(acc.id, {
      fullName: 'Buyer Test',
      line1: '100 Market St',
      line2: null,
      city: 'San Francisco',
      state: 'CA',
      postalCode: '94105',
      country: 'US',
      phone: '+14155550100',
      isDefault: true,
    });
    return { buyerId: acc.id, addressId: addr.id };
  }

  it('saves card only after placement, not when unticked or declined, deduplicates fingerprint, enforces limit 5 and blocks blocked buyers', async () => {
    const { buyerId, addressId } = await createBuyer('save-rules');
    const pmDeclined = pmId('declined');
    const pmUnticked = pmId('unticked');
    const pmDup1 = pmId('dup_1');
    const pmDup2 = pmId('dup_2');
    const pmSlot6 = pmId('slot_6');
    const pmBlocked = pmId('blocked_save');
    const { client, rec } = makeMockStripeClient({
      fingerprintForPm: (pm) => (pm.includes('_dup_') ? `fp_same_${stamp}` : `fp_${pm}`),
      declinePm: (pm) => pm === pmDeclined,
    });
    const { checkout, savedCards } = makeServices(client);

    // 1) Decline with saveCard: true -> NOT saved, PM detached
    const sDecline = await createHeldSession(checkout, buyerId, addressId);
    await expect(
      checkout.placeOrder(buyerId, sDecline.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: pmDeclined,
        saveCard: true,
        expectedGrandTotalMinor: sDecline.grandTotalMinor,
      }),
    ).rejects.toThrow(/declined/i);
    expect(rec.detached).toContain(pmDeclined);
    expect((await savedCards.listSavedCards(buyerId)).cards.length).toBe(0);

    // 2) Unticked saveCard: false -> NOT saved, PM detached
    const sUnticked = await createHeldSession(checkout, buyerId, addressId);
    await checkout.placeOrder(buyerId, sUnticked.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: pmUnticked,
      saveCard: false,
      expectedGrandTotalMinor: sUnticked.grandTotalMinor,
    });
    expect(rec.detached).toContain(pmUnticked);
    expect((await savedCards.listSavedCards(buyerId)).cards.length).toBe(0);

    // 3) saveCard: true -> saved, PM NOT detached; duplicate fingerprint -> still 1 row, dup PM detached
    const s1 = await createHeldSession(checkout, buyerId, addressId);
    await checkout.placeOrder(buyerId, s1.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: pmDup1,
      saveCard: true,
      expectedGrandTotalMinor: s1.grandTotalMinor,
    });
    expect(rec.detached).not.toContain(pmDup1);
    expect((await savedCards.listSavedCards(buyerId)).cards.length).toBe(1);

    const s2 = await createHeldSession(checkout, buyerId, addressId);
    await checkout.placeOrder(buyerId, s2.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: pmDup2,
      saveCard: true,
      expectedGrandTotalMinor: s2.grandTotalMinor,
    });
    expect(rec.detached).toContain(pmDup2);
    expect((await savedCards.listSavedCards(buyerId)).cards.length).toBe(1);

    // 4) Limit 5: add 4 more (total 5), 6th is ignored & detached
    for (let i = 2; i <= 5; i++) {
      const si = await createHeldSession(checkout, buyerId, addressId);
      await checkout.placeOrder(buyerId, si.id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: pmId(`slot_${i}`),
        saveCard: true,
        expectedGrandTotalMinor: si.grandTotalMinor,
      });
    }
    expect((await savedCards.listSavedCards(buyerId)).cards.length).toBe(5);

    const s6 = await createHeldSession(checkout, buyerId, addressId);
    await checkout.placeOrder(buyerId, s6.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: pmSlot6,
      saveCard: true,
      expectedGrandTotalMinor: s6.grandTotalMinor,
    });
    expect((await savedCards.listSavedCards(buyerId)).cards.length).toBe(5);
    expect(rec.detached).toContain(pmSlot6);

    // 5) Blocked buyer cannot save
    const blocked = await createBuyer('blocked');
    await prisma.account.update({
      where: { id: blocked.buyerId },
      data: { buyerStatus: 'suspended' },
    });
    const sb = await createHeldSession(checkout, blocked.buyerId, blocked.addressId);
    await checkout.placeOrder(blocked.buyerId, sb.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: pmBlocked,
      saveCard: true,
      expectedGrandTotalMinor: sb.grandTotalMinor,
    });
    expect((await savedCards.listSavedCards(blocked.buyerId)).cards.length).toBe(0);
    expect(rec.detached).toContain(pmBlocked);
  });

  it('pays with saved card (skips attach, never detaches, supports 3DS, rejects other buyer 404 and expired 422)', async () => {
    const owner = await createBuyer('owner-pay');
    const other = await createBuyer('other-pay');
    const pmSavedOk = pmId('saved_ok');
    const pmSaved3ds = pmId('saved_3ds');
    const pmSavedExp = pmId('saved_exp');
    const { client, rec } = makeMockStripeClient({
      requires3dsPm: (pm) => pm === pmSaved3ds,
    });
    const { checkout } = makeServices(client);

    // Save a card via first order
    const sInit = await createHeldSession(checkout, owner.buyerId, owner.addressId);
    await checkout.placeOrder(owner.buyerId, sInit.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: pmSavedOk,
      saveCard: true,
      expectedGrandTotalMinor: sInit.grandTotalMinor,
    });
    const saved = await prisma.savedCard.findFirstOrThrow({
      where: { accountId: owner.buyerId },
    });

    // Another buyer using owner's savedCardId -> 404
    const sOther = await createHeldSession(checkout, other.buyerId, other.addressId);
    await expect(
      checkout.placeOrder(other.buyerId, sOther.id, randomUUID(), {
        paymentMethodType: 'card',
        savedCardId: saved.id,
        expectedGrandTotalMinor: sOther.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });

    // Owner pays with savedCardId -> no attach, no detach
    rec.attached.length = 0;
    rec.detached.length = 0;
    const sPay = await createHeldSession(checkout, owner.buyerId, owner.addressId);
    const placed = await checkout.placeOrder(owner.buyerId, sPay.id, randomUUID(), {
      paymentMethodType: 'card',
      savedCardId: saved.id,
      expectedGrandTotalMinor: sPay.grandTotalMinor,
    });
    expect(placed.order.orderNumber).toBeTruthy();
    expect(rec.attached).toEqual([]);
    expect(rec.detached).toEqual([]);

    // 3DS with saved card -> 402 PAYMENT_ACTION_REQUIRED, then retry succeeds
    const saved3ds = await prisma.savedCard.create({
      data: {
        accountId: owner.buyerId,
        providerPmRef: pmSaved3ds,
        fingerprint: `fp_3ds_${stamp}`,
        brand: 'visa',
        last4: '3155',
        expMonth: 12,
        expYear: 2030,
      },
    });
    const s3ds = await createHeldSession(checkout, owner.buyerId, owner.addressId);
    const key3ds = randomUUID();
    await expect(
      checkout.placeOrder(owner.buyerId, s3ds.id, key3ds, {
        paymentMethodType: 'card',
        savedCardId: saved3ds.id,
        expectedGrandTotalMinor: s3ds.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_ACTION_REQUIRED' });
    const placed3ds = await checkout.placeOrder(owner.buyerId, s3ds.id, key3ds, {
      paymentMethodType: 'card',
      savedCardId: saved3ds.id,
      expectedGrandTotalMinor: s3ds.grandTotalMinor,
    });
    expect(placed3ds.order.orderNumber).toBeTruthy();
    expect(rec.detached).not.toContain(pmSaved3ds);

    // Expired saved card -> 422 SAVED_CARD_EXPIRED
    const expired = await prisma.savedCard.create({
      data: {
        accountId: owner.buyerId,
        providerPmRef: pmSavedExp,
        fingerprint: `fp_exp_${stamp}`,
        brand: 'visa',
        last4: '0000',
        expMonth: 1,
        expYear: 2020,
      },
    });
    const sExp = await createHeldSession(checkout, owner.buyerId, owner.addressId);
    await expect(
      checkout.placeOrder(owner.buyerId, sExp.id, randomUUID(), {
        paymentMethodType: 'card',
        savedCardId: expired.id,
        expectedGrandTotalMinor: sExp.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ status: 422, code: 'SAVED_CARD_EXPIRED' });
  });

  it('DELETE detaches & deletes, deletes when already gone, keeps row on 502 error; anonymize queues customer cleanup', async () => {
    const { buyerId } = await createBuyer('delete-anon');
    const pmOk = pmId('del_ok');
    const pmGone = pmId('del_gone');
    const pmErr = pmId('del_err');
    const cusRef = `cus_anon_${stamp}`;
    const { client, rec } = makeMockStripeClient({
      detachErrorForPm: (pm) => {
        if (pm === pmGone) {
          return new Stripe.errors.StripeInvalidRequestError({
            message: `No such PaymentMethod: ${pmGone}`,
            code: 'resource_missing',
            type: 'invalid_request_error',
          });
        }
        if (pm === pmErr) {
          return new Stripe.errors.StripeAPIError({
            message: 'Stripe 500',
            type: 'api_error',
          });
        }
        return null;
      },
    });
    const { savedCards } = makeServices(client);

    const cOk = await prisma.savedCard.create({
      data: {
        accountId: buyerId,
        providerPmRef: pmOk,
        brand: 'visa',
        last4: '1111',
        expMonth: 12,
        expYear: 2030,
      },
    });
    const cGone = await prisma.savedCard.create({
      data: {
        accountId: buyerId,
        providerPmRef: pmGone,
        brand: 'visa',
        last4: '2222',
        expMonth: 12,
        expYear: 2030,
      },
    });
    const cErr = await prisma.savedCard.create({
      data: {
        accountId: buyerId,
        providerPmRef: pmErr,
        brand: 'visa',
        last4: '3333',
        expMonth: 12,
        expYear: 2030,
      },
    });

    await savedCards.deleteSavedCard(buyerId, cOk.id);
    expect(rec.detached).toContain(pmOk);
    expect(await prisma.savedCard.findUnique({ where: { id: cOk.id } })).toBeNull();

    await savedCards.deleteSavedCard(buyerId, cGone.id);
    expect(await prisma.savedCard.findUnique({ where: { id: cGone.id } })).toBeNull();

    await expect(savedCards.deleteSavedCard(buyerId, cErr.id)).rejects.toMatchObject({
      status: 502,
      code: 'PAYMENT_PROVIDER_ERROR',
    });
    expect(await prisma.savedCard.findUnique({ where: { id: cErr.id } })).not.toBeNull();

    // Anonymize moves stripe_customer to stripe_customer_cleanup and deletes saved_card rows
    await prisma.stripeCustomer.create({
      data: { accountId: buyerId, customerRef: cusRef },
    });
    await prisma.$transaction((tx) => clearBuyerData(tx as LedgerTx, buyerId));
    expect(await prisma.savedCard.count({ where: { accountId: buyerId } })).toBe(0);
    expect(await prisma.stripeCustomer.findUnique({ where: { accountId: buyerId } })).toBeNull();
    const cleanupRow = await prisma.stripeCustomerCleanup.findUnique({
      where: { customerRef: cusRef },
    });
    expect(cleanupRow).not.toBeNull();
    expect(cleanupRow?.doneAt).toBeNull();
  });

  it('L1 & L2: slow winner (> 4s) returns order to second tab, and non-owner cannot delete lock', async () => {
    const { buyerId, addressId } = await createBuyer('l1-l2');
    let firstPi = true;
    const { client } = makeMockStripeClient({
      onPiCreate: async () => {
        if (firstPi) {
          firstPi = false;
          await new Promise((r) => setTimeout(r, 4300));
        }
      },
    });
    const { checkout } = makeServices(client);

    const sess = await createHeldSession(checkout, buyerId, addressId);
    const p1 = checkout.placeOrder(buyerId, sess.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_slow_1',
      expectedGrandTotalMinor: sess.grandTotalMinor,
    });
    await new Promise((r) => setTimeout(r, 100));
    const p2 = checkout.placeOrder(buyerId, sess.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_slow_2',
      expectedGrandTotalMinor: sess.grandTotalMinor,
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.order.orderNumber).toBe(r2.order.orderNumber);
    expect(r1.isReplay || r2.isReplay).toBe(true);

    // L2: owner-checked lock release
    const testKey = `checkout:test-lock:${randomUUID()}`;
    await redisService.client.set(testKey, 'owner-token', 'EX', 30, 'NX');
    expect(await releaseOwnedRedisLock(redisService.client, testKey, 'wrong-token')).toBe(false);
    expect(await redisService.client.get(testKey)).toBe('owner-token');
    expect(await releaseOwnedRedisLock(redisService.client, testKey, 'owner-token')).toBe(true);
    expect(await redisService.client.get(testKey)).toBeNull();
  }, 15_000);

  it('S2-L1 & S2-L3 / M2: saves pmRef returned by attach, and removes unavailable savedCard on resource_missing AND Stripe 400 detached message with 422 SAVED_CARD_UNAVAILABLE', async () => {
    const { buyerId, addressId } = await createBuyer('s2-l1-l3');
    const returnedPmId = pmId('attached_canonical');
    const missingPmId = pmId('missing_in_stripe');
    const detachedPmId = pmId('detached_in_stripe_400');
    const { client } = makeMockStripeClient({
      attachIdForPm: () => returnedPmId,
      missingPm: (pm) => pm === missingPmId,
      detachedPm: (pm) => pm === detachedPmId,
    });
    const { checkout } = makeServices(client);

    // S2-L1: saveCard saves the canonical pmRef returned by attach
    const s1 = await createHeldSession(checkout, buyerId, addressId);
    await checkout.placeOrder(buyerId, s1.id, randomUUID(), {
      paymentMethodType: 'card',
      paymentMethodRef: pmId('initial_input'),
      saveCard: true,
      expectedGrandTotalMinor: s1.grandTotalMinor,
    });
    const saved = await prisma.savedCard.findFirstOrThrow({
      where: { accountId: buyerId },
    });
    expect(saved.providerPmRef).toBe(returnedPmId);

    // S2-L3: stale/missing PM in Stripe -> 422 SAVED_CARD_UNAVAILABLE + row deleted + holds released
    const staleCard = await prisma.savedCard.create({
      data: {
        accountId: buyerId,
        providerPmRef: missingPmId,
        fingerprint: 'fp_stale_l3',
        brand: 'mastercard',
        last4: '9999',
        expMonth: 12,
        expYear: 2030,
      },
    });
    const s2 = await createHeldSession(checkout, buyerId, addressId);
    await expect(
      checkout.placeOrder(buyerId, s2.id, randomUUID(), {
        paymentMethodType: 'card',
        savedCardId: staleCard.id,
        expectedGrandTotalMinor: s2.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ status: 422, code: 'SAVED_CARD_UNAVAILABLE' });
    expect(await prisma.savedCard.findUnique({ where: { id: staleCard.id } })).toBeNull();

    // M2: Stripe's real 400 detached-PM message (no code, statusCode 400) -> 422 SAVED_CARD_UNAVAILABLE
    const detachedCard = await prisma.savedCard.create({
      data: {
        accountId: buyerId,
        providerPmRef: detachedPmId,
        fingerprint: 'fp_detached_m2',
        brand: 'discover',
        last4: '9424',
        expMonth: 12,
        expYear: 2030,
      },
    });
    const s3 = await createHeldSession(checkout, buyerId, addressId);
    await expect(
      checkout.placeOrder(buyerId, s3.id, randomUUID(), {
        paymentMethodType: 'card',
        savedCardId: detachedCard.id,
        expectedGrandTotalMinor: s3.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ status: 422, code: 'SAVED_CARD_UNAVAILABLE' });
    expect(await prisma.savedCard.findUnique({ where: { id: detachedCard.id } })).toBeNull();
  });
});

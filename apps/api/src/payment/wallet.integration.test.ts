import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import {
  FakePaymentProvider,
  ledgerAccounts,
  postJournal,
  walletBalance,
  type AuthorizeParams,
  type AuthorizeResult,
} from '@shopnetic/payments';
import type { ApiEnv } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { RedisService } from '../redis/redis.service.js';
import { AddressService } from '../identity/address.service.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { CouponService } from '../coupons/coupon.service.js';
import { SpendTierService } from '../coupons/spend-tier.service.js';
import { BogoDealService } from '../coupons/bogo-deal.service.js';
import { requestDeletion } from '../identity/buyer-deletion.js';
import { WalletService } from './wallet.service.js';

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

/** Records what each hold asked for. */
class RecordingProvider extends FakePaymentProvider {
  authorized: bigint[] = [];
  override async authorize(p: AuthorizeParams): Promise<AuthorizeResult> {
    this.authorized.push(p.amountMinor);
    return super.authorize(p);
  }
}

describe.skipIf(!hasDb)('Buyer wallet at checkout and cash-outs (plan/47 RT4 integration)', () => {
  let prisma: PrismaClient;
  let checkoutService: CheckoutService;
  let wallet: WalletService;
  let provider: RecordingProvider;
  let addressService: AddressService;
  let redisService: RedisService;
  let savedPrice: Awaited<ReturnType<PrismaClient['shippingZone']['findFirstOrThrow']>> | undefined;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const tag = (x: string): string => `itest-wal-${stamp}-${x}`;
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
    provider = new RecordingProvider();
    wallet = new WalletService(prismaSvc, audit);
    checkoutService = new CheckoutService(
      prismaSvc,
      shippingPrices,
      new TaxService(testEnv),
      provider,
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
        legalName: 'Wallet Seller LLC',
        country: 'US',
        status: 'approved',
        commissionOverrideBps: 1000,
      },
    });
    await prisma.shop.create({
      data: {
        sellerId: seller.id,
        slug: tag('shop'),
        displayName: 'Wallet Shop',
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
        titleI18n: { en: 'Wallet tee' },
        categoryId: (await prisma.category.findFirstOrThrow()).id,
        brandId: (await prisma.brand.findFirstOrThrow()).id,
        status: 'active',
      },
    });
    const variant = await prisma.variant.create({
      data: {
        productId: product.id,
        skuCode: tag('sku').slice(0, 64),
        comboSignature: `sig-wal-${stamp}`,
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

  async function buyerWith(walletMinor: bigint, qty: number) {
    const acc = await prisma.account.create({
      data: {
        email: `${tag(`b-${randomUUID().slice(0, 6)}`)}@test.local`,
        plane: 'marketplace',
        status: 'active',
        buyerStatus: 'active',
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
          productTitle: { en: 'Wallet tee' },
          variantTitle: 'Default',
          sku: 'SKU-1',
          mediaStorageKey: null,
          sellerName: 'Wallet Shop',
          condition: 'new',
        },
      },
    });
    if (walletMinor > 0n) await fund(acc.id, walletMinor);
    const session = await checkoutService.createSession(acc.id);
    await checkoutService.setAddress(acc.id, session.id, addr.id);
    return { accountId: acc.id, sessionId: session.id };
  }

  /** Earlier wallet money: a refund credit with its journal. */
  async function fund(accountId: string, minor: bigint) {
    const refId = randomUUID();
    await prisma.$transaction(async (tx) => {
      await tx.walletEntry.create({
        data: {
          buyerAccountId: accountId,
          kind: 'credit_refund',
          amountMinor: minor,
          refType: 'refund',
          refId,
        },
      });
      await postJournal(tx, {
        type: 'refund',
        refType: 'refund',
        refId,
        lines: [
          { account: ledgerAccounts.gatewayClearing, debitMinor: minor, creditMinor: 0n },
          { account: ledgerAccounts.buyerWallet(accountId), debitMinor: 0n, creditMinor: minor },
        ],
      });
    });
  }

  const meta = { ip: '127.0.0.1', correlationId: 'itest' };

  it('part wallet / part card: the hold is total − wallet; the wallet part is reserved', async () => {
    const b = await buyerWith(1000n, 2);
    const view = await checkoutService.setWallet(b.accountId, b.sessionId, { use: true });
    expect(view.wallet).toMatchObject({ balanceMinor: 1000, use: true, appliedMinor: 1000 });
    await checkoutService.holdStock(b.accountId, b.sessionId);
    provider.authorized = [];
    const { order } = await checkoutService.placeOrder(
      b.accountId,
      b.sessionId,
      `idem-${randomUUID()}`,
      {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: view.grandTotalMinor,
      },
    );
    expect(provider.authorized).toEqual([BigInt(view.grandTotalMinor) - 1000n]);
    const sub = await prisma.subOrder.findFirstOrThrow({ where: { orderId: order.id } });
    expect(sub.walletPaidMinor).toBe(1000n);
    const auth = await prisma.paymentAuthorization.findUniqueOrThrow({
      where: { subOrderId: sub.id },
    });
    expect(auth.amountMinor).toBe(sub.totalMinor - 1000n);
    expect(await walletBalance(prisma, b.accountId)).toBe(0n);
    const spend = await prisma.walletEntry.findFirstOrThrow({
      where: { buyerAccountId: b.accountId, kind: 'spend' },
    });
    expect(spend).toMatchObject({ amountMinor: -1000n, refType: 'sub_order', refId: sub.id });
  });

  it('the wallet pays the whole order: no card and no hold', async () => {
    const b = await buyerWith(100_000n, 1);
    const view = await checkoutService.setWallet(b.accountId, b.sessionId, { use: true });
    expect(view.wallet?.appliedMinor).toBe(view.grandTotalMinor);
    await checkoutService.holdStock(b.accountId, b.sessionId);
    provider.authorized = [];
    const { order } = await checkoutService.placeOrder(
      b.accountId,
      b.sessionId,
      `idem-${randomUUID()}`,
      { paymentMethodType: 'card', expectedGrandTotalMinor: view.grandTotalMinor },
    );
    expect(provider.authorized).toEqual([]);
    const sub = await prisma.subOrder.findFirstOrThrow({ where: { orderId: order.id } });
    expect(sub.walletPaidMinor).toBe(sub.totalMinor);
    expect(await prisma.paymentAuthorization.count({ where: { subOrderId: sub.id } })).toBe(0);
    expect(await walletBalance(prisma, b.accountId)).toBe(100_000n - sub.totalMinor);
  });

  it('a card is needed when the wallet does not cover the order', async () => {
    const b = await buyerWith(500n, 1);
    const view = await checkoutService.setWallet(b.accountId, b.sessionId, { use: true });
    await checkoutService.holdStock(b.accountId, b.sessionId);
    await expect(
      checkoutService.placeOrder(b.accountId, b.sessionId, `idem-${randomUUID()}`, {
        paymentMethodType: 'card',
        expectedGrandTotalMinor: view.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_METHOD_REQUIRED', status: 422 });
    expect(await walletBalance(prisma, b.accountId)).toBe(500n);
  });

  it('the stock hold holds no wallet money: the balance stays whole until placement', async () => {
    const b = await buyerWith(700n, 1);
    await checkoutService.setWallet(b.accountId, b.sessionId, { use: true });
    await checkoutService.holdStock(b.accountId, b.sessionId);
    // The hold runs out (or the buyer walks away): nothing to release.
    await prisma.checkoutSession.update({
      where: { id: b.sessionId },
      data: { status: 'expired' },
    });
    expect(await walletBalance(prisma, b.accountId)).toBe(700n);
    expect(await prisma.walletEntry.count({ where: { buyerAccountId: b.accountId } })).toBe(1);
  });

  it('balance changed between review and place: 409 WALLET_CHANGED, nothing spent', async () => {
    const b = await buyerWith(800n, 2);
    const view = await checkoutService.setWallet(b.accountId, b.sessionId, { use: true });
    await checkoutService.holdStock(b.accountId, b.sessionId);
    // A cash-out request makes part of the balance unspendable.
    await wallet.requestCashout(b.accountId, { amountMinor: 300 }, meta);
    await expect(
      checkoutService.placeOrder(b.accountId, b.sessionId, `idem-${randomUUID()}`, {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: view.grandTotalMinor,
      }),
    ).rejects.toMatchObject({ code: 'WALLET_CHANGED', status: 409 });
    expect(
      await prisma.walletEntry.count({ where: { buyerAccountId: b.accountId, kind: 'spend' } }),
    ).toBe(0);
  });

  it('cash-out: request → mark paid → balance 0, outbox events, audit; second request refused', async () => {
    const b = await buyerWith(1500n, 1);
    const admin = await prisma.account.create({
      data: { email: `${tag('adm')}@test.local`, plane: 'staff', status: 'active' },
    });
    const view = await wallet.requestCashout(b.accountId, {}, meta);
    expect(view.cashout).toMatchObject({ amountMinor: 1500, status: 'requested' });
    await expect(wallet.requestCashout(b.accountId, {}, meta)).rejects.toMatchObject({
      code: 'WALLET_CASHOUT_OPEN',
      status: 409,
    });
    const id = view.cashout?.id ?? '';
    await expect(
      wallet.markPaid(
        admin.id,
        id,
        {
          reference: 'TRX-9',
          paidOn: '2999-01-01',
          expectedUpdatedAt: view.cashout?.updatedAt ?? '',
        },
        meta,
      ),
    ).rejects.toMatchObject({ status: 422 });
    const paid = await wallet.markPaid(
      admin.id,
      id,
      {
        reference: 'TRX-9',
        paidOn: '2026-12-01',
        expectedUpdatedAt: view.cashout?.updatedAt ?? '',
      },
      meta,
    );
    expect(paid).toMatchObject({
      status: 'paid',
      reference: 'TRX-9',
      balanceMinor: 0,
      adminEmail: admin.email,
    });
    expect(await walletBalance(prisma, b.accountId)).toBe(0n);
    const events = await prisma.orderOutbox.findMany({
      where: { aggregateType: 'wallet_cashout', aggregateId: id },
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((e) => e.eventType)).toEqual([
      'wallet.cashout_requested',
      'wallet.cashout_paid',
    ]);
    const audits = await prisma.auditEvent.findMany({ where: { targetId: id } });
    expect(audits.map((a) => a.action).sort()).toEqual([
      'wallet.cashout_paid',
      'wallet.cashout_requested',
    ]);
    expect((await wallet.summary(b.accountId)).balanceMinor).toBe(0);
  });

  it('self-serve deletion is refused while the wallet has money', async () => {
    const b = await buyerWith(300n, 1);
    await expect(requestDeletion(prisma as PrismaService, b.accountId, meta)).rejects.toMatchObject(
      {
        code: 'WALLET_NOT_SETTLED',
        status: 409,
      },
    );
  });
});

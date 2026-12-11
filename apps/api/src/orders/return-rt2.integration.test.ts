import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '@shopnetic/auth';
import { Permission } from '@shopnetic/auth';
import { DELIVERY_CODE_MAX_TRIES, inspectReturnRequestSchema } from '@shopnetic/contracts';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import type { ApiEnv } from '../config/env.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { AuditService } from '../audit/audit.service.js';
import { DeliveryReturnsService } from './delivery-returns.service.js';
import { FakePaymentProvider } from '@shopnetic/payments';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { ReturnsService } from './returns.service.js';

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

const meta = { ip: '127.0.0.1', correlationId: 'itest-rt2' };

describe.skipIf(!hasDb)('Returns RT2 (integration)', () => {
  let prisma: PrismaClient;
  let returnsService: ReturnsService;
  let deliveryReturns: DeliveryReturnsService;
  let sellerId: string;
  let sellerAccountId: string;
  let sellerActor: Actor;
  let otherSellerActor: Actor;
  let buyerAccountId: string;
  let driver1: Actor;
  let driver2: Actor;
  let offerId: string;
  let stockId: string;
  let warehouseId: string;
  let variantId: string;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-rt2-${stamp}-${x}`;

  async function makeDeliveredOrder(qty = 2) {
    const orderNumber = `SN-261212-${randomUUID().slice(0, 6).toUpperCase()}`;
    const checkoutSessionId = randomUUID();
    const order = await prisma.order.create({
      data: {
        orderNumber,
        accountId: buyerAccountId,
        checkoutSessionId,
        idempotencyKey: `rt2-${randomUUID()}`,
        paymentMethodType: 'card',
        itemsSubtotalMinor: BigInt(1000 * qty),
        shippingTotalMinor: 499n,
        taxTotalMinor: 160n,
        grandTotalMinor: BigInt(1000 * qty + 499 + 160),
        shippingAddress: {
          id: randomUUID(),
          accountId: buyerAccountId,
          fullName: 'Buyer One',
          phone: '+15125550101',
          line1: '100 Congress Ave',
          line2: null,
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
          isDefault: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        subOrders: {
          create: {
            sellerId,
            sellerNameSnapshot: 'RT2 Seller',
            status: 'delivered',
            deliveredAt: new Date(),
            itemsSubtotalMinor: BigInt(1000 * qty),
            shippingMinor: 499n,
            taxMinor: 160n,
            totalMinor: BigInt(1000 * qty + 499 + 160),
            lines: {
              create: {
                offerId,
                variantId,
                productId: randomUUID(),
                titleSnapshot: { en: 'RT2 Jacket' },
                qty,
                unitPriceMinor: 1000n,
                lineTotalMinor: BigInt(1000 * qty),
                taxMinor: 160n,
                changedMindReturnable: true,
              },
            },
          },
        },
      },
      include: { subOrders: { include: { lines: true } } },
    });

    await prisma.stockReservation.create({
      data: {
        sessionId: checkoutSessionId,
        offerId,
        stockId,
        qty,
        status: 'committed',
        expiresAt: new Date(Date.now() + 900_000),
      },
    });

    return {
      orderNumber,
      sub: order.subOrders[0]!,
      line: order.subOrders[0]!.lines[0]!,
    };
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    const prismaSvc = prisma as PrismaService;
    const audit = new AuditService(prismaSvc);
    const shipping = new ShippingPriceService(prismaSvc, audit);
    const secretBox = new SecretBoxService(testEnv);
    returnsService = new ReturnsService(
      prismaSvc,
      secretBox,
      shipping,
      testEnv,
      new PaymentOperationsService(prismaSvc, new FakePaymentProvider()),
    );
    deliveryReturns = new DeliveryReturnsService(prismaSvc, secretBox);

    const cat = await prisma.category.create({
      data: { slug: s('cat'), nameI18n: { en: s('cat') } },
    });
    const sellerAcc = await prisma.account.create({
      data: { email: `${s('seller')}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    sellerAccountId = sellerAcc.id;
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAccountId,
        legalName: s('seller'),
        type: 'business',
        country: 'US',
        status: 'approved',
      },
    });
    sellerId = seller.id;
    sellerActor = {
      accountId: sellerAccountId,
      plane: 'marketplace',
      grants: [
        {
          role: 'SELLER',
          scopeType: 'seller',
          scopeId: sellerId,
          permissions: [Permission.SELLER_RETURNS_MANAGE],
        },
      ],
    };

    const otherSellerAcc = await prisma.account.create({
      data: {
        email: `${s('other-seller')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const otherSeller = await prisma.seller.create({
      data: {
        accountId: otherSellerAcc.id,
        legalName: s('other-seller'),
        type: 'business',
        country: 'US',
        status: 'approved',
      },
    });
    otherSellerActor = {
      accountId: otherSellerAcc.id,
      plane: 'marketplace',
      grants: [
        {
          role: 'SELLER',
          scopeType: 'seller',
          scopeId: otherSeller.id,
          permissions: [Permission.SELLER_RETURNS_MANAGE],
        },
      ],
    };

    const buyerAcc = await prisma.account.create({
      data: { email: `${s('buyer')}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    buyerAccountId = buyerAcc.id;

    const d1Acc = await prisma.account.create({
      data: { email: `${s('d1')}@shopnetic.test`, plane: 'staff', status: 'active' },
    });
    const d2Acc = await prisma.account.create({
      data: { email: `${s('d2')}@shopnetic.test`, plane: 'staff', status: 'active' },
    });
    driver1 = {
      accountId: d1Acc.id,
      plane: 'staff',
      grants: [
        {
          role: 'DELIVERY',
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.ORDER_DELIVER],
        },
      ],
    };
    driver2 = {
      accountId: d2Acc.id,
      plane: 'staff',
      grants: [
        {
          role: 'DELIVERY',
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.ORDER_DELIVER],
        },
      ],
    };

    const wh = await prisma.warehouse.create({
      data: {
        sellerId,
        name: s('wh'),
        address: {
          line1: '10 Warehouse Rd',
          city: 'Austin',
          state: 'TX',
          postalCode: '78702',
          country: 'US',
        },
      },
    });
    warehouseId = wh.id;

    const prod = await prisma.product.create({
      data: {
        slug: s('prod'),
        titleI18n: { en: s('prod') },
        categoryId: cat.id,
      },
    });
    const variant = await prisma.variant.create({
      data: {
        productId: prod.id,
        skuCode: s('sku'),
        comboSignature: s('combo'),
      },
    });
    variantId = variant.id;
    const offer = await prisma.offer.create({
      data: {
        sellerId,
        variantId,
        priceMinor: 1000n,
        currency: 'USD',
        status: 'active',
      },
    });
    offerId = offer.id;
    const stock = await prisma.stock.create({
      data: {
        offerId,
        warehouseId,
        onHand: 10,
        reserved: 0,
      },
    });
    stockId = stock.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('full path: approved -> take -> collect (wrong code + lockout) -> handToSeller -> inspect resellable (+qty)', async () => {
    const { orderNumber, sub, line } = await makeDeliveredOrder(2);
    const created = await returnsService.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
      subOrderId: sub.id,
      resolution: 'refund',
      lines: [{ orderLineId: line.id, qty: 2, reason: 'no_longer_needed', photos: [] }],
    });
    const code = created.returnCode!;
    expect(code).toMatch(/^\d{6}$/);

    // Pool lists it; take assigns to driver1
    const pool = await deliveryReturns.list(driver1, { view: 'pool', limit: 20 });
    expect(pool.data.some((r) => r.id === created.id)).toBe(true);

    const taken = await deliveryReturns.take(driver1, created.id, meta);
    expect(taken.status).toBe('pickup_assigned');
    expect(taken.assignedTo).toBe(driver1.accountId);

    // Another driver cannot act (404)
    await expect(deliveryReturns.collect(driver2, created.id, code, meta)).rejects.toMatchObject({
      status: 404,
    });
    await expect(deliveryReturns.handToSeller(driver2, created.id, meta)).rejects.toMatchObject({
      status: 404,
    });

    // Wrong code is refused (422)
    const wrongCode = code === '000000' ? '111111' : '000000';
    await expect(
      deliveryReturns.collect(driver1, created.id, wrongCode, meta),
    ).rejects.toMatchObject({ status: 422, code: 'CODE_INVALID' });

    // Correct code collects -> in_transit
    const collected = await deliveryReturns.collect(driver1, created.id, code, meta);
    expect(collected.status).toBe('in_transit');

    // Hand to seller -> received (+2 days deadline)
    const received = await deliveryReturns.handToSeller(driver1, created.id, meta);
    expect(received.status).toBe('received');

    const sellerView = await returnsService.getSellerReturn(sellerActor, created.returnNumber);
    expect(sellerView.sellerDeadlineAt).toBeTruthy();

    // Another seller cannot inspect (404)
    await expect(
      returnsService.inspectSellerReturn(otherSellerActor, created.returnNumber, {
        expectedUpdatedAt: sellerView.updatedAt,
        lines: [{ returnLineId: sellerView.lines[0]!.id, inspection: 'resellable', photos: [] }],
      }),
    ).rejects.toMatchObject({ status: 404 });

    // Stale updatedAt -> 409
    await expect(
      returnsService.inspectSellerReturn(sellerActor, created.returnNumber, {
        expectedUpdatedAt: new Date(0).toISOString(),
        lines: [{ returnLineId: sellerView.lines[0]!.id, inspection: 'resellable', photos: [] }],
      }),
    ).rejects.toMatchObject({ status: 409 });

    // Inspect resellable puts +2 stock back
    const stockBefore = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    const inspected = await returnsService.inspectSellerReturn(sellerActor, created.returnNumber, {
      expectedUpdatedAt: sellerView.updatedAt,
      lines: [{ returnLineId: sellerView.lines[0]!.id, inspection: 'resellable', photos: [] }],
    });
    expect(inspected.status).toBe('accepted');
    const stockAfter = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stockAfter.onHand).toBe(stockBefore.onHand + 2);
  });

  it('locks code after DELIVERY_CODE_MAX_TRIES wrong attempts', async () => {
    const { orderNumber, sub, line } = await makeDeliveredOrder(1);
    const created = await returnsService.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
      subOrderId: sub.id,
      resolution: 'refund',
      lines: [{ orderLineId: line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
    });
    await deliveryReturns.take(driver1, created.id, meta);

    const wrong = created.returnCode === '000000' ? '111111' : '000000';
    for (let i = 1; i < DELIVERY_CODE_MAX_TRIES; i++) {
      await expect(deliveryReturns.collect(driver1, created.id, wrong, meta)).rejects.toMatchObject(
        {
          status: 422,
          code: 'CODE_INVALID',
        },
      );
    }
    await expect(deliveryReturns.collect(driver1, created.id, wrong, meta)).rejects.toMatchObject({
      status: 422,
      code: 'CODE_LOCKED',
    });
    // Even correct code is locked now
    await expect(
      deliveryReturns.collect(driver1, created.id, created.returnCode!, meta),
    ).rejects.toMatchObject({ status: 422, code: 'CODE_LOCKED' });
  });

  it('3 failed pickup attempts cancel the return and reopen line for a new return', async () => {
    const { orderNumber, sub, line } = await makeDeliveredOrder(1);
    const created = await returnsService.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
      subOrderId: sub.id,
      resolution: 'refund',
      lines: [{ orderLineId: line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
    });
    await deliveryReturns.take(driver1, created.id, meta);

    const a1 = await deliveryReturns.attemptFailed(
      driver1,
      created.id,
      { reason: 'nobody_home' },
      meta,
    );
    expect(a1.status).toBe('pickup_assigned');
    expect(a1.attemptCount).toBe(1);

    // A second tap right away is refused (same gap rule as parcel attempts).
    await expect(
      deliveryReturns.attemptFailed(driver1, created.id, { reason: 'nobody_home' }, meta),
    ).rejects.toMatchObject({ code: 'ATTEMPT_TOO_SOON' });
    const backdate = () =>
      prisma.returnAttempt.updateMany({
        where: { returnId: created.id },
        data: { createdAt: new Date(Date.now() - 48 * 3_600_000) },
      });
    await backdate();

    const a2 = await deliveryReturns.attemptFailed(
      driver1,
      created.id,
      { reason: 'nobody_home' },
      meta,
    );
    expect(a2.status).toBe('pickup_assigned');
    expect(a2.attemptCount).toBe(2);
    await backdate();

    const a3 = await deliveryReturns.attemptFailed(
      driver1,
      created.id,
      { reason: 'nobody_home' },
      meta,
    );
    expect(a3.status).toBe('cancelled');
    expect(a3.attemptCount).toBe(3);

    const openLines = await prisma.returnLine.count({
      where: { returnId: created.id, isOpen: true },
    });
    expect(openLines).toBe(0);
  });

  it('damaged inspection does NOT put stock back; reject requires note and photos', async () => {
    const badSchema = inspectReturnRequestSchema.safeParse({
      expectedUpdatedAt: new Date().toISOString(),
      lines: [
        {
          returnLineId: randomUUID(),
          inspection: 'rejected',
          note: 'broken by buyer',
          photos: [],
        },
      ],
    });
    expect(badSchema.success).toBe(false);

    const { orderNumber, sub, line } = await makeDeliveredOrder(1);
    const created = await returnsService.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
      subOrderId: sub.id,
      resolution: 'refund',
      lines: [{ orderLineId: line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
    });
    await deliveryReturns.take(driver1, created.id, meta);
    await deliveryReturns.collect(driver1, created.id, created.returnCode!, meta);
    await deliveryReturns.handToSeller(driver1, created.id, meta);

    const sellerView = await returnsService.getSellerReturn(sellerActor, created.returnNumber);
    const stockBefore = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    const inspected = await returnsService.inspectSellerReturn(sellerActor, created.returnNumber, {
      expectedUpdatedAt: sellerView.updatedAt,
      lines: [{ returnLineId: sellerView.lines[0]!.id, inspection: 'damaged', photos: [] }],
    });
    expect(inspected.status).toBe('accepted');
    const stockAfter = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stockAfter.onHand).toBe(stockBefore.onHand);
  });

  it('RT3: accepting a card return refunds the card at once and marks it refunded', async () => {
    const { orderNumber, sub, line } = await makeDeliveredOrder(1);
    const auth = await prisma.paymentAuthorization.create({
      data: {
        subOrderId: sub.id,
        provider: 'fake',
        providerRef: `auth_${sub.id}`,
        amountMinor: sub.totalMinor,
        status: 'captured',
        authExpiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    await prisma.paymentCapture.create({
      data: {
        subOrderId: sub.id,
        authorizationId: auth.id,
        amountMinor: sub.totalMinor,
        status: 'succeeded',
        providerRef: `ch_${sub.id}`,
        chargeRef: `ch_${sub.id}`,
        idempotencyKey: `capture:${sub.id}:1`,
        succeededAt: new Date(),
      },
    });
    const created = await returnsService.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
      subOrderId: sub.id,
      resolution: 'refund',
      lines: [{ orderLineId: line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
    });
    await deliveryReturns.take(driver1, created.id, meta);
    await deliveryReturns.collect(driver1, created.id, created.returnCode!, meta);
    await deliveryReturns.handToSeller(driver1, created.id, meta);
    const sellerView = await returnsService.getSellerReturn(sellerActor, created.returnNumber);
    const inspected = await returnsService.inspectSellerReturn(sellerActor, created.returnNumber, {
      expectedUpdatedAt: sellerView.updatedAt,
      lines: [{ returnLineId: sellerView.lines[0]!.id, inspection: 'damaged', photos: [] }],
    });
    expect(inspected.status).toBe('refunded');
    expect(inspected.refund?.status).toBe('succeeded');
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: created.id } });
    expect(refund.idempotencyKey).toBe(`refund:return:${created.id}:1`);
    // Changed-mind: $10.00 + item tax − $4.99 pickup.
    expect(refund.amountMinor).toBe(1000n + refund.itemTaxMinor - 499n);
    expect(inspected.refund?.amountMinor).toBe(Number(refund.amountMinor));
  });
});

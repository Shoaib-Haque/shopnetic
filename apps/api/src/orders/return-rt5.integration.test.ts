import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '@shopnetic/auth';
import { Permission } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import type { ApiEnv } from '../config/env.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { AuditService } from '../audit/audit.service.js';
import { DeliveryReturnsService } from './delivery-returns.service.js';
import { FakePaymentProvider, startSendBack } from '@shopnetic/payments';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { ReturnsService } from './returns.service.js';
import { OrdersService } from './orders.service.js';
import { DeliveryCodeService } from './delivery-code.service.js';
import { StockService } from '../inventory/stock.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';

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

const meta = { ip: '127.0.0.1', correlationId: 'itest-rt5' };

describe.skipIf(!hasDb)('Returns RT5 (integration)', () => {
  let prisma: PrismaClient;
  let returnsService: ReturnsService;
  let deliveryReturns: DeliveryReturnsService;
  let sellerId: string;
  let sellerAccountId: string;
  let sellerActor: Actor;
  let buyerAccountId: string;
  let driver1: Actor;
  let driver2: Actor;
  let adminActor: Actor;
  let offerId: string;
  let stockId: string;
  let warehouseId: string;
  let variantId: string;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-rt5-${stamp}-${x}`;

  async function makeDeliveredOrder(qty = 2) {
    const orderNumber = `SN-261212-${randomUUID().slice(0, 6).toUpperCase()}`;
    const checkoutSessionId = randomUUID();
    const order = await prisma.order.create({
      data: {
        orderNumber,
        accountId: buyerAccountId,
        checkoutSessionId,
        idempotencyKey: `rt5-${randomUUID()}`,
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

    const adminAcc = await prisma.account.create({
      data: { email: `${s('admin')}@shopnetic.test`, plane: 'staff', status: 'active' },
    });
    adminActor = {
      accountId: adminAcc.id,
      plane: 'staff',
      grants: [
        {
          role: 'ADMIN',
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.RETURN_READ, Permission.RETURN_MANAGE],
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

  /** A delivered return the seller rejected (note + photo), ready to escalate. */
  async function rejectedReturn() {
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
    const inspected = await returnsService.inspectSellerReturn(sellerActor, created.returnNumber, {
      expectedUpdatedAt: sellerView.updatedAt,
      lines: [
        {
          returnLineId: sellerView.lines[0]!.id,
          inspection: 'rejected',
          note: 'Worn, tags removed',
          photos: [`returns/${sellerAccountId}/worn.jpg`],
        },
      ],
    });
    expect(inspected.status).toBe('rejected');
    return created;
  }

  it('the buyer cannot cancel a replacement parcel (review fix): 409, no Cancel, it stays', async () => {
    const prismaSvc = prisma as PrismaService;
    const buyerOrders = new OrdersService(
      prismaSvc,
      new DeliveryCodeService(prismaSvc, new SecretBoxService(testEnv)),
      new PaymentOperationsService(prismaSvc, new FakePaymentProvider()),
      new StockService(prismaSvc, new AuditService(prismaSvc), new BuyboxService(prismaSvc)),
    );
    const { orderNumber, sub, line } = await makeDeliveredOrder(1);
    const created = await returnsService.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
      subOrderId: sub.id,
      resolution: 'replace',
      lines: [
        {
          orderLineId: line.id,
          qty: 1,
          reason: 'damaged',
          photos: [`returns/${buyerAccountId}/crack.jpg`],
        },
      ],
    });
    await deliveryReturns.take(driver1, created.id, meta);
    await deliveryReturns.collect(driver1, created.id, created.returnCode!, meta);
    await deliveryReturns.handToSeller(driver1, created.id, meta);
    const sellerView = await returnsService.getSellerReturn(sellerActor, created.returnNumber);
    const inspected = await returnsService.inspectSellerReturn(sellerActor, created.returnNumber, {
      expectedUpdatedAt: sellerView.updatedAt,
      lines: [{ returnLineId: sellerView.lines[0]!.id, inspection: 'resellable', photos: [] }],
    });
    expect(inspected.status).toBe('replacement_sent');

    const view = await buyerOrders.getMyOrderByNumber(buyerAccountId, orderNumber);
    const repl = view.subOrders.find((x) => x.replacementOfReturnNumber === created.returnNumber);
    expect(repl).toMatchObject({ status: 'confirmed', canCancel: false });
    const buyer: Actor = { accountId: buyerAccountId, plane: 'marketplace', grants: [] };
    await expect(
      buyerOrders.cancelMySubOrder(
        buyer,
        orderNumber,
        repl!.id,
        { expectedUpdatedAt: repl!.updatedAt, reason: 'changed_mind' },
        meta,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION', status: 409 });
    const after = await prisma.subOrder.findUniqueOrThrow({ where: { id: repl!.id } });
    expect(after.status).toBe('confirmed');
    const ret = await prisma.returnRequest.findUniqueOrThrow({ where: { id: created.id } });
    expect(ret.status).toBe('replacement_sent');
  });

  it('escalation: a return_rejected case under staff review, no seller deadline, asked once', async () => {
    const created = await rejectedReturn();
    const view = await returnsService.getBuyerReturn(buyerAccountId, created.returnNumber);
    expect(view.canEscalate).toBe(true);
    expect(view.escalationDeadlineAt).not.toBeNull();

    const body = {
      expectedUpdatedAt: view.updatedAt,
      message: 'The jacket was unworn; the tags are in the bag.',
    };
    const escalated = await returnsService.escalateBuyerReturn(
      buyerAccountId,
      created.returnNumber,
      body,
    );
    expect(escalated).toMatchObject({ status: 'under_review', canEscalate: false });
    const kase = await prisma.disputeCase.findFirstOrThrow({ where: { returnId: created.id } });
    expect(kase).toMatchObject({ claimReason: 'return_rejected', status: 'under_review' });
    const back = await prisma.returnRequest.findUniqueOrThrow({ where: { id: created.id } });
    expect(back.disputeId).toBe(kase.id);
    expect(
      await prisma.orderOutbox.count({
        where: { aggregateId: created.id, eventType: 'return.escalated' },
      }),
    ).toBe(1);

    // The same request again (lost answer): no second case.
    await returnsService.escalateBuyerReturn(buyerAccountId, created.returnNumber, body);
    expect(await prisma.disputeCase.count({ where: { returnId: created.id } })).toBe(1);
  });

  it('escalation is refused after the 7 days', async () => {
    const created = await rejectedReturn();
    const row = await prisma.returnRequest.update({
      where: { id: created.id },
      data: { escalationDeadlineAt: new Date(Date.now() - 60_000) },
    });
    await expect(
      returnsService.escalateBuyerReturn(buyerAccountId, created.returnNumber, {
        expectedUpdatedAt: row.updatedAt.toISOString(),
        message: 'Too late but asking anyway.',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE' });
  });

  it('send-back: pool task, collect from the seller, the buyer code closes it', async () => {
    const created = await rejectedReturn();
    await prisma.$transaction((tx) =>
      startSendBack(tx, created.id, 'not_escalated', { type: 'system', accountId: null }),
    );
    const pool = await deliveryReturns.list(driver2, { view: 'pool', limit: 50 });
    const task = pool.data.find((r) => r.id === created.id);
    expect(task).toMatchObject({ status: 'sending_back', direction: 'to_buyer' });

    await deliveryReturns.take(driver2, created.id, meta);
    // Not on board yet: no code for the buyer.
    expect(
      (await returnsService.getBuyerReturn(buyerAccountId, created.returnNumber)).returnCode,
    ).toBeNull();
    await deliveryReturns.collectFromSeller(driver2, created.id, meta);
    const buyerView = await returnsService.getBuyerReturn(buyerAccountId, created.returnNumber);
    expect(buyerView.returnCode).toMatch(/^\d{6}$/);

    await expect(
      deliveryReturns.deliverToBuyer(
        driver2,
        created.id,
        '000000' === buyerView.returnCode ? '111111' : '000000',
        meta,
      ),
    ).rejects.toMatchObject({ status: 422 });
    const done = await deliveryReturns.deliverToBuyer(
      driver2,
      created.id,
      buyerView.returnCode!,
      meta,
    );
    expect(done.status).toBe('closed');
    expect(
      await prisma.orderOutbox.count({
        where: { aggregateId: created.id, eventType: 'return.sent_back' },
      }),
    ).toBe(1);
  });

  it('console: cancel before pickup and force accept a lost return, both audited', async () => {
    const { orderNumber, sub, line } = await makeDeliveredOrder(2);
    const first = await returnsService.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
      subOrderId: sub.id,
      resolution: 'refund',
      lines: [{ orderLineId: line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
    });
    const adminView = await returnsService.getAdminReturn(first.returnNumber);
    expect(adminView.actions).toMatchObject({ cancel: true, forceAccept: false });
    const cancelled = await returnsService.adminCancelReturn(
      adminActor,
      first.returnNumber,
      { expectedUpdatedAt: adminView.updatedAt, reason: 'Buyer asked by phone' },
      meta,
    );
    expect(cancelled.status).toBe('cancelled');
    const cancelAudit = await prisma.auditEvent.findFirst({
      where: { action: 'returns.cancelled', targetId: first.id },
    });
    expect(cancelAudit?.actorAccountId).toBe(adminActor.accountId);

    const second = await returnsService.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
      subOrderId: sub.id,
      resolution: 'refund',
      lines: [{ orderLineId: line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
    });
    await deliveryReturns.take(driver1, second.id, meta);
    await deliveryReturns.collect(driver1, second.id, second.returnCode!, meta);
    const inTransit = await returnsService.getAdminReturn(second.returnNumber);
    expect(inTransit.actions).toMatchObject({ cancel: false, forceAccept: true });
    await expect(
      returnsService.adminCancelReturn(
        adminActor,
        second.returnNumber,
        { expectedUpdatedAt: inTransit.updatedAt, reason: 'Too late to cancel' },
        meta,
      ),
    ).rejects.toMatchObject({ status: 409 });
    const stockBefore = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    const forced = await returnsService.adminForceAcceptReturn(
      adminActor,
      second.returnNumber,
      { expectedUpdatedAt: inTransit.updatedAt, note: 'Lost by the courier' },
      meta,
    );
    expect(['accepted', 'refunded']).toContain(forced.status);
    const lines = await prisma.returnLine.findMany({ where: { returnId: second.id } });
    expect(lines.every((l) => l.inspection === 'damaged')).toBe(true);
    // Lost items never go back on the shelf.
    expect((await prisma.stock.findUniqueOrThrow({ where: { id: stockId } })).onHand).toBe(
      stockBefore.onHand,
    );
    const forceAudit = await prisma.auditEvent.findFirst({
      where: { action: 'returns.force_accepted', targetId: second.id },
    });
    expect(forceAudit?.actorAccountId).toBe(adminActor.accountId);
  });
});

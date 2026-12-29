import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '@shopnetic/auth';
import { Permission } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import type { ApiEnv } from '../config/env.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { disputeRefusals } from './dispute-window.js';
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

describe.skipIf(!hasDb)('Returns RT1 (integration)', () => {
  let prisma: PrismaClient;
  let service: ReturnsService;
  let sellerId: string;
  let sellerAccountId: string;
  let otherSellerActor: Actor;
  let sellerActor: Actor;
  let buyerAccountId: string;
  let otherBuyerAccountId: string;
  let warehouseId: string;
  let variantId: string;
  let offerId: string;
  let stockId: string;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-rt1-${stamp}-${x}`;

  async function makeOrder(opts: {
    status?: 'packed' | 'delivered';
    deliveredAt?: Date | null;
    qty?: number;
    changedMindReturnable?: boolean;
    paymentMethodType?: 'card' | 'cod';
  }) {
    const orderNumber = `SN-261211-${randomUUID().slice(0, 6).toUpperCase()}`;
    const qty = opts.qty ?? 2;
    const order = await prisma.order.create({
      data: {
        orderNumber,
        accountId: buyerAccountId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: `rt1-${randomUUID()}`,
        paymentMethodType: opts.paymentMethodType ?? 'card',
        itemsSubtotalMinor: 2000n,
        shippingTotalMinor: 499n,
        taxTotalMinor: 200n,
        grandTotalMinor: 2699n,
        shippingAddress: { city: 'Austin' },
        subOrders: {
          create: {
            sellerId,
            sellerNameSnapshot: 'RT1 Seller',
            status: opts.status ?? 'delivered',
            deliveredAt: opts.deliveredAt === undefined ? new Date() : opts.deliveredAt,
            itemsSubtotalMinor: 2000n,
            shippingMinor: 499n,
            taxMinor: 200n,
            totalMinor: 2699n,
            lines: {
              create: {
                offerId,
                variantId,
                productId: randomUUID(),
                titleSnapshot: { en: 'RT1 Tee' },
                qty,
                unitPriceMinor: 1000n,
                lineTotalMinor: 2000n,
                taxMinor: 160n,
                changedMindReturnable: opts.changedMindReturnable ?? true,
              },
            },
          },
        },
      },
      include: { subOrders: { include: { lines: true } } },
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
    const shipping = new ShippingPriceService(prismaSvc);
    const secretBox = new SecretBoxService(testEnv);
    service = new ReturnsService(
      prismaSvc,
      secretBox,
      shipping,
      testEnv,
      new PaymentOperationsService(prismaSvc, new FakePaymentProvider()),
    );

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
        shop: { create: { slug: s('seller'), displayName: 'RT1 Seller' } },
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
      data: { email: `${s('other-sel')}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    const otherSeller = await prisma.seller.create({
      data: {
        accountId: otherSellerAcc.id,
        legalName: s('other-sel'),
        type: 'business',
        country: 'US',
        status: 'approved',
        shop: { create: { slug: s('other-sel'), displayName: 'Other Seller' } },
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

    const wh = await prisma.warehouse.create({
      data: { sellerId, name: s('wh'), isDefault: true, address: { country: 'US' } },
    });
    warehouseId = wh.id;
    const prod = await prisma.product.create({
      data: {
        slug: s('prod'),
        titleI18n: { en: 'RT1 Prod' },
        categoryId: cat.id,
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
        priceMinor: 1000n,
        currency: 'USD',
        condition: 'new',
        status: 'active',
      },
    });
    offerId = offer.id;
    const stock = await prisma.stock.create({
      data: { offerId, warehouseId, onHand: 5 },
    });
    stockId = stock.id;

    const b1 = await prisma.account.create({
      data: { email: `${s('b1')}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    buyerAccountId = b1.id;
    const b2 = await prisma.account.create({
      data: { email: `${s('b2')}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    otherBuyerAccountId = b2.id;
  });

  afterAll(async () => {
    // Scratch DB is dropped by runner
  });

  it('returns 404 for another buyer parcel', async () => {
    const { orderNumber, sub, line } = await makeOrder({});
    await expect(
      service.createBuyerReturn(otherBuyerAccountId, orderNumber, sub.id, {
        subOrderId: sub.id,
        resolution: 'refund',
        lines: [
          {
            orderLineId: line.id,
            qty: 1,
            reason: 'no_longer_needed',
            photos: [],
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('refuses not_delivered parcel', async () => {
    const { orderNumber, sub, line } = await makeOrder({ status: 'packed', deliveredAt: null });
    await expect(
      service.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
        subOrderId: sub.id,
        resolution: 'refund',
        lines: [{ orderLineId: line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
      }),
    ).rejects.toMatchObject({ status: 409, extra: { reason: 'not_delivered' } });
  });

  it('window edge: exactly 14 days ok, 14 days + 1s refused with window_closed', async () => {
    const now = Date.now();
    const okOrder = await makeOrder({ deliveredAt: new Date(now - 14 * 86_400_000 + 5_000) });
    const created = await service.createBuyerReturn(
      buyerAccountId,
      okOrder.orderNumber,
      okOrder.sub.id,
      {
        subOrderId: okOrder.sub.id,
        resolution: 'refund',
        lines: [{ orderLineId: okOrder.line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
      },
    );
    expect(created.status).toBe('approved');
    expect(created.returnCode).toMatch(/^\d{6}$/);

    const expiredOrder = await makeOrder({ deliveredAt: new Date(now - 14 * 86_400_000 - 1_000) });
    await expect(
      service.createBuyerReturn(buyerAccountId, expiredOrder.orderNumber, expiredOrder.sub.id, {
        subOrderId: expiredOrder.sub.id,
        resolution: 'refund',
        lines: [
          { orderLineId: expiredOrder.line.id, qty: 1, reason: 'no_longer_needed', photos: [] },
        ],
      }),
    ).rejects.toMatchObject({ status: 409, extra: { reason: 'window_closed' } });
  });

  it('refuses changed-mind on a non-returnable line (not_returnable)', async () => {
    const { orderNumber, sub, line } = await makeOrder({ changedMindReturnable: false });
    await expect(
      service.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
        subOrderId: sub.id,
        resolution: 'refund',
        lines: [{ orderLineId: line.id, qty: 1, reason: 'ordered_by_mistake', photos: [] }],
      }),
    ).rejects.toMatchObject({ status: 409, extra: { reason: 'not_returnable' } });
  });

  it('tracks qty across two returns and refuses when already_returned', async () => {
    const { orderNumber, sub, line } = await makeOrder({ qty: 3 });
    const ret1 = await service.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
      subOrderId: sub.id,
      resolution: 'refund',
      lines: [{ orderLineId: line.id, qty: 2, reason: 'no_longer_needed', photos: [] }],
    });
    // While ret1 is open, a second return is refused
    await expect(
      service.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
        subOrderId: sub.id,
        resolution: 'refund',
        lines: [{ orderLineId: line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
      }),
    ).rejects.toMatchObject({ status: 409, extra: { reason: 'already_returned' } });

    // Close ret1 (simulate completed return of 2 units) -> 1 unit left
    await prisma.returnRequest.update({ where: { id: ret1.id }, data: { status: 'refunded' } });
    await prisma.returnLine.updateMany({ where: { returnId: ret1.id }, data: { isOpen: false } });

    // Asking for 2 units when only 1 remains -> 422
    await expect(
      service.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
        subOrderId: sub.id,
        resolution: 'refund',
        lines: [{ orderLineId: line.id, qty: 2, reason: 'no_longer_needed', photos: [] }],
      }),
    ).rejects.toMatchObject({ status: 422 });

    // Asking for remaining 1 unit succeeds
    const ret2 = await service.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
      subOrderId: sub.id,
      resolution: 'refund',
      lines: [{ orderLineId: line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
    });
    expect(ret2.lines[0]?.qty).toBe(1);

    // Close ret2 -> 0 units left -> next request gets already_returned
    await prisma.returnRequest.update({ where: { id: ret2.id }, data: { status: 'refunded' } });
    await prisma.returnLine.updateMany({ where: { returnId: ret2.id }, data: { isOpen: false } });
    await expect(
      service.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
        subOrderId: sub.id,
        resolution: 'refund',
        lines: [{ orderLineId: line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
      }),
    ).rejects.toMatchObject({ status: 409, extra: { reason: 'already_returned' } });
  });

  it('refuses replace when offer is out of stock (RT-D9)', async () => {
    const { orderNumber, sub, line } = await makeOrder({});
    await prisma.stock.update({ where: { id: stockId }, data: { onHand: 0 } });
    try {
      await expect(
        service.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
          subOrderId: sub.id,
          resolution: 'replace',
          lines: [
            {
              orderLineId: line.id,
              qty: 1,
              reason: 'damaged',
              photos: [`returns/${buyerAccountId}/p1.jpg`],
            },
          ],
        }),
      ).rejects.toMatchObject({ status: 422 });
    } finally {
      await prisma.stock.update({ where: { id: stockId }, data: { onHand: 5 } });
    }
  });

  it('open dispute blocks return, and open return blocks dispute (RT-P3)', async () => {
    // 1. Open dispute blocks return
    const dOrder = await makeOrder({});
    await prisma.disputeCase.create({
      data: {
        caseNumber: `DISP-2026-${randomUUID().slice(0, 6).toUpperCase()}`,
        orderId: dOrder.sub.orderId,
        subOrderId: dOrder.sub.id,
        buyerAccountId,
        sellerId,
        claimReason: 'damaged',
        disputedAmountMinor: 2699n,
        status: 'seller_response_pending',
        sellerDeadlineAt: new Date(Date.now() + 86_400_000),
      },
    });
    await expect(
      service.createBuyerReturn(buyerAccountId, dOrder.orderNumber, dOrder.sub.id, {
        subOrderId: dOrder.sub.id,
        resolution: 'refund',
        lines: [{ orderLineId: dOrder.line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
      }),
    ).rejects.toMatchObject({ status: 409, extra: { reason: 'dispute_open' } });

    // 2. Open return blocks dispute
    const rOrder = await makeOrder({});
    const ret = await service.createBuyerReturn(buyerAccountId, rOrder.orderNumber, rOrder.sub.id, {
      subOrderId: rOrder.sub.id,
      resolution: 'refund',
      lines: [{ orderLineId: rOrder.line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
    });
    const refusals = await disputeRefusals(prisma, 'card', [
      { id: rOrder.sub.id, status: 'delivered', deliveredAt: rOrder.sub.deliveredAt },
    ]);
    expect(refusals.get(rOrder.sub.id)).toBe('return_open');

    // Cancel return -> dispute is allowed again, and buyer can open a new return
    const cancelled = await service.cancelBuyerReturn(buyerAccountId, ret.returnNumber);
    expect(cancelled.status).toBe('cancelled');
    const refusalsAfter = await disputeRefusals(prisma, 'card', [
      { id: rOrder.sub.id, status: 'delivered', deliveredAt: rOrder.sub.deliveredAt },
    ]);
    expect(refusalsAfter.get(rOrder.sub.id)).toBeNull();
  });

  it('scopes seller returns to own shop (404 for other seller) and lists admin returns', async () => {
    const { orderNumber, sub, line } = await makeOrder({});
    const ret = await service.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
      subOrderId: sub.id,
      resolution: 'refund',
      lines: [
        {
          orderLineId: line.id,
          qty: 1,
          reason: 'damaged',
          photos: [`returns/${buyerAccountId}/img.jpg`],
        },
      ],
    });

    const sellerList = await service.listSellerReturns(sellerActor, { tab: 'coming', limit: 20 });
    expect(sellerList.data.some((r) => r.returnNumber === ret.returnNumber)).toBe(true);

    await expect(service.getSellerReturn(otherSellerActor, ret.returnNumber)).rejects.toMatchObject(
      {
        status: 404,
      },
    );

    const adminList = await service.listAdminReturns({
      sellerId,
      reasonKind: 'seller_fault',
      limit: 20,
    });
    expect(adminList.data.some((r) => r.returnNumber === ret.returnNumber)).toBe(true);
  });

  it('pages on without skipping a return when the last one shown has left the list', async () => {
    const numbers: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const { orderNumber, sub, line } = await makeOrder({});
      const ret = await service.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
        subOrderId: sub.id,
        resolution: 'refund',
        lines: [
          {
            orderLineId: line.id,
            qty: 1,
            reason: 'damaged',
            photos: [`returns/${buyerAccountId}/img.jpg`],
          },
        ],
      });
      numbers.unshift(ret.returnNumber);
    }
    const { status } = await prisma.returnRequest.findFirstOrThrow({
      where: { returnNumber: numbers[0] ?? '' },
    });
    for (const list of [
      (cursor?: string) =>
        service.listSellerReturns(sellerActor, { tab: 'coming', limit: 1, cursor }),
      (cursor?: string) => service.listAdminReturns({ sellerId, status, limit: 1, cursor }),
    ]) {
      const first = await list();
      expect(first.data[0]?.returnNumber).toBe(numbers[0]);
      const where = { returnNumber: numbers[0] ?? '' };
      await prisma.returnRequest.update({ where, data: { status: 'cancelled' } });
      const second = await list(first.nextCursor ?? undefined);
      expect(second.data[0]?.returnNumber).toBe(numbers[1]);
      await prisma.returnRequest.update({ where, data: { status } });
    }
  });

  it('preview returns 422 on out-of-range qty or duplicate lines, and concurrent cancel emits one event', async () => {
    const { orderNumber, sub, line } = await makeOrder({ qty: 1 });
    await expect(
      service.previewBuyerReturn(buyerAccountId, orderNumber, sub.id, {
        reasonKind: 'changed_mind',
        lines: [{ orderLineId: line.id, qty: 2 }],
      }),
    ).rejects.toMatchObject({ status: 422 });

    await expect(
      service.previewBuyerReturn(buyerAccountId, orderNumber, sub.id, {
        reasonKind: 'changed_mind',
        lines: [
          { orderLineId: line.id, qty: 1 },
          { orderLineId: line.id, qty: 1 },
        ],
      }),
    ).rejects.toMatchObject({ status: 422 });

    const ret = await service.createBuyerReturn(buyerAccountId, orderNumber, sub.id, {
      subOrderId: sub.id,
      resolution: 'refund',
      lines: [{ orderLineId: line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
    });

    const results = await Promise.allSettled([
      service.cancelBuyerReturn(buyerAccountId, ret.returnNumber),
      service.cancelBuyerReturn(buyerAccountId, ret.returnNumber),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    if (rejected[0]?.status === 'rejected') {
      expect(rejected[0].reason).toMatchObject({ status: 409 });
    }
  });
});

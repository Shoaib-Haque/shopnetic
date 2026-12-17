import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import { FakePaymentProvider } from '@shopnetic/payments';
import {
  adminParcelListQuerySchema,
  deliveryListQuerySchema,
  sellerOrdersListQuerySchema,
} from '@shopnetic/contracts';
import { sweepEscrowRelease } from '../../../workers/src/orders/escrow-release-sweeper.js';
import { AuditService } from '../audit/audit.service.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import type { ApiEnv } from '../config/env.js';
import { CouponService } from '../coupons/coupon.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { AddressService } from '../identity/address.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { StockService } from '../inventory/stock.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { AdminDeliveriesService } from './admin-deliveries.service.js';
import { AdminOrdersService } from './admin-orders.service.js';
import { DeliveryCodeService } from './delivery-code.service.js';
import { DeliveryService } from './delivery.service.js';
import { OrdersService } from './orders.service.js';
import { SellerOrdersService } from './seller-orders.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const meta = {};
const env = {
  NODE_ENV: 'test',
  PAYMENT_PROVIDER: 'fake',
  TAX_PROVIDER: 'fake',
  TAX_FAKE_RATE_BPS: 825,
  CHECKOUT_HOLD_TTL_MINUTES: 15,
  COMMISSION_DEFAULT_BPS: 1000,
} as ApiEnv;

describe.skipIf(!hasDb)('Boxes, plan/50 SH2 (integration)', () => {
  const stamp = `itest-sh2-${randomUUID().slice(0, 8)}`;
  let prisma: PrismaClient;
  let redis: RedisService;
  let checkout: CheckoutService;
  let addresses: AddressService;
  let sellerOrders: SellerOrdersService;
  let delivery: DeliveryService;
  let adminDeliveries: AdminDeliveriesService;
  let adminOrders: AdminOrdersService;
  let buyerOrders: OrdersService;
  let seller: Actor;
  let sellerId: string;
  let staff: Actor;
  let productId: string;
  let dallas: string;
  let reno: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    const audit = new AuditService(pr);
    const provider = new FakePaymentProvider();
    provider.onModuleInit();
    const payments = new PaymentOperationsService(pr, provider);
    const stock = new StockService(pr, audit, new BuyboxService(pr));
    const codes = new DeliveryCodeService(pr, new SecretBoxService(env));
    addresses = new AddressService(pr, audit);
    redis = new RedisService({
      ...env,
      REDIS_URL: process.env['REDIS_URL'] ?? 'redis://localhost:6380',
    });
    await redis.onModuleInit();
    checkout = new CheckoutService(
      pr,
      new ShippingPriceService(pr),
      new TaxService(env),
      provider,
      audit,
      env,
      redis,
      new CouponService(pr, audit),
    );
    sellerOrders = new SellerOrdersService(pr, payments, stock);
    delivery = new DeliveryService(pr, payments, codes);
    adminDeliveries = new AdminDeliveriesService(pr, payments);
    adminOrders = new AdminOrdersService(pr, payments, stock);
    buyerOrders = new OrdersService(pr, codes, payments, stock);

    const account = await prisma.account.create({
      data: { email: `${stamp}-s@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    const row = await prisma.seller.create({
      data: {
        accountId: account.id,
        legalName: stamp,
        country: 'US',
        status: 'approved',
        shop: { create: { slug: stamp, displayName: stamp, autoAcceptOrders: true } },
      },
    });
    sellerId = row.id;
    seller = {
      accountId: account.id,
      plane: 'marketplace',
      grants: [
        {
          role: 'SELLER',
          scopeType: 'seller',
          scopeId: sellerId,
          permissions: [Permission.SELLER_ORDER_FULFIL],
        },
      ],
    };
    const courier = await prisma.account.create({
      data: { email: `${stamp}-d@shopnetic.test`, plane: 'staff', status: 'active' },
    });
    staff = {
      accountId: courier.id,
      plane: 'staff',
      grants: [
        {
          role: 'DELIVERY_STAFF',
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.ORDER_DELIVER],
        },
      ],
    };
    const address = { line1: '1 Main', city: 'Dallas', postalCode: '75001', country: 'US' };
    const places = [];
    for (const name of ['Dallas', 'Reno']) {
      places.push(
        await prisma.warehouse.create({
          data: { sellerId, name, isDefault: name === 'Dallas', address },
        }),
      );
    }
    dallas = places[0]?.id ?? '';
    reno = places[1]?.id ?? '';
    const category = await prisma.category.create({
      data: { slug: stamp, nameI18n: { en: stamp } },
    });
    productId = (
      await prisma.product.create({
        data: {
          titleI18n: { en: stamp },
          slug: stamp,
          categoryId: category.id,
          status: 'active',
        },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.account.updateMany({
      where: { id: { in: [seller.accountId, staff.accountId] } },
      data: { status: 'disabled' },
    });
    await redis.onModuleDestroy();
  });

  /** An offer with units in the two warehouses. */
  async function offer(title: string, units: { dallas?: number; reno?: number }) {
    const sku = `${stamp}-${randomUUID().slice(0, 8)}`;
    const variant = await prisma.variant.create({
      data: { productId, skuCode: sku, comboSignature: sku, status: 'active' },
    });
    const row = await prisma.offer.create({
      data: {
        variantId: variant.id,
        sellerId,
        priceMinor: 2000n,
        currency: 'USD',
        status: 'active',
      },
    });
    for (const [warehouseId, onHand] of [
      [dallas, units.dallas],
      [reno, units.reno],
    ] as const) {
      if (onHand) await prisma.stock.create({ data: { offerId: row.id, warehouseId, onHand } });
    }
    return { offerId: row.id, variantId: variant.id, title };
  }

  /** A buyer with these items in an open checkout with an address. */
  async function openCheckout(items: { item: Awaited<ReturnType<typeof offer>>; qty: number }[]) {
    const buyer = await prisma.account.create({
      data: {
        email: `${stamp}-${randomUUID()}@shopnetic.test`,
        plane: 'marketplace',
        emailVerifiedAt: new Date(),
      },
    });
    const address = await addresses.create(buyer.id, {
      fullName: 'Test Buyer',
      line1: '123 Main St',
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
          create: items.map(({ item, qty }) => ({
            offerId: item.offerId,
            variantId: item.variantId,
            sellerId,
            qty,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: { productTitle: { en: item.title }, sellerName: stamp },
          })),
        },
      },
    });
    const session = await checkout.createSession(buyer.id);
    return {
      buyerId: buyer.id,
      view: await checkout.setAddress(buyer.id, session.id, address.id),
    };
  }

  async function place(
    items: Parameters<typeof openCheckout>[0],
    paymentMethodType: 'card' | 'cod' = 'card',
  ) {
    const { buyerId, view } = await openCheckout(items);
    await checkout.holdStock(buyerId, view.id);
    const { order } = await checkout.placeOrder(buyerId, view.id, randomUUID(), {
      paymentMethodType,
      ...(paymentMethodType === 'card' ? { paymentMethodRef: 'pm_card_visa' } : {}),
      expectedGrandTotalMinor: (await checkout.getSession(buyerId, view.id)).grandTotalMinor,
    });
    const part = order.subOrders[0];
    if (!part) throw new Error('no seller part');
    return { buyerId, order, partId: part.id, view };
  }

  const boxesOf = (subOrderId: string) =>
    prisma.parcel.findMany({
      where: { subOrderId },
      orderBy: { boxNo: 'asc' },
      include: { lines: { orderBy: { id: 'asc' } } },
    });
  const statusOf = async (subOrderId: string) => {
    const part = await prisma.subOrder.findUniqueOrThrow({
      where: { id: subOrderId },
      include: { order: { select: { status: true } } },
    });
    return [part.order.status, part.status];
  };
  async function pack(partId: string, boxId?: string) {
    const { updatedAt } = await sellerOrders.get(seller, partId);
    return sellerOrders.pack(seller, partId, updatedAt, meta, boxId);
  }
  async function pickup(boxId: string) {
    await delivery.take(staff, boxId, meta);
    const { parcelCode } = await prisma.parcel.findUniqueOrThrow({ where: { id: boxId } });
    return delivery.pickup(staff, boxId, parcelCode ?? '');
  }
  const deliver = async (o: { buyerId: string; order: { orderNumber: string } }, boxId: string) => {
    const view = await buyerOrders.getMyOrderByNumber(o.buyerId, o.order.orderNumber);
    const code = view.subOrders[0]?.boxes.find((b) => b.id === boxId)?.deliveryCode ?? '';
    await delivery.deliver(staff, boxId, { receivedBy: 'Jane', code }, meta);
    return code;
  };
  const two = async () =>
    place([
      { item: await offer('Tee', { dallas: 5 }), qty: 2 },
      { item: await offer('Mug', { reno: 5 }), qty: 1 },
    ]);

  it('one warehouse with everything is one box, also when the other has some (SH-P5)', async () => {
    const o = await place([
      { item: await offer('Tee', { dallas: 5, reno: 5 }), qty: 2 },
      { item: await offer('Mug', { reno: 5 }), qty: 1 },
    ]);
    expect(o.view.groups[0]?.boxCount).toBe(1);
    const boxes = await boxesOf(o.partId);
    expect(boxes.map((b) => [b.boxNo, b.warehouseId, b.status, b.lines.length])).toEqual([
      [1, reno, 'waiting', 2],
    ]);
  });

  it('two warehouses are two boxes with one shipping fee, the same before and after the hold', async () => {
    const tee = await offer('Tee', { dallas: 1, reno: 0 });
    const mug = await offer('Mug', { reno: 1 });
    const { buyerId, view } = await openCheckout([
      { item: tee, qty: 1 },
      { item: mug, qty: 1 },
    ]);
    const [before] = view.groups;
    expect(before?.boxCount).toBe(2);
    // The last units: after the hold nothing is free, and it is still two boxes.
    await checkout.holdStock(buyerId, view.id);
    const [after] = (await checkout.getSession(buyerId, view.id)).groups;
    expect([after?.boxCount, after?.shippingMinor]).toEqual([2, before?.shippingMinor]);
  });

  it('a line that no warehouse has whole goes in two boxes, and the units add up', async () => {
    const o = await place([{ item: await offer('Tee', { dallas: 2, reno: 2 }), qty: 3 }]);
    const boxes = await boxesOf(o.partId);
    expect(boxes.map((b) => b.warehouseId)).toEqual([dallas, reno]);
    expect(boxes.flatMap((b) => b.lines).reduce((sum, l) => sum + l.qty, 0)).toBe(3);
  });

  it('too few units anywhere: the checkout says what is left', async () => {
    const { buyerId, view } = await openCheckout([
      { item: await offer('Tee', { dallas: 1, reno: 1 }), qty: 3 },
    ]);
    await expect(checkout.holdStock(buyerId, view.id)).rejects.toMatchObject({
      code: 'STOCK_UNAVAILABLE',
    });
  });

  it('cash on delivery stays one box until SH3 (SH-P9)', async () => {
    const o = await place(
      [
        { item: await offer('Tee', { dallas: 5 }), qty: 1 },
        { item: await offer('Mug', { reno: 5 }), qty: 1 },
      ],
      'cod',
    );
    const boxes = await boxesOf(o.partId);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]?.lines).toHaveLength(2);
  });

  it('the whole way of two boxes: one charge, own codes, delivered with the last (B2 to B6)', async () => {
    const o = await two();
    const [first, second] = await boxesOf(o.partId);
    if (!first || !second) throw new Error('two boxes expected');

    // The seller packs one; only that one is for delivery staff.
    const packed = await pack(o.partId, first.id);
    expect(packed.boxes.map((b) => [b.boxNo, b.status, b.warehouseName, b.items.length])).toEqual([
      [1, 'packed', 'Dallas', 1],
      [2, 'waiting', 'Reno', 1],
    ]);
    expect(packed.events.find((e) => e.type === 'packed')?.boxNo).toBe(1);
    expect(await statusOf(o.partId)).toEqual(['placed', 'confirmed']);
    await expect(delivery.get(staff, second.id)).rejects.toMatchObject({ status: 404 });
    expect(await delivery.get(staff, first.id)).toMatchObject({ boxNo: 1, boxCount: 2 });

    // The first pickup charges the card for everything.
    expect((await pickup(first.id)).status).toBe('picked_up');
    const captures = () => prisma.paymentCapture.findMany({ where: { subOrderId: o.partId } });
    expect(await captures()).toMatchObject([{ status: 'succeeded', parcelId: first.id }]);
    expect(await statusOf(o.partId)).toEqual(['partially_shipped', 'picked_up']);

    // It is still work for the seller, and the second box can be packed now.
    const list = await sellerOrders.list(
      seller,
      sellerOrdersListQuerySchema.parse({ tab: 'to_pack', limit: 50 }),
    );
    expect(list.data.map((s) => s.id)).toContain(o.partId);
    await pack(o.partId);
    const places = (await delivery.get(staff, second.id)).pickupPlaces;
    expect(places.map((p) => p.name)).toEqual(['Reno']);

    const journals = () => prisma.ledgerJournal.count({ where: { refId: o.partId } });
    const charged = await journals();
    await pickup(second.id);
    expect(await captures()).toHaveLength(1);
    expect(await journals()).toBe(charged);
    expect(await statusOf(o.partId)).toEqual(['shipped', 'picked_up']);

    // Each box has its own code; the code of the other box does not open it.
    const code1 = await deliver(o, first.id);
    expect(await statusOf(o.partId)).toEqual(['partially_delivered', 'picked_up']);
    const earned = () =>
      prisma.pointsEntry.count({ where: { subOrderId: o.partId, kind: 'earn' } });
    expect(await earned()).toBe(0);
    const view = await buyerOrders.getMyOrderByNumber(o.buyerId, o.order.orderNumber);
    const code2 = view.subOrders[0]?.boxes[1]?.deliveryCode;
    expect(view.subOrders[0]?.boxes[0]?.deliveryCode).toBeNull();
    expect(code2).toMatch(/^\d{6}$/);
    if (code1 !== code2) {
      await expect(
        delivery.deliver(staff, second.id, { receivedBy: 'Jane', code: code1 }, meta),
      ).rejects.toMatchObject({ code: 'CODE_INVALID' });
    }

    // Seven days later the money still waits for the open box (SH-T31).
    const week = new Date(Date.now() + 8 * 86_400_000);
    const logger = { info: () => {}, warn: () => {}, error: () => {} };
    await sweepEscrowRelease({ prisma, logger, now: week });
    const released = () =>
      prisma.ledgerJournal.count({ where: { refId: o.partId, type: 'release' } });
    expect(await released()).toBe(0);

    await deliver(o, second.id);
    expect(await statusOf(o.partId)).toEqual(['delivered', 'delivered']);
    expect(await earned()).toBe(1);
    const part = await prisma.subOrder.findUniqueOrThrow({ where: { id: o.partId } });
    const [, last] = await boxesOf(o.partId);
    expect(part.deliveredAt).toEqual(last?.deliveredAt);
    await sweepEscrowRelease({ prisma, logger, now: week });
    expect(await released()).toBe(1);
  });

  it('two pickups at the same moment charge the card once (SH-T31)', async () => {
    const o = await two();
    await pack(o.partId);
    const [first, second] = await boxesOf(o.partId);
    if (!first || !second) throw new Error('two boxes expected');
    await delivery.take(staff, first.id, meta);
    await delivery.take(staff, second.id, meta);
    const answers = await Promise.allSettled(
      [first, second].map(async (b) => {
        const { parcelCode } = await prisma.parcel.findUniqueOrThrow({ where: { id: b.id } });
        return delivery.pickup(staff, b.id, parcelCode ?? '');
      }),
    );
    // The slower one may be told to wait for the payment, then it works.
    for (const [i, a] of answers.entries()) {
      if (a.status === 'fulfilled') continue;
      expect(a.reason).toMatchObject({ code: 'PAYMENT_PENDING' });
      const box = (await boxesOf(o.partId))[i];
      await delivery.pickup(staff, box?.id ?? '', box?.parcelCode ?? '');
    }
    expect((await boxesOf(o.partId)).map((b) => b.status)).toEqual(['picked_up', 'picked_up']);
    expect(await prisma.paymentCapture.count({ where: { subOrderId: o.partId } })).toBe(1);
    expect(await prisma.ledgerJournal.count({ where: { refId: o.partId, type: 'sale' } })).toBe(1);
  });

  it('until SH3 one of two boxes cannot go back; a failed try that comes again is fine', async () => {
    const o = await two();
    await pack(o.partId);
    const [first] = await boxesOf(o.partId);
    if (!first) throw new Error('a box expected');
    await pickup(first.id);
    await expect(
      delivery.attemptFailed(staff, first.id, { attemptNo: 1, reason: 'refused' }, meta),
    ).rejects.toMatchObject({ code: 'BOX_RETURN_NOT_READY', status: 409 });
    expect(await prisma.deliveryAttempt.count({ where: { parcelId: first.id } })).toBe(0);
    await delivery.attemptFailed(staff, first.id, { attemptNo: 1, reason: 'nobody_home' }, meta);
    expect(await statusOf(o.partId)).toEqual(['partially_shipped', 'picked_up']);
  });

  it('a packed box stops the buyer; before that a cancel closes every box', async () => {
    const o = await two();
    const cancel = async () => {
      const view = await buyerOrders.getMyOrderByNumber(o.buyerId, o.order.orderNumber);
      const part = view.subOrders[0];
      return {
        canCancel: part?.canCancel,
        run: () =>
          buyerOrders.cancelMySubOrder(
            { accountId: o.buyerId, plane: 'marketplace', grants: [] },
            o.order.orderNumber,
            o.partId,
            { expectedUpdatedAt: part?.updatedAt ?? '', reason: 'changed_mind' },
            meta,
          ),
      };
    };
    const other = await two();
    const [box] = await boxesOf(other.partId);
    await pack(other.partId, box?.id);
    const blocked = await buyerOrders.getMyOrderByNumber(other.buyerId, other.order.orderNumber);
    expect(blocked.subOrders[0]).toMatchObject({ status: 'confirmed', canCancel: false });

    const c = await cancel();
    expect(c.canCancel).toBe(true);
    await c.run();
    expect((await boxesOf(o.partId)).map((b) => b.status)).toEqual(['cancelled', 'cancelled']);
    await expect(pack(o.partId)).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  it('staff lists count boxes; admin sees both with their items', async () => {
    const o = await two();
    await pack(o.partId);
    const ids = (await boxesOf(o.partId)).map((b) => b.id);
    const shown: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await delivery.list(
        staff,
        deliveryListQuerySchema.parse({ view: 'pickup', limit: 50, cursor }),
      );
      shown.push(...page.data.map((p) => p.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(shown).toEqual(expect.arrayContaining(ids));
    expect(new Set(shown).size).toBe(shown.length);

    const waiting: string[] = [];
    do {
      const page = await adminDeliveries.list(
        adminParcelListQuerySchema.parse({ view: 'waiting_pickup', limit: 10, cursor }),
      );
      waiting.push(...page.data.map((p) => p.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(waiting.filter((id) => ids.includes(id)).sort()).toEqual([...ids].sort());
    expect(new Set(waiting).size).toBe(waiting.length);

    const detail = await adminOrders.get(o.order.id);
    expect(detail.parcels[0]?.boxes.map((b) => b.items.map((i) => i.title))).toEqual([
      ['Tee'],
      ['Mug'],
    ]);
  });

  it('one box is given to somebody else without moving the other', async () => {
    const o = await two();
    await pack(o.partId);
    const [first, second] = await boxesOf(o.partId);
    if (!first || !second) throw new Error('two boxes expected');
    await delivery.take(staff, first.id, meta);
    expect((await boxesOf(o.partId)).map((b) => b.assignedTo)).toEqual([staff.accountId, null]);
    await delivery.release(staff, first.id, meta);
    expect((await boxesOf(o.partId)).map((b) => b.assignedTo)).toEqual([null, null]);
  });
});

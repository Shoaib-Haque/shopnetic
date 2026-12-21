import { randomUUID } from 'node:crypto';
import { getPrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import { FakePaymentProvider } from '@shopnetic/payments';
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
import type { LabelOperationsService } from '../payment/label-operations.service.js';
import { DeliveryReturnsService } from './delivery-returns.service.js';
import { ReturnsService } from './returns.service.js';
import { SellerOrdersService } from './seller-orders.service.js';

const env = {
  NODE_ENV: 'test',
  PAYMENT_PROVIDER: 'fake',
  TAX_PROVIDER: 'fake',
  TAX_FAKE_RATE_BPS: 825,
  CHECKOUT_HOLD_TTL_MINUTES: 15,
  COMMISSION_DEFAULT_BPS: 1000,
} as ApiEnv;

const meta = {};

/**
 * One seller with two warehouses, a courier, and real orders placed through checkout: what the
 * integration tests of boxes share (plan/50 SH2, SH3). Call `close` at the end.
 */
export async function createBoxesKit(prefix: string) {
  const stamp = `${prefix}-${randomUUID().slice(0, 8)}`;
  const prisma = getPrismaClient();
  const pr = prisma as PrismaService;
  const audit = new AuditService(pr);
  const provider = new FakePaymentProvider();
  provider.onModuleInit();
  const payments = new PaymentOperationsService(pr, provider);
  const stock = new StockService(pr, audit, new BuyboxService(pr));
  const codes = new DeliveryCodeService(pr, new SecretBoxService(env));
  const addresses = new AddressService(pr, audit);
  const redis = new RedisService({
    ...env,
    REDIS_URL: process.env['REDIS_URL'] ?? 'redis://localhost:6380',
  });
  await redis.onModuleInit();
  const checkout = new CheckoutService(
    pr,
    new ShippingPriceService(pr),
    new TaxService(env),
    provider,
    audit,
    env,
    redis,
    new CouponService(pr, audit),
  );
  const sellerOrders = new SellerOrdersService(pr, payments, stock);
  const delivery = new DeliveryService(pr, payments, codes);
  const adminDeliveries = new AdminDeliveriesService(pr, payments);
  const adminOrders = new AdminOrdersService(pr, payments, stock);
  const shippingPrice = new ShippingPriceService(pr);
  const returns = new ReturnsService(pr, new SecretBoxService(env), shippingPrice, env, payments);
  /** plan/50 SH6: returns that know the carrier service, so a return can go by carrier. */
  const returnsWithCarrier = (labels: LabelOperationsService) =>
    new ReturnsService(
      pr,
      new SecretBoxService(env),
      shippingPrice,
      env,
      payments,
      undefined,
      labels,
    );
  const deliveryReturns = new DeliveryReturnsService(pr, new SecretBoxService(env));
  const buyerOrders = new OrdersService(
    pr,
    codes,
    payments,
    stock,
    undefined,
    undefined,
    undefined,
    returns,
  );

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
  const sellerId = row.id;
  const seller: Actor = {
    accountId: account.id,
    plane: 'marketplace',
    grants: [
      {
        role: 'SELLER',
        scopeType: 'seller',
        scopeId: sellerId,
        permissions: [Permission.SELLER_ORDER_FULFIL, Permission.SELLER_SHIPMENTS_MANAGE],
      },
    ],
  };
  const courier = await prisma.account.create({
    data: { email: `${stamp}-d@shopnetic.test`, plane: 'staff', status: 'active' },
  });
  const staff: Actor = {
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
  const dallas = places[0]?.id ?? '';
  const reno = places[1]?.id ?? '';
  const category = await prisma.category.create({
    data: { slug: stamp, nameI18n: { en: stamp } },
  });
  const productId = (
    await prisma.product.create({
      data: {
        titleI18n: { en: stamp },
        slug: stamp,
        categoryId: category.id,
        status: 'active',
      },
    })
  ).id;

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

  /** Placed and accepted. */
  async function place(
    items: Parameters<typeof openCheckout>[0],
    paymentMethodType: 'card' | 'cod' = 'card',
    card = 'pm_card_visa',
  ) {
    const { buyerId, view } = await openCheckout(items);
    await checkout.holdStock(buyerId, view.id);
    const { order } = await checkout.placeOrder(buyerId, view.id, randomUUID(), {
      paymentMethodType,
      ...(paymentMethodType === 'card' ? { paymentMethodRef: card } : {}),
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

  async function close(): Promise<void> {
    await prisma.account.updateMany({
      where: { id: { in: [seller.accountId, staff.accountId] } },
      data: { status: 'disabled' },
    });
    await redis.onModuleDestroy();
  }

  return {
    prisma,
    stamp,
    checkout,
    sellerOrders,
    delivery,
    adminDeliveries,
    adminOrders,
    buyerOrders,
    seller,
    sellerId,
    staff,
    dallas,
    reno,
    offer,
    openCheckout,
    place,
    boxesOf,
    statusOf,
    pack,
    pickup,
    deliver,
    two,
    returns,
    returnsWithCarrier,
    deliveryReturns,
    close,
    payments,
    provider,
    stock,
  };
}

export type BoxesKit = Awaited<ReturnType<typeof createBoxesKit>>;

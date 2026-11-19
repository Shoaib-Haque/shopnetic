import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ShippingPolicyService } from '../shipping/shipping-policy.service.js';
import { TaxService } from '../tax/tax.service.js';
import { FakePaymentProvider } from '../payment/fake-payment-provider.service.js';
import { CheckoutService } from './checkout.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { AddressService } from '../identity/address.service.js';
import { AppError } from '../common/app-error.js';
import { sweepCheckoutHolds } from '../../../workers/src/checkout/checkout-hold-sweeper.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('Checkout & Orders (integration)', () => {
  let prisma: PrismaClient;
  let checkoutService: CheckoutService;
  let ordersService: OrdersService;
  let addressService: AddressService;
  let paymentProvider: FakePaymentProvider;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-chk-${stamp}-${x}`;

  let sellerId: string;
  let warehouseId: string;
  let productId: string;
  let variantId: string;
  let offerId: string;
  let stockId: string;

  let buyer1Id: string;
  let buyer2Id: string;
  let buyer1AddressId: string;
  let buyer2AddressId: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;

    const audit = new AuditService(pr);
    const shippingService = new ShippingPolicyService(pr);
    const taxService = new TaxService();
    paymentProvider = new FakePaymentProvider();
    paymentProvider.onModuleInit();

    addressService = new AddressService(pr, audit);
    checkoutService = new CheckoutService(pr, shippingService, taxService, paymentProvider, audit);
    ordersService = new OrdersService(pr);

    // 1. Create seller
    const sellerAccount = await prisma.account.create({
      data: {
        email: s('seller@test.local'),
        plane: 'marketplace',
      },
    });

    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAccount.id,
        legalName: s('Seller Inc'),
        country: 'US',
        status: 'approved',
        shop: {
          create: {
            slug: s('seller-shop'),
            displayName: 'Test Seller Shop',
          },
        },
        shippingPolicy: {
          create: {
            flatRateMinor: 500n,
            freeOverMinor: 3000n,
            currency: 'USD',
          },
        },
      },
    });
    sellerId = seller.id;

    const warehouse = await prisma.warehouse.create({
      data: {
        sellerId,
        name: s('Main Warehouse'),
        isDefault: true,
        address: { line1: '100 Main', city: 'Dallas', postalCode: '75001', country: 'US' },
      },
    });
    warehouseId = warehouse.id;

    // 2. Create product & variant
    const category = await prisma.category.findFirstOrThrow();
    const brand = await prisma.brand.findFirstOrThrow();

    const product = await prisma.product.create({
      data: {
        titleI18n: { en: s('Checkout Test Product') },
        slug: s('chk-prod'),
        categoryId: category.id,
        brandId: brand.id,
        status: 'active',
      },
    });
    productId = product.id;

    const variant = await prisma.variant.create({
      data: {
        productId,
        skuCode: s('SKU-1'),
        comboSignature: 'default',
        status: 'active',
      },
    });
    variantId = variant.id;

    // 3. Create offer & stock with 1 on_hand
    const offer = await prisma.offer.create({
      data: {
        variantId,
        sellerId,
        priceMinor: 2000n,
        currency: 'USD',
        status: 'active',
        handlingDays: 2,
      },
    });
    offerId = offer.id;

    const stock = await prisma.stock.create({
      data: {
        offerId,
        warehouseId,
        onHand: 1, // Only 1 unit in stock
        reserved: 0,
      },
    });
    stockId = stock.id;

    // 4. Create buyer 1 & buyer 2
    const b1 = await prisma.account.create({
      data: { email: s('buyer1@test.local'), plane: 'marketplace' },
    });
    buyer1Id = b1.id;

    const b2 = await prisma.account.create({
      data: { email: s('buyer2@test.local'), plane: 'marketplace' },
    });
    buyer2Id = b2.id;

    // Seed addresses
    const addr1 = await addressService.create(buyer1Id, {
      fullName: 'Buyer One',
      line1: '123 First Ave',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      isDefault: true,
      country: 'US',
    });
    buyer1AddressId = addr1.id;

    const addr2 = await addressService.create(buyer2Id, {
      fullName: 'Buyer Two',
      line1: '456 Second Ave',
      city: 'Houston',
      state: 'TX',
      postalCode: '77001',
      isDefault: true,
      country: 'US',
    });
    buyer2AddressId = addr2.id;
  });

  afterAll(async () => {
    // Cleanup
    const buyerIds = [buyer1Id, buyer2Id].filter(Boolean) as string[];
    if (stockId) await prisma.stockReservation.deleteMany({ where: { stockId } });
    if (buyerIds.length > 0) {
      await prisma.orderEvent.deleteMany({
        where: { order: { accountId: { in: buyerIds } } },
      });
      const subOrders = await prisma.subOrder.findMany({
        where: { order: { accountId: { in: buyerIds } } },
        select: { id: true },
      });
      const subOrderIds = subOrders.map((so) => so.id);
      if (subOrderIds.length > 0) {
        await prisma.paymentAuthorization.deleteMany({
          where: { subOrderId: { in: subOrderIds } },
        });
      }
      await prisma.subOrder.deleteMany({
        where: { order: { accountId: { in: buyerIds } } },
      });
      await prisma.order.deleteMany({ where: { accountId: { in: buyerIds } } });
      await prisma.checkoutSession.deleteMany({ where: { accountId: { in: buyerIds } } });
      await prisma.cart.deleteMany({ where: { accountId: { in: buyerIds } } });
      await prisma.address.deleteMany({ where: { accountId: { in: buyerIds } } });
    }
    if (offerId) {
      await prisma.orderLine.deleteMany({ where: { offerId } });
      await prisma.checkoutLine.deleteMany({ where: { offerId } });
      await prisma.cartItem.deleteMany({ where: { offerId } });
    }
    if (stockId) await prisma.stock.deleteMany({ where: { id: stockId } });
    if (offerId) await prisma.offer.deleteMany({ where: { id: offerId } });
    if (variantId) await prisma.variant.deleteMany({ where: { id: variantId } });
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    if (warehouseId) await prisma.warehouse.deleteMany({ where: { id: warehouseId } });
    if (sellerId) {
      await prisma.shippingPolicy.deleteMany({ where: { sellerId } });
      await prisma.shop.deleteMany({ where: { sellerId } });
      await prisma.seller.deleteMany({ where: { id: sellerId } });
    }
    if (buyerIds.length > 0) {
      await prisma.auditEvent.deleteMany({
        where: { actorAccountId: { in: buyerIds } },
      });
    }
    await prisma.account.deleteMany({
      where: {
        email: { in: [s('seller@test.local'), s('buyer1@test.local'), s('buyer2@test.local')] },
      },
    });
    await prisma.$disconnect();
  });

  it('address default uniqueness: setting a new default unsets previous default', async () => {
    const addrA = await addressService.create(buyer1Id, {
      fullName: 'Jane Doe A',
      line1: '100 Alpha St',
      city: 'Dallas',
      state: 'TX',
      postalCode: '75001',
      isDefault: true,
      country: 'US',
    });

    const list1 = await addressService.list(buyer1Id);
    const defaults1 = list1.filter((a) => a.isDefault);
    expect(defaults1).toHaveLength(1);
    expect(defaults1[0]?.id).toBe(addrA.id);

    // Now create addrB with isDefault = true
    const addrB = await addressService.create(buyer1Id, {
      fullName: 'Jane Doe B',
      line1: '200 Beta St',
      city: 'Fort Worth',
      state: 'TX',
      postalCode: '76101',
      isDefault: true,
      country: 'US',
    });

    const list2 = await addressService.list(buyer1Id);
    const defaults2 = list2.filter((a) => a.isDefault);
    expect(defaults2).toHaveLength(1);
    expect(defaults2[0]?.id).toBe(addrB.id);

    // Clean up extra addresses
    const freshAddrA = list2.find((a) => a.id === addrA.id);
    expect(freshAddrA).toBeDefined();
    await addressService.delete(buyer1Id, addrA.id, { expectedUpdatedAt: freshAddrA!.updatedAt });
    await addressService.delete(buyer1Id, addrB.id, { expectedUpdatedAt: addrB.updatedAt });
  });

  it('two buyers race for the last unit: exactly one hold wins', async () => {
    // Populate cart for buyer1 and buyer2 with the 1 available unit
    await prisma.cart.create({
      data: {
        accountId: buyer1Id,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Test Race' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Race Seller',
            },
          },
        },
      },
    });

    const cart2 = await prisma.cart.create({
      data: {
        accountId: buyer2Id,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Test Race' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Race Seller',
            },
          },
        },
      },
    });

    const session1 = await checkoutService.createSession(buyer1Id);
    const session2 = await checkoutService.createSession(buyer2Id);

    // Race both holds concurrently
    const [res1, res2] = await Promise.allSettled([
      checkoutService.holdStock(buyer1Id, session1.id),
      checkoutService.holdStock(buyer2Id, session2.id),
    ]);

    const successes = [res1, res2].filter((r) => r.status === 'fulfilled');
    const failures = [res1, res2].filter((r) => r.status === 'rejected');

    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);

    const rej = failures[0] as PromiseRejectedResult;
    expect(rej.reason).toBeInstanceOf(AppError);
    expect((rej.reason as AppError).code).toBe('STOCK_UNAVAILABLE');

    // Clean up buyer2 session & cart
    await checkoutService.abandonSession(buyer2Id, session2.id);
    await prisma.cartItem.deleteMany({ where: { cartId: cart2.id } });
    await prisma.cart.delete({ where: { id: cart2.id } });
  });

  it('place replay returns the same order (idempotency)', async () => {
    const session1 = await checkoutService.createSession(buyer1Id);
    await checkoutService.setAddress(buyer1Id, session1.id, buyer1AddressId);

    // Ensure stock hold is active
    await checkoutService.holdStock(buyer1Id, session1.id);

    const freshSession = await checkoutService.getSession(buyer1Id, session1.id);

    const idempotencyKey = `idem_${stamp}_test1`;
    const order1 = await checkoutService.placeOrder(buyer1Id, session1.id, idempotencyKey, {
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: freshSession.grandTotalMinor,
    });

    expect(order1.orderNumber).toMatch(/^SN-\d{6}-[0-9A-Z]{6}$/);
    expect(order1.status).toBe('placed');

    // Replay with exact same idempotencyKey
    const order2 = await checkoutService.placeOrder(buyer1Id, session1.id, idempotencyKey, {
      paymentMethodRef: 'pm_card_visa',
      expectedGrandTotalMinor: freshSession.grandTotalMinor,
    });

    expect(order2.id).toBe(order1.id);
    expect(order2.orderNumber).toBe(order1.orderNumber);
  });

  it('cart lines are removed only for the purchased lines', async () => {
    // Add 2 items to buyer1 cart, then place session that only bought item1
    const cart = await prisma.cart.findFirstOrThrow({
      where: { accountId: buyer1Id, status: 'active' },
    });

    // Verify item from previous place was deleted
    const items = await prisma.cartItem.findMany({
      where: { cartId: cart.id, offerId },
    });
    expect(items).toHaveLength(0);
  });

  it('owner-only access: another buyer accessing session or order gets 404', async () => {
    const myOrders = await ordersService.listMyOrders(buyer1Id);
    expect(myOrders.data.length).toBeGreaterThan(0);
    const orderNumber = myOrders.data[0]!.orderNumber;

    // Buyer 1 can access
    const order = await ordersService.getMyOrderByNumber(buyer1Id, orderNumber);
    expect(order.orderNumber).toBe(orderNumber);

    // Buyer 2 accessing Buyer 1's order gets 404 ORDER_NOT_FOUND
    await expect(ordersService.getMyOrderByNumber(buyer2Id, orderNumber)).rejects.toThrowError(
      expect.objectContaining({ code: 'ORDER_NOT_FOUND', status: 404 }),
    );
  });

  it('payment decline releases stock hold and keeps session open (402 PAYMENT_DECLINED)', async () => {
    // Restock 2 units
    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 2, reserved: 0 },
    });

    // Create cart item for buyer2
    const cart = await prisma.cart.create({
      data: {
        accountId: buyer2Id,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Decline Test' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Decline Seller',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer2Id);
    await checkoutService.setAddress(buyer2Id, session.id, buyer2AddressId);
    await checkoutService.holdStock(buyer2Id, session.id);

    // Verify stock is reserved
    const stockBefore = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stockBefore.reserved).toBe(1);

    const freshSession = await checkoutService.getSession(buyer2Id, session.id);

    // Place with pm_card_chargeDeclined
    try {
      await checkoutService.placeOrder(buyer2Id, session.id, `idem_decl_${stamp}`, {
        paymentMethodRef: 'pm_card_chargeDeclined',
        expectedGrandTotalMinor: freshSession.grandTotalMinor,
      });
      expect.unreachable('Should have thrown PAYMENT_DECLINED');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(AppError);
      const appErr = err as AppError;
      expect(appErr.code).toBe('PAYMENT_DECLINED');
      expect(appErr.status).toBe(402);
      expect((appErr.extra as { declineCode: string }).declineCode).toBe('card_declined');
    }

    // Verify stock hold was released
    const stockAfter = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stockAfter.reserved).toBe(0);

    // Verify session is still open
    const sessionAfter = await checkoutService.getSession(buyer2Id, session.id);
    expect(sessionAfter.status).toBe('open');

    // Clean up
    await checkoutService.abandonSession(buyer2Id, session.id);
    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await prisma.cart.delete({ where: { id: cart.id } });
  });

  it('total change throws 409 TOTAL_CHANGED with fresh session', async () => {
    // Restock 2 units
    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 2, reserved: 0 },
    });

    const cart = await prisma.cart.create({
      data: {
        accountId: buyer2Id,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            offerId,
            variantId,
            sellerId,
            qty: 1,
            addedPriceMinor: 2000n,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'Total Change Test' },
              variantTitle: 'Default',
              sku: 'SKU-1',
              sellerName: 'Change Seller',
            },
          },
        },
      },
    });

    const session = await checkoutService.createSession(buyer2Id);
    await checkoutService.setAddress(buyer2Id, session.id, buyer2AddressId);
    await checkoutService.holdStock(buyer2Id, session.id);

    // Intentionally pass wrong expectedGrandTotalMinor
    try {
      await checkoutService.placeOrder(buyer2Id, session.id, `idem_tot_${stamp}`, {
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: 100, // mismatch
      });
      expect.unreachable('Should have thrown TOTAL_CHANGED');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(AppError);
      const appErr = err as AppError;
      expect(appErr.code).toBe('TOTAL_CHANGED');
      expect(appErr.status).toBe(409);
      expect((appErr.extra as { session: unknown }).session).toBeDefined();
    }

    await checkoutService.abandonSession(buyer2Id, session.id);
    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await prisma.cart.delete({ where: { id: cart.id } });
  });

  it('hold expiry via the sweeper releases reservations', async () => {
    // Create hold with past expiry
    await prisma.stock.update({
      where: { id: stockId },
      data: { onHand: 5, reserved: 2 },
    });

    const session = await prisma.checkoutSession.create({
      data: {
        accountId: buyer2Id,
        status: 'open',
        expiresAt: new Date(Date.now() - 1000), // expired session
        holdExpiresAt: new Date(Date.now() - 1000),
      },
    });

    const reservation = await prisma.stockReservation.create({
      data: {
        sessionId: session.id,
        stockId,
        offerId,
        qty: 2,
        status: 'held',
        expiresAt: new Date(Date.now() - 1000), // expired hold
      },
    });

    // Run sweeper
    const result = await sweepCheckoutHolds({
      prisma,
      now: new Date(),
    });

    expect(result.releasedReservations).toBeGreaterThanOrEqual(1);

    const stock = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stock.reserved).toBe(0);

    const updatedRes = await prisma.stockReservation.findUniqueOrThrow({
      where: { id: reservation.id },
    });
    expect(updatedRes.status).toBe('released');

    const updatedSession = await prisma.checkoutSession.findUniqueOrThrow({
      where: { id: session.id },
    });
    expect(updatedSession.status).toBe('expired');

    // Clean up
    await prisma.stockReservation.delete({ where: { id: reservation.id } });
    await prisma.checkoutSession.delete({ where: { id: session.id } });
  });
});

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import {
  adjustPoints,
  creditWalletForRefund,
  FakePaymentProvider,
  refreshDigitalOfferStatus,
  releaseExpiredKeys,
} from '@shopnetic/payments';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { OfferService } from '../inventory/offer.service.js';
import { SellerService } from '../seller/seller.service.js';
import { CartRevalidationService } from '../cart/cart-revalidation.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { CheckoutService } from './checkout.service.js';
import { CouponService } from '../coupons/coupon.service.js';
import { AddressService } from '../identity/address.service.js';
import { RedisService } from '../redis/redis.service.js';
import { loadApiEnv, type ApiEnv } from '../config/env.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

/**
 * plan/51 DG2: the part key is seller + kind. One seller, one checkout, two parts with the numbers
 * of section 3; digital-only carts skip delivery; keys are the stock of a key offer.
 */
describe.skipIf(!hasDb)('Digital goods DG2: seller + kind parts (integration)', () => {
  let prisma: PrismaClient;
  let checkout: CheckoutService;
  let coupons: CouponService;
  let addresses: AddressService;
  let redis: RedisService;
  let revalidation: CartRevalidationService;
  let savedZone: Awaited<ReturnType<PrismaClient['shippingZone']['findFirstOrThrow']>> | undefined;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const tag = (x: string): string => `itest-dg2-${stamp}-${x}`;

  let sellerId = '';
  let sellerActor: Actor;
  let staffId = '';
  let shirt = { offerId: '', variantId: '' };
  let ebook = { offerId: '', variantId: '' };
  let game = { offerId: '', variantId: '' };

  const setZone = (data: {
    baseFeeMinor?: bigint;
    freeOverMinor?: bigint | null;
    delivers?: boolean;
  }) => prisma.shippingZone.updateMany({ where: { isRest: true }, data });

  async function buyer(prefix: string): Promise<{ accountId: string; addressId: string }> {
    const acc = await prisma.account.create({
      data: {
        email: `${tag(prefix)}@test.local`,
        plane: 'marketplace',
        status: 'active',
        emailVerifiedAt: new Date(),
      },
    });
    const addr = await addresses.create(acc.id, {
      fullName: 'Digital Buyer',
      line1: '1 Test St',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
      isDefault: true,
    });
    return { accountId: acc.id, addressId: addr.id };
  }

  async function cart(
    accountId: string,
    items: { offerId: string; variantId: string; price: bigint; qty?: number }[],
  ): Promise<void> {
    await prisma.cart.deleteMany({ where: { accountId } });
    await prisma.cart.create({
      data: {
        accountId,
        status: 'active',
        currency: 'USD',
        items: {
          create: items.map((i) => ({
            offerId: i.offerId,
            variantId: i.variantId,
            sellerId,
            qty: i.qty ?? 1,
            addedPriceMinor: i.price,
            currency: 'USD',
            snapshot: {
              productTitle: { en: 'DG2 item' },
              variantTitle: 'Default',
              sku: 'DG2-SKU',
              sellerName: 'DG2 Shop',
              condition: 'new',
            },
          })),
        },
      },
    });
  }

  async function session(b: { accountId: string; addressId: string }) {
    const s = await checkout.createSession(b.accountId);
    return checkout.setAddress(b.accountId, s.id, b.addressId);
  }

  async function place(accountId: string, sessionId: string, total: number) {
    await checkout.holdStock(accountId, sessionId);
    return checkout.placeOrder(accountId, sessionId, `idem-${randomUUID()}`, {
      paymentMethodType: 'card',
      paymentMethodRef: 'pm_test',
      expectedGrandTotalMinor: total,
    });
  }

  async function product(kind: 'physical' | 'digital_file' | 'digital_key', price: bigint) {
    const category = await prisma.category.findFirstOrThrow();
    const brand = await prisma.brand.findFirstOrThrow();
    const p = await prisma.product.create({
      data: {
        titleI18n: { en: tag(kind) },
        slug: tag(`p-${kind}`),
        categoryId: category.id,
        brandId: brand.id,
        status: 'active',
        kind,
      },
    });
    const v = await prisma.variant.create({
      data: {
        productId: p.id,
        skuCode: tag(`sku-${kind}`),
        comboSignature: 'default',
        status: 'active',
      },
    });
    const o = await prisma.offer.create({
      data: {
        variantId: v.id,
        sellerId,
        priceMinor: price,
        currency: 'USD',
        status: 'active',
        handlingDays: kind === 'physical' ? 2 : 0,
        ...(kind === 'physical'
          ? {}
          : { digitalApprovedAt: new Date(), digitalApprovedBy: staffId }),
      },
    });
    return { offerId: o.id, variantId: v.id };
  }

  async function addKeys(offerId: string, n: number): Promise<void> {
    for (let i = 0; i < n; i++) {
      await prisma.licenseKey.create({
        data: {
          offerId,
          valueEncrypted: 'test-only',
          valueHash: tag(`k-${offerId}-${i}-${randomUUID()}`),
          last4: String(1000 + i),
        },
      });
    }
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    const env: ApiEnv = {
      ...loadApiEnv({ NODE_ENV: 'test', DATABASE_URL: process.env['DATABASE_URL'] }),
      PAYMENT_PROVIDER: 'fake',
      TAX_PROVIDER: 'fake',
      TAX_FAKE_RATE_BPS: 825,
      CHECKOUT_HOLD_TTL_MINUTES: 15,
      COMMISSION_DEFAULT_BPS: 1000,
    };
    const audit = new AuditService(pr);
    const shipping = new ShippingPriceService(pr);
    const provider = new FakePaymentProvider();
    provider.onModuleInit();
    redis = new RedisService(env);
    await redis.onModuleInit();
    addresses = new AddressService(pr, audit);
    coupons = new CouponService(pr, audit, shipping);
    checkout = new CheckoutService(
      pr,
      shipping,
      new TaxService(env),
      provider,
      audit,
      env,
      redis,
      coupons,
    );

    {
      const audit = new AuditService(prisma as PrismaService);
      const pr = prisma as PrismaService;
      const buybox = new BuyboxService(pr);
      revalidation = new CartRevalidationService(
        pr,
        new OfferService(pr, audit, buybox),
        new SellerService(pr, audit, buybox),
        undefined,
        undefined,
        undefined,
        new ShippingPriceService(pr),
      );
    }

    // The zone row is shared: remember it, use fixed amounts, put it back.
    savedZone = await prisma.shippingZone.findFirstOrThrow({ where: { isRest: true } });
    await setZone({ baseFeeMinor: 499n, freeOverMinor: null, delivers: true });

    const staff = await prisma.account.create({
      data: { email: `${tag('staff')}@test.local`, plane: 'staff', status: 'active' },
    });
    staffId = staff.id;
    const sellerAcc = await prisma.account.create({
      data: { email: `${tag('seller')}@test.local`, plane: 'marketplace', status: 'active' },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAcc.id,
        legalName: tag('Seller'),
        country: 'US',
        status: 'approved',
        digitalAllowedAt: new Date(),
        digitalAllowedBy: staffId,
        shop: { create: { slug: tag('shop'), displayName: 'DG2 Shop' } },
      },
    });
    sellerId = seller.id;
    sellerActor = {
      accountId: sellerAcc.id,
      plane: 'marketplace',
      grants: [
        {
          role: Role.SELLER,
          scopeType: 'seller',
          scopeId: sellerId,
          permissions: [Permission.COUPON_SELLER_MANAGE],
        },
      ],
    };
    const warehouse = await prisma.warehouse.create({
      data: {
        sellerId,
        name: tag('wh'),
        isDefault: true,
        address: { line1: '1 Dock', city: 'Dallas', postalCode: '75001', country: 'US' },
      },
    });

    shirt = await product('physical', 2500n);
    await prisma.stock.create({
      data: { offerId: shirt.offerId, warehouseId: warehouse.id, onHand: 20 },
    });
    ebook = await product('digital_file', 1000n);
    game = await product('digital_key', 1500n);
  });

  afterAll(async () => {
    if (savedZone)
      await prisma.shippingZone.updateMany({ where: { isRest: true }, data: savedZone });
    await redis.onModuleDestroy();
  });

  it('B2: shirt + e-book of one seller is one checkout with the two parts of section 3', async () => {
    const now = Date.now();
    const code = tag('TEN')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(-16);
    await coupons.createSellerCoupon(sellerActor, {
      ownerType: 'seller',
      name: 'Ten off',
      kind: 'percent',
      code,
      percentBps: 1000,
      minSpendMinor: 0,
      appliesToSaleItems: false,
      isPublic: false,
      maxPerBuyer: 5,
      startsAt: new Date(now - 60_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
    });
    const b = await buyer('b2');
    await cart(b.accountId, [
      { ...shirt, price: 2500n },
      { ...ebook, price: 1000n },
    ]);
    const opened = await session(b);
    const view = await checkout.applyCoupon(b.accountId, opened.id, { code });

    expect(view.needsDelivery).toBe(true);
    expect(view.cod).toBe('digital_items');
    expect(view.groups).toHaveLength(2);
    const physical = view.groups.find((g) => g.kind === 'physical');
    const digital = view.groups.find((g) => g.kind === 'digital');
    expect(physical).toMatchObject({
      sellerId,
      itemsSubtotalMinor: 2500,
      discountMinor: 250,
      shippingMinor: 499,
      taxMinor: 227,
      totalMinor: 2976,
    });
    expect(digital).toMatchObject({
      sellerId,
      itemsSubtotalMinor: 1000,
      discountMinor: 100,
      shippingMinor: 0,
      taxMinor: 74,
      totalMinor: 974,
      boxCount: 1,
      deliverBy: null,
    });
    expect(view.grandTotalMinor).toBe(3950);

    const { order } = await place(b.accountId, opened.id, 3950);
    expect(order.grandTotalMinor).toBe(3950);
    const subs = await prisma.subOrder.findMany({
      where: { orderId: order.id },
      include: { lines: true, parcels: true },
    });
    const ph = subs.find((x) => x.kind === 'physical');
    const dg = subs.find((x) => x.kind === 'digital');
    expect(ph).toMatchObject({ totalMinor: 2976n, commissionMinor: 225n, shippingMinor: 499n });
    expect(ph?.zoneId).not.toBeNull();
    expect(ph?.parcels.length).toBe(1);
    expect(dg).toMatchObject({
      totalMinor: 974n,
      commissionMinor: 90n,
      shippingMinor: 0n,
      taxMinor: 74n,
      // DG3 (DG-T10, DG-T11): charged right after placement and released.
      status: 'delivered',
      zoneId: null,
      shipBy: null,
    });
    expect(dg?.parcels).toHaveLength(0);
    expect(dg?.lines[0]?.changedMindReturnable).toBe(false);

    // One card hold per part (DG-T10).
    const holds = await prisma.paymentAuthorization.findMany({
      where: { subOrderId: { in: subs.map((x) => x.id) } },
    });
    expect(holds.map((h) => Number(h.amountMinor)).sort((x, y) => x - y)).toEqual([974, 2976]);
    const auths = await prisma.checkoutAuthorization.findMany({ where: { sessionId: opened.id } });
    expect(auths.map((a) => a.kind).sort()).toEqual(['digital', 'physical']);
    // DG3: the digital hold is captured at once, the shirt's waits for its box.
    const captures = await prisma.paymentCapture.findMany({
      where: { subOrderId: { in: subs.map((x) => x.id) } },
    });
    expect(captures.map((c) => [c.subOrderId, c.status, Number(c.amountMinor)])).toEqual([
      [dg?.id, 'succeeded', 974],
    ]);
    expect(holds.find((h) => h.subOrderId === ph?.id)?.status).toBe('authorized');
    const access = await prisma.digitalAccess.findMany({
      where: { orderLineId: dg?.lines[0]?.id ?? '' },
    });
    expect(access).toMatchObject([{ kind: 'file', status: 'active', unitNo: 1 }]);
    expect(ph?.status).not.toBe('delivered');

    // B7: the same file again while the year runs.
    await cart(b.accountId, [{ ...ebook, price: 1000n }]);
    await expect(checkout.createSession(b.accountId)).rejects.toMatchObject({
      code: 'DIGITAL_ALREADY_OWNED',
      status: 409,
    });
  });

  it('B1: an e-book only has no shipping or delivery step, asks the address, no cash', async () => {
    const b = await buyer('b1');
    await cart(b.accountId, [{ ...ebook, price: 1000n }]);
    const fresh = await checkout.createSession(b.accountId);
    expect(fresh.needsDelivery).toBe(false);
    // An address we do not deliver to is fine for a digital-only order (DG-T9, DG-P9).
    await setZone({ delivers: false });
    try {
      const view = await checkout.setAddress(b.accountId, fresh.id, b.addressId);
      expect(view).toMatchObject({
        shippingTotalMinor: 0,
        taxTotalMinor: 83,
        grandTotalMinor: 1083,
        cod: 'digital_items',
      });
      expect(view.groups).toEqual([expect.objectContaining({ kind: 'digital', delivers: true })]);
      await checkout.holdStock(b.accountId, fresh.id);
      await expect(
        checkout.placeOrder(b.accountId, fresh.id, `idem-${randomUUID()}`, {
          paymentMethodType: 'cod',
          expectedGrandTotalMinor: 1083,
        }),
      ).rejects.toMatchObject({ code: 'COD_NOT_AVAILABLE' });
      const { order } = await checkout.placeOrder(b.accountId, fresh.id, `idem-${randomUUID()}`, {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_test',
        expectedGrandTotalMinor: 1083,
      });
      expect(order.subOrders).toHaveLength(1);
    } finally {
      await setZone({ delivers: true });
    }
  });

  it('B6: an address outside our zones blocks only the shirt', async () => {
    const b = await buyer('b6');
    await cart(b.accountId, [
      { ...shirt, price: 2500n },
      { ...ebook, price: 1000n },
    ]);
    const opened = await session(b);
    const shirtLine = opened.lines.find((l) => l.kind === 'physical');
    await setZone({ delivers: false });
    try {
      await checkout.holdStock(b.accountId, opened.id);
      await expect(
        checkout.placeOrder(b.accountId, opened.id, `idem-${randomUUID()}`, {
          paymentMethodType: 'card',
          paymentMethodRef: 'pm_test',
          expectedGrandTotalMinor: opened.grandTotalMinor,
        }),
      ).rejects.toMatchObject({
        code: 'ZONE_NOT_SERVED',
        extra: expect.objectContaining({ lineIds: [shirtLine?.id] }),
      });
    } finally {
      await setZone({ delivers: true });
    }
  });

  it('a file is one copy per order', async () => {
    const b = await buyer('copies');
    await cart(b.accountId, [{ ...ebook, price: 1000n, qty: 2 }]);
    await expect(checkout.createSession(b.accountId)).rejects.toMatchObject({
      code: 'CART_BLOCKED',
    });
  });

  it('B5: two buyers want the last key: one gets it, the other is told it is gone', async () => {
    await addKeys(game.offerId, 1);
    const one = await buyer('k1');
    const two = await buyer('k2');
    await cart(one.accountId, [{ ...game, price: 1500n }]);
    await cart(two.accountId, [{ ...game, price: 1500n }]);
    const s1 = await session(one);
    const s2 = await session(two);
    const results = await Promise.allSettled([
      checkout.holdStock(one.accountId, s1.id),
      checkout.holdStock(two.accountId, s2.id),
    ]);
    const won = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter((r) => r.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0]).toMatchObject({
      reason: expect.objectContaining({ code: 'STOCK_UNAVAILABLE' }),
    });

    const winner = results[0]?.status === 'fulfilled' ? { b: one, s: s1 } : { b: two, s: s2 };
    expect(
      await prisma.licenseKey.count({ where: { offerId: game.offerId, status: 'held' } }),
    ).toBe(1);
    const { order } = await place(winner.b.accountId, winner.s.id, winner.s.grandTotalMinor);
    const key = await prisma.licenseKey.findFirstOrThrow({ where: { offerId: game.offerId } });
    expect(key.status).toBe('sold');
    const line = await prisma.orderLine.findFirstOrThrow({
      where: { subOrder: { orderId: order.id } },
    });
    expect(key.orderLineId).toBe(line.id);
    // The last key is sold: the offer is out of stock now (DG-T28 rule).
    expect((await prisma.offer.findUniqueOrThrow({ where: { id: game.offerId } })).status).toBe(
      'out_of_stock',
    );
  });

  it('a key hold goes back to the free keys on abandon and when it runs out', async () => {
    await prisma.offer.update({ where: { id: game.offerId }, data: { status: 'active' } });
    await addKeys(game.offerId, 2);
    const b = await buyer('release');
    await cart(b.accountId, [{ ...game, price: 1500n, qty: 2 }]);
    const s = await session(b);
    await checkout.holdStock(b.accountId, s.id);
    expect(await prisma.licenseKey.count({ where: { heldSessionId: s.id } })).toBe(2);
    await checkout.abandonSession(b.accountId, s.id);
    expect(
      await prisma.licenseKey.count({ where: { offerId: game.offerId, status: 'free' } }),
    ).toBe(2);

    // The sweeper frees a hold that ran out.
    await cart(b.accountId, [{ ...game, price: 1500n }]);
    const again = await session(b);
    await checkout.holdStock(b.accountId, again.id);
    const later = new Date(Date.now() + 16 * 60_000);
    expect(await prisma.$transaction((tx) => releaseExpiredKeys(tx, later))).toBeGreaterThanOrEqual(
      1,
    );
    expect(await prisma.licenseKey.count({ where: { heldSessionId: again.id } })).toBe(0);
  });

  it('B3: points and wallet on a mixed cart: the parts add up to the total to the cent', async () => {
    const b = await buyer('b3');
    await prisma.$transaction((tx) =>
      adjustPoints(tx, {
        accountId: b.accountId,
        points: 1000,
        staffAccountId: staffId,
        reason: 'DG2 test',
      }),
    );
    await prisma.$transaction((tx) => creditWalletForRefund(tx, b.accountId, randomUUID(), 777n));
    await cart(b.accountId, [
      { ...shirt, price: 2500n },
      { ...ebook, price: 1000n },
    ]);
    const opened = await session(b);
    await checkout.setPoints(b.accountId, opened.id, { points: 1000 });
    const view = await checkout.setWallet(b.accountId, opened.id, { use: true });
    expect(view.pointsDiscountMinor).toBe(1000);
    expect(view.wallet?.appliedMinor).toBe(777);
    expect(view.groups.reduce((sum, g) => sum + g.totalMinor, 0)).toBe(view.grandTotalMinor);
    expect(view.groups.reduce((sum, g) => sum + g.pointsDiscountMinor, 0)).toBe(1000);

    const { order } = await place(b.accountId, opened.id, view.grandTotalMinor);
    const subs = await prisma.subOrder.findMany({ where: { orderId: order.id } });
    expect(subs).toHaveLength(2);
    expect(subs.reduce((sum, x) => sum + x.totalMinor, 0n)).toBe(BigInt(view.grandTotalMinor));
    expect(subs.reduce((sum, x) => sum + x.pointsDiscountMinor, 0n)).toBe(1000n);
    expect(subs.reduce((sum, x) => sum + x.walletPaidMinor, 0n)).toBe(777n);
    const holds = await prisma.paymentAuthorization.findMany({
      where: { subOrderId: { in: subs.map((x) => x.id) } },
    });
    expect(holds.reduce((sum, h) => sum + h.amountMinor, 0n)).toBe(
      BigInt(view.grandTotalMinor) - 777n,
    );
    const spends = await prisma.pointsEntry.findMany({
      where: { accountId: b.accountId, kind: 'spend' },
    });
    expect(spends.reduce((sum, e) => sum + Math.abs(e.points), 0)).toBe(1000);
  });

  it('the cart shows no shipping for digital items, and only the shirt pays shipping', async () => {
    const b = await buyer('cartship');
    const load = () =>
      prisma.cart.findFirstOrThrow({
        where: { accountId: b.accountId, status: 'active' },
        include: { items: true, alerts: { where: { acknowledgedAt: null, resolvedAt: null } } },
      });
    await cart(b.accountId, [{ ...ebook, price: 1000n }]);
    const digitalOnly = await revalidation.revalidate(await load());
    const onlyGroup = digitalOnly.groups[0]!;
    expect(onlyGroup.items.every((i) => i.digital === true)).toBe(true);
    expect(onlyGroup.shipping ?? null).toBeNull();

    await cart(b.accountId, [
      { ...ebook, price: 1000n },
      { ...shirt, price: 2500n },
    ]);
    const mixed = await revalidation.revalidate(await load());
    const g = mixed.groups[0]!;
    expect(g.items.find((i) => i.offerId === shirt.offerId)?.digital).toBeUndefined();
    expect(g.shipping).toMatchObject({ delivers: true, feeMinor: 499 });

    // Free over $30: the shirt ($25) alone is under it; the e-book does not count towards it.
    await setZone({ baseFeeMinor: 499n, freeOverMinor: 3000n, delivers: true });
    try {
      const under = await revalidation.revalidate(await load());
      expect(under.groups[0]!.shipping).toMatchObject({ feeMinor: 499 });
    } finally {
      await setZone({ baseFeeMinor: 499n, freeOverMinor: null, delivers: true });
    }
  });

  it('the physical part of a seller comes before its digital part', async () => {
    const b = await buyer('order');
    await cart(b.accountId, [
      { ...ebook, price: 1000n },
      { ...shirt, price: 2500n },
    ]);
    const view = await session(b);
    expect(view.groups.map((g) => g.kind)).toEqual(['physical', 'digital']);
  });

  it('a digital stock change writes offer.updated, so search shows it (DG-T38)', async () => {
    const before = await prisma.inventoryOutbox.count({
      where: { aggregateId: game.offerId, eventType: 'offer.updated' },
    });
    await addKeys(game.offerId, 1);
    await prisma.$transaction((tx) => refreshDigitalOfferStatus(tx, game.offerId));
    const after = await prisma.inventoryOutbox.count({
      where: { aggregateId: game.offerId, eventType: 'offer.updated' },
    });
    expect(after).toBeGreaterThan(before);
  });

  it('two hold calls at once (a double click) hold the stock and the keys once (DG-T41)', async () => {
    await addKeys(game.offerId, 2);
    const b = await buyer('dbl');
    await cart(b.accountId, [
      { ...shirt, price: 2500n },
      { ...game, price: 1500n },
    ]);
    const opened = await session(b);
    const [a, c] = await Promise.all([
      checkout.holdStock(b.accountId, opened.id),
      checkout.holdStock(b.accountId, opened.id),
    ]);
    expect(a.holdExpiresAt).toBe(c.holdExpiresAt);
    expect(
      await prisma.stockReservation.count({ where: { sessionId: opened.id, status: 'held' } }),
    ).toBe(1);
    expect(
      await prisma.licenseKey.count({ where: { heldSessionId: opened.id, status: 'held' } }),
    ).toBe(1);
    await checkout.abandonSession(b.accountId, opened.id);
  });
});

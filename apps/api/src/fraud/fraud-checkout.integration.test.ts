import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fraudSignSchema } from '@shopnetic/contracts';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import type { Actor } from '@shopnetic/auth';
import { Permission } from '@shopnetic/auth';
import {
  chargeDigitalPart,
  clearBuyerData,
  collectCash,
  FakePaymentProvider,
  releaseDigitalPart,
  requestPickup,
} from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { loadApiEnv } from '../config/env.js';
import { CouponService } from '../coupons/coupon.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { AddressService } from '../identity/address.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';
import { StockService } from '../inventory/stock.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { DeliveryCodeService } from '../orders/delivery-code.service.js';
import { OrderHoldService } from '../orders/order-hold.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { SellerOrdersService } from '../orders/seller-orders.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { FraudService, holdDeadline } from './fraud.service.js';

const url = process.env['DATABASE_URL'] ?? '';

/** plan/55 FR0 and FR1: signs, the card try limit, and orders that wait for staff. */
describe.skipIf(!url)('Fraud checks at checkout (integration)', () => {
  let prisma: PrismaClient;
  let pr: PrismaService;
  let checkout: CheckoutService;
  let fraud: FraudService;
  let addresses: AddressService;
  let redis: RedisService;
  let holds: OrderHoldService;
  let sellerOrders: SellerOrdersService;
  let buyerOrders: OrdersService;
  let sellerActor: Actor;
  let staffId = '';
  const provider = new FakePaymentProvider();
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const s = (x: string): string => `itest-fraud-${stamp}-${x}`;
  let ipNo = 0;
  /** Another public address per test, so tests do not count each other's tries. */
  const newIp = (): string => {
    ipNo += 1;
    const n = Math.floor(Math.random() * 250) + 1;
    return `203.${n}.${Math.floor(Math.random() * 250)}.${ipNo}`;
  };
  let sellerId = '';
  let cheap = { offerId: '', variantId: '' };
  let dear = { offerId: '', variantId: '' };

  async function offer(name: string, priceMinor: bigint, warehouseId: string) {
    const category = await prisma.category.findFirstOrThrow();
    const brand = await prisma.brand.findFirstOrThrow();
    const product = await prisma.product.create({
      data: {
        titleI18n: { en: s(name) },
        slug: s(name),
        categoryId: category.id,
        brandId: brand.id,
        status: 'active',
        variants: { create: { skuCode: s(name), comboSignature: 'default', status: 'active' } },
      },
      include: { variants: true },
    });
    const variantId = product.variants[0]!.id;
    const row = await prisma.offer.create({
      data: {
        variantId,
        sellerId,
        priceMinor,
        currency: 'USD',
        status: 'active',
        handlingDays: 1,
        stocks: { create: { warehouseId, onHand: 1_000, reserved: 0 } },
      },
    });
    return { offerId: row.id, variantId };
  }

  async function buyer(line1 = `${randomUUID().slice(0, 8)} Oak St`) {
    const acc = await prisma.account.create({
      data: {
        email: s(`${randomUUID()}@test.local`),
        plane: 'marketplace',
        emailVerifiedAt: new Date(),
      },
    });
    const addr = await addresses.create(acc.id, {
      fullName: 'Test Buyer',
      line1,
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
      isDefault: true,
    });
    return { id: acc.id, addressId: addr.id };
  }
  type Buyer = Awaited<ReturnType<typeof buyer>>;

  async function session(b: Buyer, item = cheap, qty = 1): Promise<string> {
    await prisma.cart.deleteMany({ where: { accountId: b.id } });
    await prisma.cart.create({
      data: {
        accountId: b.id,
        currency: 'USD',
        status: 'active',
        items: {
          create: {
            ...item,
            sellerId,
            qty,
            addedPriceMinor: 2_000n,
            currency: 'USD',
            snapshot: { productTitle: { en: 'x' }, sellerName: 'Shop', sku: 'x' },
          },
        },
      },
    });
    const view = await checkout.createSession(b.id);
    await checkout.setAddress(b.id, view.id, b.addressId);
    await checkout.holdStock(b.id, view.id);
    return view.id;
  }

  async function place(
    b: Buyer,
    opts: { card?: string; ip?: string; item?: typeof cheap; qty?: number; cod?: boolean } = {},
  ) {
    const id = await session(b, opts.item, opts.qty);
    const view = await checkout.getSession(b.id, id);
    return checkout.placeOrder(
      b.id,
      id,
      randomUUID(),
      {
        ...(opts.cod
          ? { paymentMethodType: 'cod' as const }
          : { paymentMethodType: 'card' as const, paymentMethodRef: opts.card ?? 'pm_card_visa' }),
        expectedGrandTotalMinor: view.grandTotalMinor,
      },
      { ip: opts.ip ?? newIp() },
    );
  }

  async function checkOf(orderId: string) {
    const row = await prisma.fraudOrderCheck.findUniqueOrThrow({ where: { orderId } });
    return {
      ...row,
      codes: fraudSignSchema
        .array()
        .parse(row.signs)
        .map((x) => x.code),
    };
  }

  beforeAll(async () => {
    if (!new URL(url).pathname.includes('scratch')) throw new Error('scratch database only');
    prisma = getPrismaClient();
    pr = prisma as PrismaService;
    const env = { ...loadApiEnv({ NODE_ENV: 'test', DATABASE_URL: url }), CART_LINE_QTY_CAP: 20 };
    const audit = new AuditService(pr);
    redis = new RedisService(env);
    await redis.onModuleInit();
    addresses = new AddressService(pr, audit);
    fraud = new FraudService(pr, new SecretBoxService(env));
    checkout = new CheckoutService(
      pr,
      new ShippingPriceService(pr),
      new TaxService(env),
      provider,
      audit,
      env,
      redis,
      new CouponService(pr, audit),
      undefined,
      undefined,
      undefined,
      undefined,
      fraud,
    );
    const owner = await prisma.account.create({
      data: { email: s('seller@test.local'), plane: 'marketplace' },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: owner.id,
        legalName: s('Seller'),
        country: 'US',
        status: 'approved',
        shop: { create: { slug: s('shop'), displayName: 'Shop' } },
      },
    });
    const warehouse = await prisma.warehouse.create({
      data: {
        sellerId: seller.id,
        name: 'Main',
        isDefault: true,
        address: { line1: '1 Main', city: 'Dallas', postalCode: '75001', country: 'US' },
      },
    });
    sellerId = seller.id;
    sellerActor = {
      accountId: owner.id,
      plane: 'marketplace',
      grants: [
        {
          role: 'SELLER',
          scopeType: 'seller',
          scopeId: seller.id,
          permissions: [Permission.SELLER_ORDER_FULFIL, Permission.SELLER_SHIPMENTS_MANAGE],
        },
      ],
    };
    const staff = await prisma.account.create({
      data: { email: s('staff@test.local'), plane: 'staff' },
    });
    staffId = staff.id;
    const payments = new PaymentOperationsService(pr, provider);
    const stock = new StockService(pr, audit, new BuyboxService(pr));
    holds = new OrderHoldService(pr, payments, stock);
    sellerOrders = new SellerOrdersService(pr, payments, stock);
    buyerOrders = new OrdersService(
      pr,
      new DeliveryCodeService(pr, new SecretBoxService(env)),
      payments,
      stock,
    );
    cheap = await offer('cheap', 2_000n, warehouse.id);
    dear = await offer('dear', 60_000n, warehouse.id);
  });

  afterAll(async () => {
    await prisma.fraudSetting.deleteMany();
    await redis.onModuleDestroy();
  });

  it('a first small order is only noted, and the order goes on', async () => {
    const b = await buyer();
    const { order } = await place(b);
    const check = await checkOf(order.id);
    expect(check).toMatchObject({ state: 'noted', wouldHold: false, codes: ['first_order'] });
    expect(check.addressHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await prisma.fraudCardAttempt.findFirst({ where: { orderId: order.id } })).toMatchObject(
      {
        accountId: b.id,
        result: 'approved',
      },
    );
    // Nothing about the check reaches the buyer (FR-T15).
    expect(JSON.stringify(order)).not.toMatch(/fraud|first_order|wouldHold/i);
  });

  it('a new buyer with an expensive order would be held, by card and by cash', async () => {
    const byCard = await checkOf((await place(await buyer(), { item: dear })).order.id);
    expect(byCard.wouldHold).toBe(true);
    expect(byCard.codes).toEqual(['new_buyer_high_value', 'first_order']);
    // Watching only (FR-P7): not held, and the sub-order is open as before.
    expect(byCard.state).toBe('noted');
    const facts = { ip: newIp(), address: null, digitalTotalMinor: 0, largestQty: 1, card: null };
    const cash = await fraud.prepare({
      ...facts,
      accountId: (await buyer()).id,
      grandTotalMinor: 60_000,
    });
    expect(cash.signs.map((x) => x.code)).toContain('new_buyer_high_value');
  });

  it('a cash order gets a check and no card try', async () => {
    const b = await buyer();
    const { order } = await place(b, { cod: true });
    expect((await checkOf(order.id)).codes).toEqual(['first_order']);
    expect(await prisma.fraudCardAttempt.count({ where: { accountId: b.id } })).toBe(0);
  });

  it('keeps the provider risk and the wrong postcode', async () => {
    const risky = await place(await buyer(), { card: 'pm_card_riskLevelElevated' });
    expect((await checkOf(risky.order.id)).codes).toContain('provider_risk');
    const zip = await checkOf(
      (await place(await buyer(), { card: 'pm_card_avsZipFail' })).order.id,
    );
    expect(zip.codes).toContain('postcode_mismatch');
    expect(zip.wouldHold).toBe(false);
  });

  it('counts accounts on one address and one network, written in different ways', async () => {
    const ip = newIp();
    const street = `${randomUUID().slice(0, 8)} Elm Street`;
    for (const line of [street, street.toUpperCase(), `${street}.`]) {
      const c = await checkOf((await place(await buyer(line), { ip, cod: true })).order.id);
      expect(c.codes).toEqual(['first_order']);
    }
    const fourth = await checkOf((await place(await buyer(street), { ip, cod: true })).order.id);
    expect(fourth.codes).toEqual(['first_order', 'shared_address']);
    const fifth = await checkOf((await place(await buyer(), { ip, cod: true })).order.id);
    expect(fifth.codes).toEqual(['first_order', 'shared_network']);
  });

  it('fraud chargebacks count for the account and for the card, won ones do not', async () => {
    const b = await buyer();
    const { order } = await place(b);
    const sub = await prisma.subOrder.findFirstOrThrow({ where: { orderId: order.id } });
    const fingerprint = s('card');
    await prisma.fraudCardAttempt.updateMany({
      where: { orderId: order.id },
      data: { fingerprint },
    });
    const cb = await prisma.chargeback.create({
      data: {
        disputeRef: s('dp'),
        subOrderId: sub.id,
        captureId: randomUUID(),
        amountMinor: 2_000n,
        reason: 'fraudulent',
        status: 'lost',
        outcome: 'lost',
        openedAt: new Date(),
      },
    });
    const ask = async (accountId: string, fp: string | null): Promise<string[]> =>
      (
        await fraud.prepare({
          accountId,
          ip: undefined,
          address: null,
          grandTotalMinor: 100,
          digitalTotalMinor: 0,
          largestQty: 1,
          card: { level: 'normal', postcodeFailed: false, fingerprint: fp },
        })
      ).signs.map((x) => x.code);
    expect(await ask(b.id, null)).toContain('past_fraud');
    const other = await buyer();
    expect(await ask(other.id, fingerprint)).toContain('past_fraud');
    expect(await ask(other.id, s('another-card'))).not.toContain('past_fraud');
    await prisma.chargeback.update({ where: { id: cb.id }, data: { outcome: 'won' } });
    expect(await ask(b.id, null)).not.toContain('past_fraud');
  });

  it('a cheap fresh download does not make a buyer known', async () => {
    const b = await buyer();
    const { order } = await place(b, { cod: true });
    const ask = async (): Promise<string[]> =>
      (
        await fraud.prepare({
          accountId: b.id,
          ip: undefined,
          address: null,
          grandTotalMinor: 60_000,
          digitalTotalMinor: 0,
          largestQty: 1,
          card: null,
        })
      ).signs.map((x) => x.code);
    const set = (kind: 'physical' | 'digital', daysAgo: number) =>
      prisma.subOrder.updateMany({
        where: { orderId: order.id },
        data: {
          kind,
          status: 'delivered',
          deliveredAt: new Date(Date.now() - daysAgo * 86_400_000),
        },
      });
    await set('digital', 0);
    expect(await ask()).toContain('new_buyer_high_value');
    await set('digital', 15);
    expect(await ask()).not.toContain('new_buyer_high_value');
    await set('physical', 0);
    expect(await ask()).not.toContain('new_buyer_high_value');
  });

  it('two orders at the same moment see each other', async () => {
    await prisma.fraudSetting.create({ data: { key: 'many_orders', enabled: true, value: 2 } });
    const b = await buyer();
    // One checkout per account at a time, so the race is made on the record step itself.
    const prepared = await fraud.prepare({
      accountId: b.id,
      ip: undefined,
      address: null,
      grandTotalMinor: 100,
      digitalTotalMinor: 0,
      largestQty: 1,
      card: null,
    });
    const make = async (): Promise<string> =>
      prisma.$transaction(async (tx) => {
        await fraud.lockAccount(tx, b.id);
        const o = await tx.order.create({
          data: {
            orderNumber: `T-${randomUUID().slice(0, 20)}`,
            accountId: b.id,
            checkoutSessionId: randomUUID(),
            idempotencyKey: randomUUID(),
            itemsSubtotalMinor: 100n,
            shippingTotalMinor: 0n,
            taxTotalMinor: 0n,
            grandTotalMinor: 100n,
            shippingAddress: {},
          },
        });
        await new Promise((r) => setTimeout(r, 100));
        await fraud.record(tx, o.id, prepared, {
          tryId: null,
          fingerprint: null,
          holdEndsAt: null,
        });
        return o.id;
      });
    const ids = await Promise.all([make(), make()]);
    const checks = await Promise.all(ids.map(checkOf));
    expect(checks.filter((c) => c.codes.includes('many_orders'))).toHaveLength(1);
    await prisma.fraudSetting.deleteMany();
  });

  it('five declined cards close card payment; cash still works; it opens after an hour', async () => {
    const b = await buyer();
    for (let i = 0; i < 5; i++) {
      await expect(place(b, { card: 'pm_card_chargeDeclined' })).rejects.toMatchObject({
        code: 'PAYMENT_DECLINED',
      });
    }
    const err = await place(b).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'CARD_TRIES_LIMIT', status: 429 });
    const { order } = await place(b, { cod: true });
    expect(order.id).toBeTruthy();
    await prisma.fraudCardAttempt.updateMany({
      where: { accountId: b.id },
      data: { createdAt: new Date(Date.now() - 61 * 60_000) },
    });
    expect((await place(b)).order.id).toBeTruthy();
  });

  it('the refused try keeps the stock hold, so another way to pay goes straight on', async () => {
    const b = await buyer();
    await prisma.fraudCardAttempt.createMany({
      data: Array.from({ length: 5 }, () => ({
        accountId: b.id,
        sessionId: randomUUID(),
        result: 'declined' as const,
      })),
    });
    const id = await session(b);
    const total = (await checkout.getSession(b.id, id)).grandTotalMinor;
    await expect(
      checkout.placeOrder(b.id, id, randomUUID(), {
        paymentMethodType: 'card',
        paymentMethodRef: 'pm_card_visa',
        expectedGrandTotalMinor: total,
      }),
    ).rejects.toMatchObject({ code: 'CARD_TRIES_LIMIT' });
    const { order } = await checkout.placeOrder(b.id, id, randomUUID(), {
      paymentMethodType: 'cod',
      expectedGrandTotalMinor: total,
    });
    expect(order.id).toBeTruthy();
  });

  it('twenty tries at once cannot slip under the limit', async () => {
    const b = await buyer();
    const tries = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        fraud.beginCardTry({
          accountId: b.id,
          sessionId: randomUUID(),
          ip: undefined,
          fingerprint: null,
        }),
      ),
    );
    expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(5);
  });

  it('closes a network after 20 declines from many accounts, and only that one', async () => {
    const ip = newIp();
    for (let i = 0; i < 20; i++) {
      const id = await fraud.beginCardTry({
        accountId: randomUUID(),
        sessionId: randomUUID(),
        ip,
        fingerprint: null,
      });
      await fraud.endCardTry(id, { result: 'declined', declineCode: 'card_declined' }, null);
    }
    const next = (at: string | undefined) =>
      fraud.beginCardTry({
        accountId: randomUUID(),
        sessionId: randomUUID(),
        ip: at,
        fingerprint: null,
      });
    await expect(next(ip)).rejects.toMatchObject({ code: 'CARD_TRIES_LIMIT' });
    await expect(next(newIp())).resolves.toBeTruthy();
    await expect(next('127.0.0.1')).resolves.toBeTruthy();
  });

  it('a broken check never stops checkout: the order is placed and would be held', async () => {
    const spy = vi.spyOn(SecretBoxService.prototype, 'keyedHash').mockImplementation(() => {
      throw new Error('down');
    });
    const { order } = await place(await buyer());
    spy.mockRestore();
    expect(await checkOf(order.id)).toMatchObject({ codes: ['check_failed'], wouldHold: true });
  });

  it('anonymizing a buyer clears the tries and the hashes, not the signs', async () => {
    const b = await buyer();
    const { order } = await place(b);
    await prisma.$transaction((tx) => clearBuyerData(tx, b.id));
    expect(await prisma.fraudCardAttempt.count({ where: { accountId: b.id } })).toBe(0);
    expect(await checkOf(order.id)).toMatchObject({
      addressHash: null,
      networkHash: null,
      codes: ['first_order'],
    });
  });

  describe('the hold (FR1)', () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const refused = { code: 'ORDER_ON_HOLD' };

    beforeAll(async () => {
      await prisma.fraudSetting.deleteMany();
      await prisma.fraudSetting.create({ data: { key: 'holds', enabled: true } });
      await prisma.shop.update({ where: { sellerId }, data: { autoAcceptOrders: true } });
    });
    afterAll(async () => {
      await prisma.fraudSetting.deleteMany();
      await prisma.shop.update({ where: { sellerId }, data: { autoAcceptOrders: false } });
    });

    async function held(opts: { cod?: boolean } = {}) {
      const b = await buyer();
      const { order } = await place(b, { item: dear, ...opts });
      const part = await prisma.subOrder.findFirstOrThrow({ where: { orderId: order.id } });
      return { b, order, partId: part.id };
    }
    const part = (id: string) =>
      prisma.subOrder.findUniqueOrThrow({
        where: { id },
        include: { parcels: { orderBy: { boxNo: 'asc' } }, order: true },
      });
    const events = async (aggregateId: string, eventType: string) =>
      prisma.orderOutbox.findMany({ where: { aggregateId, eventType } });
    const onHand = async () =>
      (await prisma.stock.findFirstOrThrow({ where: { offerId: dear.offerId } })).onHand;
    const decide = (orderId: string) => ({ orderId, accountId: staffId, note: 'called the buyer' });

    it('waits: not accepted, sellers not told, and nobody outside learns why', async () => {
      const { b, order, partId } = await held();
      const check = await checkOf(order.id);
      expect(check.state).toBe('held');
      const hours = (check.deadlineAt!.getTime() - Date.now()) / 3_600_000;
      expect(hours).toBeGreaterThan(47.9);
      expect(hours).toBeLessThanOrEqual(48);
      const row = await part(partId);
      expect(row).toMatchObject({ status: 'pending', confirmedAt: null });
      expect(row.order.heldAt).not.toBeNull();
      const [placed] = await events(order.id, 'order.placed');
      expect(placed?.payload).toMatchObject({ onHold: true });
      expect(await events(order.id, 'order.held')).toHaveLength(1);

      expect(order.isBeingChecked).toBe(true);
      expect(order.subOrders[0]).toMatchObject({ canCancel: true, late: false, deliverBy: null });
      const seen = await sellerOrders.get(sellerActor, partId);
      expect(seen).toMatchObject({ paymentCheck: true, shipBy: null, late: false });
      const mine = await buyerOrders.getMyOrderByNumber(b.id, order.orderNumber);
      for (const answer of [order, mine, seen]) {
        expect(JSON.stringify(answer)).not.toMatch(/fraud|first_order|high_value|payment_check/i);
      }
      expect((await buyerOrders.listMyOrders(b.id)).data[0]?.isBeingChecked).toBe(true);
    });

    it('a weak sign or switched-off holds let the order go on', async () => {
      const weak = await place(await buyer());
      expect((await checkOf(weak.order.id)).state).toBe('noted');
      expect(weak.order.subOrders[0]?.status).toBe('confirmed');
      await prisma.fraudSetting.update({ where: { key: 'holds' }, data: { enabled: false } });
      const strong = await place(await buyer(), { item: dear });
      await prisma.fraudSetting.update({ where: { key: 'holds' }, data: { enabled: true } });
      expect(await checkOf(strong.order.id)).toMatchObject({ state: 'noted', wouldHold: true });
      expect(strong.order.isBeingChecked).toBe(false);
    });

    it('a check that failed waits too (FR-T6)', async () => {
      const spy = vi.spyOn(SecretBoxService.prototype, 'keyedHash').mockImplementation(() => {
        throw new Error('down');
      });
      const { order } = await place(await buyer());
      spy.mockRestore();
      expect((await checkOf(order.id)).state).toBe('held');
    });

    it('ends 12 hours before the card hold when that is sooner', async () => {
      const now = new Date('2026-12-28T00:00:00Z');
      const at = (h: number) => new Date(now.getTime() + h * 3_600_000);
      expect(holdDeadline(now, null)).toEqual(at(48));
      expect(holdDeadline(now, at(60))).toEqual(at(48));
      expect(holdDeadline(now, at(59))).toEqual(at(47));
    });

    it('no route charges, ships or releases it (FR-T7)', async () => {
      const { partId } = await held();
      const ctx = { prisma, provider, logger };
      const staff = { type: 'staff', accountId: staffId } as const;
      const version = async () => (await part(partId)).updatedAt.toISOString();
      const boxId = (await part(partId)).parcels[0]!.id;

      await expect(
        sellerOrders.confirm(sellerActor, partId, await version(), {}),
      ).rejects.toMatchObject(refused);
      // Even when a part got further by some other way.
      await prisma.subOrder.update({ where: { id: partId }, data: { status: 'confirmed' } });
      await expect(
        sellerOrders.pack(sellerActor, partId, await version(), {}),
      ).rejects.toMatchObject(refused);
      await expect(
        sellerOrders.split(
          sellerActor,
          partId,
          { expectedUpdatedAt: await version(), boxId, items: [] },
          {},
        ),
      ).rejects.toMatchObject(refused);
      await prisma.parcel.update({
        where: { id: boxId },
        data: { status: 'packed', assignedTo: staffId, parcelCode: s('code').slice(-12) },
      });
      const parcelCode = s('code').slice(-12);
      await expect(
        requestPickup(ctx, boxId, { staffAccountId: staffId, parcelCode }),
      ).rejects.toMatchObject(refused);
      await prisma.subOrder.update({ where: { id: partId }, data: { kind: 'digital' } });
      await expect(
        prisma.$transaction((tx) => releaseDigitalPart(tx, partId)),
      ).rejects.toMatchObject(refused);
      expect(await chargeDigitalPart(ctx, partId, staff)).toEqual({ status: 'skipped' });
      expect(await prisma.paymentCapture.count({ where: { subOrderId: partId } })).toBe(0);
      expect(await prisma.digitalAccess.count({ where: { buyerAccountId: staffId } })).toBe(0);
    });

    it('cash: neither the pickup nor the money at the door', async () => {
      const { partId } = await held({ cod: true });
      const box = (await part(partId)).parcels[0]!;
      const parcelCode = s('cash').slice(-12);
      await prisma.parcel.update({
        where: { id: box.id },
        data: { status: 'packed', assignedTo: staffId, parcelCode },
      });
      await expect(
        requestPickup({ prisma, provider, logger }, box.id, {
          staffAccountId: staffId,
          parcelCode,
        }),
      ).rejects.toMatchObject(refused);
      await prisma.subOrder.update({ where: { id: partId }, data: { status: 'picked_up' } });
      await expect(
        prisma.$transaction((tx) => collectCash(tx, partId, staffId)),
      ).rejects.toMatchObject(refused);
    });

    it('approve: accepted, the days count from now, the seller can pack', async () => {
      const { b, order, partId } = await held();
      // Two days later: the old dates are gone.
      const old = new Date(Date.now() - 2 * 86_400_000);
      await prisma.subOrder.update({ where: { id: partId }, data: { shipBy: old } });
      await prisma.parcel.updateMany({ where: { subOrderId: partId }, data: { packBy: old } });
      const mine = await buyerOrders.getMyOrderByNumber(b.id, order.orderNumber);
      expect(mine.subOrders[0]?.late).toBe(false);

      await holds.approve(decide(order.id), {});
      const row = await part(partId);
      expect(row.status).toBe('confirmed');
      expect(row.confirmedAt).toEqual(row.order.holdReleasedAt);
      expect(row.shipBy!.getTime() - row.order.holdReleasedAt!.getTime()).toBe(86_400_000);
      expect(row.parcels[0]?.packBy).toEqual(row.shipBy);
      expect(await checkOf(order.id)).toMatchObject({
        state: 'approved',
        decidedBy: staffId,
        note: 'called the buyer',
      });
      expect(await events(order.id, 'order.hold_released')).toHaveLength(1);
      expect(
        await prisma.auditEvent.count({
          where: { targetId: order.id, action: 'fraud.order_approved', actorAccountId: staffId },
        }),
      ).toBe(1);
      const seen = await sellerOrders.pack(sellerActor, partId, row.updatedAt.toISOString(), {});
      expect(seen).toMatchObject({ status: 'packed', paymentCheck: false });

      await expect(holds.approve(decide(order.id), {})).rejects.toMatchObject({
        code: 'ORDER_CHECK_DECIDED',
        extra: { state: 'approved', decidedBy: s('staff@test.local') },
      });
    });

    it('approve charges a digital part', async () => {
      const { order, partId } = await held();
      await prisma.subOrder.update({ where: { id: partId }, data: { kind: 'digital' } });
      await holds.approve(decide(order.id), {});
      expect((await part(partId)).status).toBe('delivered');
      const capture = await prisma.paymentCapture.findUniqueOrThrow({
        where: { subOrderId: partId },
      });
      expect(capture.status).toBe('succeeded');
    });

    it('cancel gives everything back and blames nobody', async () => {
      const before = await onHand();
      const { b, order, partId } = await held();
      expect(await onHand()).toBe(before - 1);
      await holds.cancel(decide(order.id), {});
      expect(await part(partId)).toMatchObject({
        status: 'cancelled',
        cancelledBy: 'staff',
        cancelReason: 'fraud_check',
        cancelNote: null,
      });
      expect(await onHand()).toBe(before);
      await vi.waitFor(async () => {
        const auth = await prisma.paymentAuthorization.findUniqueOrThrow({
          where: { subOrderId: partId },
        });
        expect(auth.status).toBe('voided');
      });
      expect((await checkOf(order.id)).state).toBe('cancelled');
      const mine = await buyerOrders.getMyOrderByNumber(b.id, order.orderNumber);
      expect(mine).toMatchObject({ status: 'cancelled', isBeingChecked: false });
      expect(JSON.stringify(mine)).not.toContain('called the buyer');
    });

    it('two staff at once: one decision', async () => {
      const { order, partId } = await held();
      const results = await Promise.allSettled([
        holds.approve(decide(order.id), {}),
        holds.cancel(decide(order.id), {}),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.find((r) => r.status === 'rejected')).toMatchObject({
        reason: { code: 'ORDER_CHECK_DECIDED' },
      });
      const { state } = await checkOf(order.id);
      expect((await part(partId)).status).toBe(state === 'approved' ? 'confirmed' : 'cancelled');
    });

    it('the buyer cancels: nothing is left to decide (FR-P6)', async () => {
      const { b, order, partId } = await held();
      const actor: Actor = { accountId: b.id, plane: 'marketplace', grants: [] };
      const view = await buyerOrders.cancelMySubOrder(
        actor,
        order.orderNumber,
        partId,
        {
          expectedUpdatedAt: (await part(partId)).updatedAt.toISOString(),
          reason: 'changed_mind',
        },
        {},
      );
      expect(view).toMatchObject({ status: 'cancelled', isBeingChecked: false });
      expect(await checkOf(order.id)).toMatchObject({ state: 'cancelled', decidedBy: b.id });
      // The buyer's address is not shown to staff as the one who decided.
      await expect(holds.approve(decide(order.id), {})).rejects.toMatchObject({
        code: 'ORDER_CHECK_DECIDED',
        extra: { state: 'cancelled', decidedBy: null },
      });
    });
  });
});

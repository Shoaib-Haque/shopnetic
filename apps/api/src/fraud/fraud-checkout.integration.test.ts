import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fraudSignSchema } from '@shopnetic/contracts';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { clearBuyerData, FakePaymentProvider } from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { loadApiEnv } from '../config/env.js';
import { CouponService } from '../coupons/coupon.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { AddressService } from '../identity/address.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { TaxService } from '../tax/tax.service.js';
import { FraudService } from './fraud.service.js';

const url = process.env['DATABASE_URL'] ?? '';

/** plan/55 FR0: signs are written with the order, nothing is held, too many declined cards stop. */
describe.skipIf(!url)('Fraud checks at checkout (integration)', () => {
  let prisma: PrismaClient;
  let pr: PrismaService;
  let checkout: CheckoutService;
  let fraud: FraudService;
  let addresses: AddressService;
  let redis: RedisService;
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
      new FakePaymentProvider(),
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
        await fraud.record(tx, o.id, prepared, { tryId: null, fingerprint: null });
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
});

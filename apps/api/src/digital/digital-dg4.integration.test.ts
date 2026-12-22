import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import {
  FakePaymentProvider,
  accountBalance,
  chargeDigitalPart,
  formatUtcDay,
  rollupDay,
  syncDigitalAccessForChargeback,
  type PaymentContext,
} from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { loadApiEnv } from '../config/env.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { StorageService } from '../storage/storage.service.js';
import { BuyerDigitalService } from './buyer-digital.service.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

/** plan/51 DG4: refunds of digital parts, and that every refund path balances in the ledger. */
describe.skipIf(!runDb)('Digital refunds DG4 (integration)', () => {
  let prisma: PrismaClient;
  let service: BuyerDigitalService;
  let payments: PaymentOperationsService;
  let ctx: PaymentContext;
  let sellerId = '';
  let item = { productId: '', variantId: '', offerId: '' };
  const provider = new FakePaymentProvider();
  const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const system = { type: 'system' as const, accountId: null };

  beforeAll(async () => {
    prisma = getPrismaClient();
    const env = loadApiEnv({ NODE_ENV: 'test', DATABASE_URL: process.env['DATABASE_URL'] });
    const svcPrisma = prisma as PrismaService;
    payments = new PaymentOperationsService(svcPrisma, provider);
    service = new BuyerDigitalService(
      svcPrisma,
      new StorageService(env),
      new SecretBoxService(env),
      payments,
    );
    ctx = { prisma, provider, logger: quiet };
    const stamp = randomUUID().slice(0, 8);
    const cat = await prisma.category.create({
      data: { slug: `dg4-${stamp}`, nameI18n: { en: `DG4 ${stamp}` } },
    });
    const staff = await prisma.account.create({
      data: { email: `dg4-staff-${stamp}@test.local`, plane: 'staff', status: 'active' },
    });
    const sellerAcc = await prisma.account.create({
      data: { email: `dg4-seller-${stamp}@test.local`, plane: 'marketplace', status: 'active' },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAcc.id,
        legalName: 'DG4 LLC',
        country: 'US',
        status: 'approved',
        shop: { create: { displayName: 'DG4 Shop', slug: `dg4-shop-${stamp}` } },
      },
    });
    sellerId = seller.id;
    const p = await prisma.product.create({
      data: {
        titleI18n: { en: 'DG4 Game' },
        slug: `dg4-key-${stamp}`,
        currency: 'USD',
        status: 'active',
        categoryId: cat.id,
        kind: 'digital_key',
      },
    });
    const v = await prisma.variant.create({
      data: {
        productId: p.id,
        skuCode: `DG4-${stamp}`,
        comboSignature: `DG4-${stamp}`,
        status: 'active',
      },
    });
    const o = await prisma.offer.create({
      data: {
        sellerId,
        variantId: v.id,
        priceMinor: 1000n,
        currency: 'USD',
        status: 'active',
        digitalApprovedAt: new Date(),
        digitalApprovedBy: staff.id,
      },
    });
    item = { productId: p.id, variantId: v.id, offerId: o.id };
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  /** A placed card order of two keys, charged and released: two unused accesses. */
  async function released() {
    const buyer = await prisma.account.create({
      data: {
        email: `dg4-buyer-${randomUUID()}@test.local`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-DG4-${randomUUID().slice(0, 8).toUpperCase()}`,
        accountId: buyer.id,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: 'card',
        placedAt: new Date(),
        itemsSubtotalMinor: 2000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 2000n,
        shippingAddress: {
          fullName: 'Buyer',
          line1: '1 Main St',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
        subOrders: {
          create: {
            sellerId,
            sellerNameSnapshot: 'DG4 Shop',
            status: 'pending',
            kind: 'digital',
            itemsSubtotalMinor: 2000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 2000n,
            commissionBps: 1000,
            commissionMinor: 200n,
            lines: {
              create: {
                ...item,
                titleSnapshot: { en: 'DG4 Game' },
                qty: 2,
                unitPriceMinor: 1000n,
                lineTotalMinor: 2000n,
                taxMinor: 0n,
                changedMindReturnable: false,
              },
            },
          },
        },
      },
      include: { subOrders: { include: { lines: true } } },
    });
    const sub = order.subOrders[0];
    const line = sub?.lines[0];
    if (!sub || !line) throw new Error('fixture');
    for (let i = 0; i < 2; i++) {
      await prisma.licenseKey.create({
        data: {
          offerId: item.offerId,
          valueEncrypted: 'test-cipher',
          valueHash: randomUUID(),
          last4: 'ABCD',
          status: 'sold',
          orderLineId: line.id,
          soldAt: new Date(),
        },
      });
    }
    await prisma.paymentAuthorization.create({
      data: {
        subOrderId: sub.id,
        provider: 'fake',
        providerRef: `fake_auth_${randomUUID()}`,
        amountMinor: 2000n,
        status: 'authorized',
        authExpiresAt: new Date(Date.now() + 6 * 86_400_000),
      },
    });
    const outcome = await chargeDigitalPart(ctx, sub.id, system);
    expect(outcome.status).toBe('succeeded');
    const access = await prisma.digitalAccess.findMany({
      where: { orderLineId: line.id },
      orderBy: { unitNo: 'asc' },
    });
    expect(access).toHaveLength(2);
    return { buyerId: buyer.id, subId: sub.id, access };
  }

  const escrow = async (): Promise<bigint> => {
    const b = await accountBalance(prisma, `escrow:${sellerId}`);
    return b.creditMinor - b.debitMinor;
  };
  const unbalanced = async (): Promise<number> => {
    const rows = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM (
        SELECT "journal_id" FROM "ledger"."entry" GROUP BY "journal_id"
        HAVING sum("debit_minor") <> sum("credit_minor")
      ) x`;
    return Number(rows[0]?.n);
  };
  const refusal = async (run: () => Promise<unknown>): Promise<unknown> => {
    try {
      await run();
    } catch (err: unknown) {
      if (err instanceof AppError) return { code: err.code, ...err.extra };
      throw err;
    }
    throw new Error('expected a refusal');
  };

  it('DG-T15: refunds one unused key at once; the key goes back to stock', async () => {
    const part = await released();
    const [first, second] = part.access;
    if (!first || !second) throw new Error('fixture');
    const before = await escrow();

    const res = await service.refund(part.buyerId, [first.id]);
    expect(res.status).toBe('succeeded');
    const refund = await prisma.paymentRefund.findUniqueOrThrow({
      where: { id: res.refundId },
      include: { lines: true },
    });
    expect(refund).toMatchObject({ digital: true, reason: 'digital', amountMinor: 1000n });
    expect(refund.lines.map((l) => l.qty)).toEqual([1]);
    // The seller gives back the unit less its 10 % commission.
    expect((await escrow()) - before).toBe(-900n);

    const after = await prisma.digitalAccess.findUniqueOrThrow({ where: { id: first.id } });
    expect(after).toMatchObject({ status: 'refunded', refundId: refund.id, licenseKeyId: null });
    const key = first.licenseKeyId
      ? await prisma.licenseKey.findUniqueOrThrow({ where: { id: first.licenseKeyId } })
      : null;
    expect(key).toMatchObject({ status: 'free', orderLineId: null });
    const items = res.items.filter((i) => i.orderLineId === first.orderLineId);
    expect(items.find((i) => i.id === second.id)?.canRefund).toBe(true);
    expect(items.find((i) => i.id === first.id)?.canRefund).toBe(false);

    // The same unit again: refused, nothing new is written.
    const again = await refusal(() => service.refund(part.buyerId, [first.id]));
    expect(again).toMatchObject({ code: 'DIGITAL_REFUND_NOT_ALLOWED' });
    expect(await prisma.paymentRefund.count({ where: { subOrderId: part.subId } })).toBe(1);
    expect(await unbalanced()).toBe(0);
  });

  it('DG-T15: a shown key, another buyer, or an open case gets no refund here', async () => {
    const part = await released();
    const [first, second] = part.access;
    if (!first || !second) throw new Error('fixture');
    await prisma.digitalAccess.update({
      where: { id: first.id },
      data: { firstUsedAt: new Date() },
    });
    expect(await refusal(() => service.refund(part.buyerId, [first.id]))).toMatchObject({
      code: 'DIGITAL_REFUND_NOT_ALLOWED',
      reason: 'used',
    });
    const stranger = (await released()).buyerId;
    expect(await refusal(() => service.refund(stranger, [second.id]))).toMatchObject({
      code: 'DIGITAL_ACCESS_NOT_FOUND',
    });
    await prisma.chargeback.create({
      data: {
        disputeRef: `dp_${randomUUID()}`,
        subOrderId: part.subId,
        captureId: (
          await prisma.paymentCapture.findUniqueOrThrow({ where: { subOrderId: part.subId } })
        ).id,
        amountMinor: 2000n,
        feeMinor: 0n,
        reason: 'fraudulent',
        status: 'needs_response',
        openedAt: new Date(),
      },
    });
    expect(await refusal(() => service.refund(part.buyerId, [second.id]))).toMatchObject({
      code: 'DIGITAL_REFUND_NOT_ALLOWED',
      reason: 'case',
    });
    expect(await prisma.paymentRefund.count({ where: { subOrderId: part.subId } })).toBe(0);
  });

  it('DG-T16: a whole-part refund after a unit refund pays back only the rest', async () => {
    const part = await released();
    const [first, second] = part.access;
    if (!first || !second) throw new Error('fixture');
    const before = await escrow();
    await service.refund(part.buyerId, [first.id]);
    // The other key was shown: it stays sold, the money still goes back (a dispute won).
    await prisma.digitalAccess.update({
      where: { id: second.id },
      data: { firstUsedAt: new Date() },
    });
    const outcome = await payments.refund(part.subId, 'full', system);
    expect(outcome.status).toBe('succeeded');

    const refunds = await prisma.paymentRefund.findMany({ where: { subOrderId: part.subId } });
    expect(refunds.reduce((s, r) => s + r.amountMinor, 0n)).toBe(2000n);
    expect(refunds.every((r) => r.digital)).toBe(true);
    expect((await escrow()) - before).toBe(-1800n);
    const shown = await prisma.digitalAccess.findUniqueOrThrow({ where: { id: second.id } });
    expect(shown.status).toBe('refunded');
    const key = shown.licenseKeyId
      ? await prisma.licenseKey.findUniqueOrThrow({ where: { id: shown.licenseKeyId } })
      : null;
    expect(key?.status).toBe('sold');
    expect(await unbalanced()).toBe(0);
  });

  it('DG-T16: a whole-part refund with no unit refund before ends every access', async () => {
    const part = await released();
    const before = await escrow();
    expect((await payments.refund(part.subId, 'full', system)).status).toBe('succeeded');
    const refunds = await prisma.paymentRefund.findMany({ where: { subOrderId: part.subId } });
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ amountMinor: 2000n, digital: false });
    expect((await escrow()) - before).toBe(-1800n);
    const statuses = await prisma.digitalAccess.findMany({
      where: { id: { in: part.access.map((a) => a.id) } },
      select: { status: true },
    });
    expect(statuses.map((s) => s.status)).toEqual(['refunded', 'refunded']);
    // Both keys were unused: both are free again.
    const free = await prisma.licenseKey.count({
      where: { id: { in: part.access.flatMap((a) => a.licenseKeyId ?? []) }, status: 'free' },
    });
    expect(free).toBe(2);
    expect(await unbalanced()).toBe(0);
  });

  it('DG-T18: an open chargeback blocks the access; a won one opens it again', async () => {
    const part = await released();
    const ref = `dp_${randomUUID()}`;
    const statuses = async () =>
      (
        await prisma.digitalAccess.findMany({
          where: { id: { in: part.access.map((a) => a.id) } },
          orderBy: { unitNo: 'asc' },
        })
      ).map((a) => a.status);
    await prisma.$transaction((tx) => syncDigitalAccessForChargeback(tx, part.subId, ref, null));
    expect(await statuses()).toEqual(['blocked', 'blocked']);
    await prisma.$transaction((tx) => syncDigitalAccessForChargeback(tx, part.subId, ref, 'won'));
    expect(await statuses()).toEqual(['active', 'active']);
    await prisma.$transaction((tx) => syncDigitalAccessForChargeback(tx, part.subId, ref, null));
    await prisma.$transaction((tx) => syncDigitalAccessForChargeback(tx, part.subId, ref, 'lost'));
    expect(await statuses()).toEqual(['blocked', 'blocked']);
  });
  it('plan/51 DG5c (DG-T23): the daily report counts a digital unit refund as that unit, then the rest', async () => {
    // A seller of its own, so its daily rows hold only this part.
    const stamp = randomUUID().slice(0, 8);
    const acc = await prisma.account.create({
      data: { email: `dg5c-seller-${stamp}@test.local`, plane: 'marketplace', status: 'active' },
    });
    const own = await prisma.seller.create({
      data: {
        accountId: acc.id,
        legalName: 'DG5c LLC',
        country: 'US',
        status: 'approved',
        shop: { create: { displayName: 'DG5c Shop', slug: `dg5c-shop-${stamp}` } },
      },
    });
    const offer = await prisma.offer.findUniqueOrThrow({ where: { id: item.offerId } });
    const ownOffer = await prisma.offer.create({
      data: {
        sellerId: own.id,
        variantId: item.variantId,
        priceMinor: 1000n,
        currency: 'USD',
        status: 'active',
        digitalApprovedAt: new Date(),
        digitalApprovedBy: offer.digitalApprovedBy,
      },
    });
    const shared = { sellerId, item };
    sellerId = own.id;
    item = { ...item, offerId: ownOffer.id };
    try {
      const part = await released();
      const [first] = part.access;
      if (!first) throw new Error('fixture');
      const day = formatUtcDay(new Date());
      const rows = async () => {
        await rollupDay(prisma, day, new Date());
        const at = new Date(`${day}T00:00:00.000Z`);
        const seller = await prisma.dailySellerReport.findUniqueOrThrow({
          where: { day_sellerId_currency: { day: at, sellerId: own.id, currency: 'USD' } },
        });
        const product = await prisma.dailyProductReport.findUniqueOrThrow({
          where: {
            day_sellerId_productId_variantId_currency: {
              day: at,
              sellerId: own.id,
              productId: item.productId,
              variantId: item.variantId,
              currency: 'USD',
            },
          },
        });
        return { seller, product };
      };

      await service.refund(part.buyerId, [first.id]);
      const one = await rows();
      expect(one.seller).toMatchObject({
        units: 2,
        refundsCount: 1,
        refundsMinor: 1000n,
        refundedUnits: 1,
        refundedTaxMinor: 0n,
      });
      expect(one.product).toMatchObject({ refundedUnits: 1, refundedItemMinor: 1000n });

      // A dispute won later: only the other unit is left to pay back.
      expect((await payments.refund(part.subId, 'full', system)).status).toBe('succeeded');
      const both = await rows();
      expect(both.seller).toMatchObject({ refundsCount: 2, refundsMinor: 2000n, refundedUnits: 2 });
      expect(both.product).toMatchObject({ refundedUnits: 2, refundedItemMinor: 2000n });
    } finally {
      sellerId = shared.sellerId;
      item = shared.item;
    }
  });
});

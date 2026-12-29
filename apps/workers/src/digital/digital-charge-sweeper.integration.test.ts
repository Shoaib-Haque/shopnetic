import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { FakePaymentProvider } from '@shopnetic/payments';
import { sweepOrderHolds } from '../orders/order-hold-sweeper.js';
import { sweepDigitalCharges } from './digital-charge-sweeper.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

/** plan/51 DG-T10, DG-T12: digital parts the API left uncharged, or whose charge was declined. */
describe.skipIf(!runDb)('Digital charge sweeper (integration)', () => {
  let prisma: PrismaClient;
  let sellerId = '';
  let productId = '';
  let variantId = '';
  let offerId = '';
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const provider = new FakePaymentProvider();
  const now = new Date();

  beforeAll(async () => {
    prisma = getPrismaClient();
    const stamp = randomUUID().slice(0, 8);
    const cat = await prisma.category.create({
      data: { slug: `dg3-cat-${stamp}`, nameI18n: { en: `DG3 ${stamp}` } },
    });
    const prod = await prisma.product.create({
      data: {
        titleI18n: { en: 'DG3 Game Key' },
        slug: `dg3-key-${stamp}`,
        currency: 'USD',
        status: 'active',
        categoryId: cat.id,
        kind: 'digital_key',
      },
    });
    productId = prod.id;
    const variant = await prisma.variant.create({
      data: {
        productId,
        skuCode: `DG3-${stamp}`,
        comboSignature: `DG3-${stamp}`,
        status: 'active',
      },
    });
    variantId = variant.id;
    const acc = await prisma.account.create({
      data: { email: `dg3-seller-${stamp}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: acc.id,
        legalName: 'DG3 LLC',
        country: 'US',
        status: 'approved',
        shop: { create: { displayName: 'DG3 Shop', slug: `dg3-shop-${stamp}` } },
      },
    });
    sellerId = seller.id;
    const staff = await prisma.account.create({
      data: { email: `dg3-staff-${stamp}@shopnetic.test`, plane: 'staff', status: 'active' },
    });
    const offer = await prisma.offer.create({
      data: {
        sellerId,
        variantId,
        priceMinor: 1500n,
        currency: 'USD',
        status: 'active',
        digitalApprovedAt: new Date(),
        digitalApprovedBy: staff.id,
      },
    });
    offerId = offer.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  /** A placed card order with one digital key part, its key sold to the line, hold authorized. */
  async function seedPart(opts: { placedAt: Date; authRef: string }) {
    const buyer = await prisma.account.create({
      data: {
        email: `dg3-buyer-${randomUUID()}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-DG3-${randomUUID().slice(0, 8).toUpperCase()}`,
        accountId: buyer.id,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: 'card',
        placedAt: opts.placedAt,
        itemsSubtotalMinor: 1500n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 124n,
        grandTotalMinor: 1624n,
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
            sellerNameSnapshot: 'DG3 Shop',
            status: 'pending',
            kind: 'digital',
            itemsSubtotalMinor: 1500n,
            shippingMinor: 0n,
            taxMinor: 124n,
            totalMinor: 1624n,
            commissionBps: 1000,
            commissionMinor: 150n,
            lines: {
              create: {
                offerId,
                variantId,
                productId,
                titleSnapshot: { en: 'DG3 Game Key' },
                qty: 1,
                unitPriceMinor: 1500n,
                lineTotalMinor: 1500n,
                taxMinor: 124n,
                changedMindReturnable: false,
              },
            },
          },
        },
      },
      include: { subOrders: { include: { lines: true } } },
    });
    const sub = order.subOrders[0]!;
    const key = await prisma.licenseKey.create({
      data: {
        offerId,
        valueEncrypted: 'test-cipher',
        valueHash: randomUUID(),
        last4: 'ABCD',
        status: 'sold',
        orderLineId: sub.lines[0]!.id,
        soldAt: opts.placedAt,
      },
    });
    await prisma.paymentAuthorization.create({
      data: {
        subOrderId: sub.id,
        provider: 'fake',
        providerRef: opts.authRef,
        amountMinor: 1624n,
        status: 'authorized',
        authExpiresAt: new Date(now.getTime() + 6 * 86_400_000),
      },
    });
    return { orderId: order.id, subId: sub.id, keyId: key.id, lineId: sub.lines[0]!.id };
  }

  it('charges a part the API left, releases it, and leaves a fresh one to the API', async () => {
    const old = await seedPart({
      placedAt: new Date(now.getTime() - 5 * 60_000),
      authRef: `fake_auth_${randomUUID()}`,
    });
    const fresh = await seedPart({
      placedAt: new Date(now.getTime() - 30_000),
      authRef: `fake_auth_${randomUUID()}`,
    });
    await sweepDigitalCharges({ prisma, provider, logger, now });

    const part = await prisma.subOrder.findUniqueOrThrow({ where: { id: old.subId } });
    expect(part.status).toBe('delivered');
    expect(part.deliveredAt).not.toBeNull();
    const capture = await prisma.paymentCapture.findUniqueOrThrow({
      where: { subOrderId: old.subId },
    });
    expect(capture).toMatchObject({ status: 'succeeded', amountMinor: 1624n });
    const access = await prisma.digitalAccess.findMany({ where: { orderLineId: old.lineId } });
    expect(access).toMatchObject([{ kind: 'key', licenseKeyId: old.keyId, endsAt: null }]);
    const released = await prisma.orderOutbox.count({
      where: { aggregateId: old.subId, eventType: DomainEvent.DIGITAL_RELEASED },
    });
    expect(released).toBe(1);

    expect((await prisma.subOrder.findUniqueOrThrow({ where: { id: fresh.subId } })).status).toBe(
      'pending',
    );

    // A second run releases nothing again.
    await sweepDigitalCharges({ prisma, provider, logger, now });
    expect(await prisma.digitalAccess.count({ where: { orderLineId: old.lineId } })).toBe(1);
  });

  it('a declined charge cancels only that part and frees its key (DG-T12)', async () => {
    const declined = await seedPart({
      placedAt: new Date(now.getTime() - 5 * 60_000),
      authRef: `fake_auth_capturedeclined_${randomUUID()}`,
    });
    await sweepDigitalCharges({ prisma, provider, logger, now });

    const part = await prisma.subOrder.findUniqueOrThrow({ where: { id: declined.subId } });
    expect(part).toMatchObject({ status: 'cancelled', cancelReason: 'capture_failed' });
    expect(
      await prisma.licenseKey.findUniqueOrThrow({ where: { id: declined.keyId } }),
    ).toMatchObject({
      status: 'free',
      orderLineId: null,
    });
    expect(await prisma.digitalAccess.count({ where: { orderLineId: declined.lineId } })).toBe(0);
    const auth = await prisma.paymentAuthorization.findUniqueOrThrow({
      where: { subOrderId: declined.subId },
    });
    expect(auth.status).toBe('voided');
    const cancelled = await prisma.orderOutbox.count({
      where: { aggregateId: declined.subId, eventType: DomainEvent.SUBORDER_CANCELLED },
    });
    expect(cancelled).toBe(1);
  });

  describe('orders that wait for the payment check (plan/55)', () => {
    const minutes = (n: number) => new Date(now.getTime() - n * 60_000);
    const hours = (n: number) => new Date(now.getTime() + n * 3_600_000);

    async function held(createdAt: Date, deadlineAt: Date) {
      const p = await seedPart({ placedAt: createdAt, authRef: `fake_auth_${randomUUID()}` });
      const order = await prisma.order.update({
        where: { id: p.orderId },
        data: { heldAt: createdAt },
      });
      await prisma.fraudOrderCheck.create({
        data: {
          orderId: p.orderId,
          accountId: order.accountId,
          state: 'held',
          wouldHold: true,
          createdAt,
          deadlineAt,
        },
      });
      return p;
    }
    const partOf = (id: string) => prisma.subOrder.findUniqueOrThrow({ where: { id } });
    const checkOf = (orderId: string) =>
      prisma.fraudOrderCheck.findUniqueOrThrow({ where: { orderId } });

    it('are not charged; after the approval the job finishes the charge', async () => {
      const p = await held(minutes(30), hours(47));
      await sweepDigitalCharges({ prisma, provider, logger, now });
      expect((await partOf(p.subId)).status).toBe('pending');
      expect(await prisma.paymentCapture.count({ where: { subOrderId: p.subId } })).toBe(0);

      const release = (at: Date) =>
        prisma.order.update({ where: { id: p.orderId }, data: { holdReleasedAt: at } });
      await release(minutes(1));
      await sweepDigitalCharges({ prisma, provider, logger, now });
      // The API is still at it.
      expect((await partOf(p.subId)).status).toBe('pending');
      await release(minutes(3));
      await sweepDigitalCharges({ prisma, provider, logger, now });
      expect((await partOf(p.subId)).status).toBe('delivered');
    });

    it('staff are reminded once after a day', async () => {
      const young = await held(hours(-23), hours(25));
      const old = await held(hours(-25), hours(23));
      await sweepOrderHolds({ prisma, provider, logger, now });
      await sweepOrderHolds({ prisma, provider, logger, now });
      const reminders = (id: string) =>
        prisma.orderOutbox.count({
          where: { aggregateId: id, eventType: DomainEvent.ORDER_HOLD_REMINDER },
        });
      expect(await reminders(old.orderId)).toBe(1);
      expect(await reminders(young.orderId)).toBe(0);
      expect((await checkOf(old.orderId)).state).toBe('held');
    });

    it('one check without its order does not hold up the others', async () => {
      const lost = randomUUID();
      const { accountId } = await prisma.order.findFirstOrThrow({ select: { accountId: true } });
      await prisma.fraudOrderCheck.create({
        data: {
          orderId: lost,
          accountId,
          state: 'held',
          wouldHold: true,
          createdAt: hours(-50),
          deadlineAt: hours(-2),
        },
      });
      const p = await held(hours(-48), minutes(1));
      const error = vi.fn();
      await sweepOrderHolds({ prisma, provider, logger: { ...logger, error }, now });
      expect((await partOf(p.subId)).status).toBe('cancelled');
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: lost, step: 'expire' }),
        expect.any(String),
      );
      await prisma.fraudOrderCheck.delete({ where: { orderId: lost } });
    });

    it('are cancelled at the deadline, everything goes back, once', async () => {
      const p = await held(hours(-48), minutes(1));
      await sweepOrderHolds({ prisma, provider, logger, now });
      await sweepOrderHolds({ prisma, provider, logger, now });
      expect(await partOf(p.subId)).toMatchObject({
        status: 'cancelled',
        cancelledBy: 'system',
        cancelReason: 'fraud_check',
      });
      expect(await checkOf(p.orderId)).toMatchObject({ state: 'expired', decidedBy: null });
      expect((await prisma.licenseKey.findUniqueOrThrow({ where: { id: p.keyId } })).status).toBe(
        'free',
      );
      const auth = await prisma.paymentAuthorization.findUniqueOrThrow({
        where: { subOrderId: p.subId },
      });
      expect(auth.status).toBe('voided');
      expect(
        await prisma.orderOutbox.count({
          where: { aggregateId: p.subId, eventType: DomainEvent.SUBORDER_CANCELLED },
        }),
      ).toBe(1);
    });

    it('a part a stopped run left open is cancelled by the next one', async () => {
      const p = await held(hours(-48), minutes(1));
      await prisma.fraudOrderCheck.update({
        where: { orderId: p.orderId },
        data: { state: 'expired', decidedAt: now },
      });
      await sweepOrderHolds({ prisma, provider, logger, now });
      expect((await partOf(p.subId)).status).toBe('cancelled');
    });
  });
});

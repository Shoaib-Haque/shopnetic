import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { FakePaymentProvider } from '@shopnetic/payments';
import { sweepReturns } from './return-sweeper.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

const noopLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

describe.skipIf(!hasDb)('return-sweeper (integration)', () => {
  let prisma: PrismaClient;
  let sellerId: string;
  let buyerAccountId: string;
  let offerId: string;
  let stockId: string;
  let variantId: string;

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `sweeper-rt2-${stamp}-${x}`;

  async function seedReceivedReturn(
    deadlineAt: Date,
    status: 'received' | 'accepted' = 'received',
  ) {
    const orderNumber = `SN-261212-${randomUUID().slice(0, 6).toUpperCase()}`;
    const checkoutSessionId = randomUUID();
    const order = await prisma.order.create({
      data: {
        orderNumber,
        accountId: buyerAccountId,
        checkoutSessionId,
        idempotencyKey: `swp-${randomUUID()}`,
        paymentMethodType: 'card',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 499n,
        taxTotalMinor: 80n,
        grandTotalMinor: 1579n,
        shippingAddress: { city: 'Austin' },
        subOrders: {
          create: {
            sellerId,
            sellerNameSnapshot: 'Sweeper Seller',
            status: 'delivered',
            deliveredAt: new Date(),
            itemsSubtotalMinor: 1000n,
            shippingMinor: 499n,
            taxMinor: 80n,
            totalMinor: 1579n,
            lines: {
              create: {
                offerId,
                variantId,
                productId: randomUUID(),
                titleSnapshot: { en: 'Sweeper Item' },
                qty: 2,
                unitPriceMinor: 500n,
                lineTotalMinor: 1000n,
                taxMinor: 80n,
                changedMindReturnable: true,
              },
            },
          },
        },
      },
      include: { subOrders: { include: { lines: true } } },
    });
    const sub = order.subOrders[0]!;
    const ol = sub.lines[0]!;

    await prisma.stockReservation.create({
      data: {
        sessionId: checkoutSessionId,
        offerId,
        stockId,
        qty: 2,
        status: 'committed',
        expiresAt: new Date(Date.now() + 900_000),
      },
    });

    const ret = await prisma.returnRequest.create({
      data: {
        returnNumber: `RT-261212-${randomUUID().slice(0, 6).toUpperCase()}`,
        orderId: order.id,
        subOrderId: sub.id,
        buyerAccountId,
        sellerId,
        status,
        resolution: 'refund',
        reasonKind: 'changed_mind',
        sellerDeadlineAt: deadlineAt,
        receivedAt: new Date(deadlineAt.getTime() - 2 * 86_400_000),
        lines: {
          create: {
            orderLineId: ol.id,
            qty: 2,
            reason: 'no_longer_needed',
            photos: [],
            isOpen: true,
          },
        },
      },
    });
    return ret;
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    const cat = await prisma.category.create({
      data: { slug: s('cat'), nameI18n: { en: s('cat') } },
    });
    const sellerAcc = await prisma.account.create({
      data: { email: `${s('seller')}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAcc.id,
        legalName: s('seller'),
        type: 'business',
        country: 'US',
        status: 'approved',
      },
    });
    sellerId = seller.id;
    const buyerAcc = await prisma.account.create({
      data: { email: `${s('buyer')}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    buyerAccountId = buyerAcc.id;
    const wh = await prisma.warehouse.create({
      data: {
        sellerId,
        name: s('wh'),
        address: {
          line1: '10 Main St',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
      },
    });
    const prod = await prisma.product.create({
      data: { slug: s('prod'), titleI18n: { en: s('prod') }, categoryId: cat.id },
    });
    const variant = await prisma.variant.create({
      data: { productId: prod.id, skuCode: s('sku'), comboSignature: s('combo') },
    });
    variantId = variant.id;
    const offer = await prisma.offer.create({
      data: { sellerId, variantId, priceMinor: 500n, currency: 'USD', status: 'active' },
    });
    offerId = offer.id;
    const stock = await prisma.stock.create({
      data: { offerId, warehouseId: wh.id, onHand: 10, reserved: 0 },
    });
    stockId = stock.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('sends 24h reminder once, does not auto-accept at 1 day, and auto-accepts at 2 days with stock back', async () => {
    const t0 = new Date('2026-12-12T10:00:00.000Z');
    const deadline = new Date(t0.getTime() + 2 * 86_400_000);
    const ret = await seedReceivedReturn(deadline);
    const decidedRet = await seedReceivedReturn(new Date(t0.getTime() - 1000), 'accepted');

    // At +1 day (24h before deadline): reminder sent once, NOT auto-accepted
    const atOneDay = new Date(t0.getTime() + 86_400_000);
    const res1 = await sweepReturns({ prisma, logger: noopLogger, now: atOneDay });
    expect(res1.reminders).toBe(1);
    expect(res1.autoAccepted).toBe(0);

    // Running again at +1 day + 15m does NOT send reminder again
    const res2 = await sweepReturns({
      prisma,
      logger: noopLogger,
      now: new Date(atOneDay.getTime() + 900_000),
    });
    expect(res2.reminders).toBe(0);
    expect(res2.autoAccepted).toBe(0);

    const stillReceived = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
    expect(stillReceived.status).toBe('received');

    // At +2 days (deadline reached): auto-accepted as resellable with stock +2
    const stockBefore = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    const res3 = await sweepReturns({ prisma, logger: noopLogger, now: deadline });
    expect(res3.autoAccepted).toBe(1);

    const updated = await prisma.returnRequest.findUniqueOrThrow({
      where: { id: ret.id },
      include: { lines: true, events: true },
    });
    expect(updated.status).toBe('accepted');
    expect(updated.lines.every((l) => l.inspection === 'resellable')).toBe(true);
    expect(
      updated.events.some((e) => e.type === 'return.auto_accepted' && e.actorType === 'system'),
    ).toBe(true);

    const stockAfter = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stockAfter.onHand).toBe(stockBefore.onHand + 2);

    const outboxCount = await prisma.orderOutbox.count({
      where: { aggregateId: ret.id, eventType: DomainEvent.RETURN_INSPECTED },
    });
    expect(outboxCount).toBe(1);

    // Already decided return was untouched
    const untouched = await prisma.returnRequest.findUniqueOrThrow({
      where: { id: decidedRet.id },
    });
    expect(untouched.decidedAt).toBeNull();
  });

  it('RT3: an auto-accepted card return is refunded right away when payments are given', async () => {
    const t0 = new Date('2026-12-13T10:00:00.000Z');
    const ret = await seedReceivedReturn(t0);
    const auth = await prisma.paymentAuthorization.create({
      data: {
        subOrderId: ret.subOrderId,
        provider: 'fake',
        providerRef: `auth_${ret.subOrderId}`,
        amountMinor: 1579n,
        status: 'captured',
      },
    });
    await prisma.paymentCapture.create({
      data: {
        subOrderId: ret.subOrderId,
        authorizationId: auth.id,
        amountMinor: 1579n,
        status: 'succeeded',
        providerRef: `ch_${ret.subOrderId}`,
        chargeRef: `ch_${ret.subOrderId}`,
        idempotencyKey: `capture:${ret.subOrderId}:1`,
        succeededAt: t0,
      },
    });
    const res = await sweepReturns({
      prisma,
      logger: noopLogger,
      payments: { prisma, provider: new FakePaymentProvider(), logger: noopLogger },
      now: t0,
    });
    expect(res.autoAccepted).toBeGreaterThanOrEqual(1);
    const after = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
    expect(after.status).toBe('refunded');
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
    expect(refund.status).toBe('succeeded');
    expect(refund.idempotencyKey).toBe(`refund:return:${ret.id}:1`);
  });

  it('RT5: an auto-accepted replace return gets a $0 replacement parcel', async () => {
    const deadline = new Date('2026-12-20T10:00:00.000Z');
    const ret = await seedReceivedReturn(deadline);
    await prisma.returnRequest.update({
      where: { id: ret.id },
      data: { resolution: 'replace', reasonKind: 'seller_fault' },
    });
    await prisma.stock.update({ where: { id: stockId }, data: { onHand: 10, reserved: 0 } });

    const res = await sweepReturns({ prisma, logger: noopLogger, now: deadline });
    expect(res.autoAccepted).toBeGreaterThanOrEqual(1);

    const back = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
    expect(back.status).toBe('replacement_sent');
    const repl = await prisma.subOrder.findFirstOrThrow({
      where: { replacementOfReturnId: ret.id },
      include: { lines: true },
    });
    expect(repl).toMatchObject({ status: 'confirmed', totalMinor: 0n });
    expect(repl.lines).toMatchObject([{ qty: 2, unitPriceMinor: 0n, offerId }]);
    // Resellable units went back (+2), the replacement took 2.
    expect((await prisma.stock.findUniqueOrThrow({ where: { id: stockId } })).onHand).toBe(10);
  });

  it('RT5: rejected items not escalated in 7 days are sent back; an escalated return waits', async () => {
    const now = new Date('2026-12-25T10:00:00.000Z');
    const rejected = await seedReceivedReturn(new Date(now.getTime() - 9 * 86_400_000), 'accepted');
    const escalated = await seedReceivedReturn(
      new Date(now.getTime() - 9 * 86_400_000),
      'accepted',
    );
    for (const r of [rejected, escalated]) {
      await prisma.returnLine.updateMany({
        where: { returnId: r.id },
        data: { inspection: 'rejected', inspectionNote: 'used' },
      });
    }
    await prisma.returnRequest.update({
      where: { id: rejected.id },
      data: { status: 'rejected', escalationDeadlineAt: new Date(now.getTime() - 60_000) },
    });
    await prisma.returnRequest.update({
      where: { id: escalated.id },
      data: {
        status: 'under_review',
        disputeId: randomUUID(),
        escalationDeadlineAt: new Date(now.getTime() - 60_000),
      },
    });

    const res = await sweepReturns({ prisma, logger: noopLogger, now });
    expect(res.sentBack).toBe(1);
    const sent = await prisma.returnRequest.findUniqueOrThrow({ where: { id: rejected.id } });
    expect(sent).toMatchObject({ status: 'sending_back', assignedTo: null });
    expect(
      await prisma.orderOutbox.count({
        where: { aggregateId: rejected.id, eventType: DomainEvent.RETURN_SENDING_BACK },
      }),
    ).toBe(1);
    const waiting = await prisma.returnRequest.findUniqueOrThrow({ where: { id: escalated.id } });
    expect(waiting.status).toBe('under_review');

    // Run again: nothing more.
    expect((await sweepReturns({ prisma, logger: noopLogger, now })).sentBack).toBe(0);
  });
});

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { deleteOldCardTries } from './card-try-cleanup.js';
import { processStripeEvent } from '../payments/stripe-events-processor.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

describe.skipIf(!runDb)('early fraud warnings (plan/55 FR-T17, integration)', () => {
  let prisma: PrismaClient;
  const now = new Date();
  const hours = (n: number) => new Date(now.getTime() + n * 3_600_000);

  const setHolds = (enabled: boolean) =>
    prisma.fraudSetting.upsert({
      where: { key: 'holds' },
      create: { key: 'holds', enabled },
      update: { enabled },
    });
  beforeAll(async () => {
    prisma = getPrismaClient();
    await setHolds(true);
  });
  afterAll(async () => {
    await prisma.fraudSetting.deleteMany({ where: { key: 'holds' } });
    await prisma.$disconnect();
  });

  type PartStatus = 'pending' | 'confirmed' | 'picked_up' | 'cancelled';
  async function seedOrder(
    statuses: PartStatus[],
    check: 'clear' | 'approved' | null = 'clear',
    authExpiresAt: Date = hours(120),
  ) {
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-EFW-${randomUUID().slice(0, 8).toUpperCase()}`,
        accountId: randomUUID(),
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: 'card',
        itemsSubtotalMinor: 1_000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1_000n,
        shippingAddress: {},
        subOrders: {
          create: statuses.map((status) => ({
            sellerId: randomUUID(),
            sellerNameSnapshot: 'Shop',
            status,
            itemsSubtotalMinor: 1_000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 1_000n,
            commissionBps: 1_000,
            commissionMinor: 100n,
          })),
        },
      },
      include: { subOrders: true },
    });
    const payments: string[] = [];
    for (const part of order.subOrders) {
      const providerRef = `pi_${randomUUID()}`;
      payments.push(providerRef);
      await prisma.paymentAuthorization.create({
        data: {
          subOrderId: part.id,
          provider: 'stripe',
          providerRef,
          amountMinor: 1_000n,
          status: 'authorized',
          authExpiresAt,
        },
      });
    }
    if (check !== null) {
      await prisma.fraudOrderCheck.create({
        data: {
          orderId: order.id,
          accountId: order.accountId,
          state: check,
          signs: [],
          ...(check === 'approved' ? { decidedAt: now, decidedBy: randomUUID() } : {}),
        },
      });
    }
    return { orderId: order.id, parts: order.subOrders, payments };
  }

  async function warn(object: Record<string, unknown>) {
    const row = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_${randomUUID()}`,
        type: 'radar.early_fraud_warning.created',
        livemode: false,
        payload: {
          data: { object: { id: `issfr_${randomUUID()}`, fraud_type: 'misc', ...object } },
        },
      },
    });
    await processStripeEvent({ prisma, providerEventId: row.id, now });
    return prisma.providerEvent.findUniqueOrThrow({ where: { id: row.id } });
  }
  const stateOf = async (orderId: string) => ({
    order: await prisma.order.findUniqueOrThrow({ where: { id: orderId } }),
    check: await prisma.fraudOrderCheck.findUnique({ where: { orderId } }),
    bells: await prisma.orderOutbox.count({
      where: { aggregateId: orderId, eventType: DomainEvent.ORDER_FRAUD_WARNING },
    }),
    warnings: await prisma.fraudEarlyWarning.count({ where: { orderId } }),
  });

  it('before the charge: the whole order waits, one bell, also when Stripe sends it twice', async () => {
    const o = await seedOrder(['pending', 'confirmed'], 'clear', hours(40));
    const id = `issfr_${randomUUID()}`;
    await warn({ id, payment_intent: o.payments[1], charge: 'ch_unknown' });
    await warn({ id, payment_intent: o.payments[1], charge: 'ch_unknown' });
    const s = await stateOf(o.orderId);
    expect(s.order).toMatchObject({ heldAt: now, holdReleasedAt: null });
    expect(s.check).toMatchObject({
      state: 'held',
      wouldHold: true,
      // 12 hours before the card hold ends.
      deadlineAt: hours(28),
      signs: [{ code: 'bank_warning', value: null, limit: null }],
    });
    expect([s.bells, s.warnings]).toEqual([1, 1]);
    const started = await prisma.orderEvent.findFirstOrThrow({
      where: { orderId: o.orderId, type: 'payment_check_started' },
    });
    expect(started.payload).toEqual({ late: true });
  });

  it('an order staff approved waits again: this is news', async () => {
    const o = await seedOrder(['pending'], 'approved');
    await prisma.order.update({
      where: { id: o.orderId },
      data: { heldAt: hours(-5), holdReleasedAt: hours(-1) },
    });
    await warn({ payment_intent: { id: o.payments[0] } });
    const s = await stateOf(o.orderId);
    expect(s.order.holdReleasedAt).toBeNull();
    expect(s.check).toMatchObject({ state: 'held', decidedAt: null, decidedBy: null });
  });

  it('after the charge, found by the charge: bell and note only', async () => {
    const o = await seedOrder(['confirmed']);
    const [part] = o.parts;
    if (!part) throw new Error('no part');
    const chargeRef = `ch_${randomUUID()}`;
    await prisma.paymentCapture.create({
      data: {
        subOrderId: part.id,
        amountMinor: 1_000n,
        status: 'succeeded',
        chargeRef,
        idempotencyKey: randomUUID(),
      },
    });
    await warn({ charge: chargeRef });
    const s = await stateOf(o.orderId);
    expect(s.order.heldAt).toBeNull();
    expect(s.check).toMatchObject({ state: 'noted', wouldHold: true });
    expect(s.bells).toBe(1);
  });

  it('one part already on its way: bell only', async () => {
    const o = await seedOrder(['pending', 'picked_up']);
    await warn({ payment_intent: o.payments[0] });
    const s = await stateOf(o.orderId);
    expect(s.order.heldAt).toBeNull();
    expect(s.bells).toBe(1);
  });

  it('holds switched off, or an order older than the checks: bell only', async () => {
    const old = await seedOrder(['pending'], null);
    await warn({ payment_intent: old.payments[0] });
    expect(await stateOf(old.orderId)).toMatchObject({ check: null, bells: 1, warnings: 1 });
    await setHolds(false);
    try {
      const o = await seedOrder(['pending']);
      await warn({ payment_intent: o.payments[0] });
      const s = await stateOf(o.orderId);
      expect(s.order.heldAt).toBeNull();
      expect(s.check?.state).toBe('noted');
      expect(s.bells).toBe(1);
    } finally {
      await setHolds(true);
    }
  });

  it('a cancelled order is only recorded; an unknown payment is marked done with a note', async () => {
    const o = await seedOrder(['cancelled']);
    await warn({ payment_intent: o.payments[0] });
    expect(await stateOf(o.orderId)).toMatchObject({ bells: 0, warnings: 1 });
    const row = await warn({ payment_intent: 'pi_nobody', charge: 'ch_nobody' });
    expect(row.processedAt).not.toBeNull();
    expect(row.error).toContain('FRAUD_WARNING_UNMATCHED');
  });

  it('card tries go after 90 days, except those of an order with a fraud case (FR-T15)', async () => {
    const o = await seedOrder(['pending']);
    await warn({ payment_intent: o.payments[0] });
    const accountId = randomUUID();
    const add = (days: number, orderId: string | null) =>
      prisma.fraudCardAttempt.create({
        data: { accountId, sessionId: randomUUID(), orderId, createdAt: hours(-24 * days) },
      });
    const young = await add(89, null);
    await add(91, null);
    await add(91, randomUUID());
    const kept = await add(91, o.orderId);
    expect(await deleteOldCardTries(prisma, now)).toBeGreaterThanOrEqual(2);
    const left = await prisma.fraudCardAttempt.findMany({ where: { accountId } });
    expect(left.map((x) => x.id).sort()).toEqual([young.id, kept.id].sort());
  });
});

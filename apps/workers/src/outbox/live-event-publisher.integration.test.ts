import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { REALTIME_GATEWAY_CHANNEL } from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import { processDomainEventJob } from './domain-event-processor.js';
import { createLiveEventPublisher } from './live-event-publisher.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

describe.skipIf(!runDb)('LiveEventPublisher DB integration (Batch 4)', () => {
  let prisma: PrismaClient;

  const ids = {
    buyerId: randomUUID(),
    sellerAccountId: randomUUID(),
    sellerId: randomUUID(),
    orderId: randomUUID(),
    subOrderId: randomUUID(),
    outboxId: randomUUID(),
  };
  const orderNumber = `SN-LIVE-${ids.orderId.slice(0, 8)}`;

  beforeAll(async () => {
    prisma = getPrismaClient();
    await prisma.account.createMany({
      data: [
        {
          id: ids.buyerId,
          email: `buyer-${ids.buyerId.slice(0, 8)}@test.local`,
          plane: 'marketplace',
          status: 'active',
        },
        {
          id: ids.sellerAccountId,
          email: `seller-${ids.sellerAccountId.slice(0, 8)}@test.local`,
          plane: 'marketplace',
          status: 'active',
        },
      ],
    });
    await prisma.seller.create({
      data: {
        id: ids.sellerId,
        accountId: ids.sellerAccountId,
        status: 'approved',
        legalName: 'Live Test Shop',
        type: 'business',
        country: 'US',
      },
    });
    await prisma.order.create({
      data: {
        id: ids.orderId,
        orderNumber,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        accountId: ids.buyerId,
        status: 'placed',
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: {
          fullName: 'Live Buyer',
          line1: '1 Main',
          city: 'NYC',
          state: 'NY',
          postalCode: '10001',
          country: 'US',
        },
        subOrders: {
          create: {
            id: ids.subOrderId,
            sellerId: ids.sellerId,
            sellerNameSnapshot: 'Live Test Shop',
            status: 'confirmed',
            itemsSubtotalMinor: 1000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 1000n,
          },
        },
      },
    });
    await prisma.orderOutbox.create({
      data: {
        id: ids.outboxId,
        aggregateType: 'sub_order',
        aggregateId: ids.subOrderId,
        eventType: DomainEvent.SUBORDER_CONFIRMED,
        payload: { subOrderId: ids.subOrderId, status: 'confirmed' },
      },
    });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
  });

  it('reads committed orders_outbox row and publishes order.updated to buyer room', async () => {
    const outbox = await prisma.orderOutbox.findUniqueOrThrow({ where: { id: ids.outboxId } });
    const publish = vi.fn().mockResolvedValue(1);
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const liveEvents = createLiveEventPublisher(prisma, { publish }, log);
    const processor = processDomainEventJob(
      prisma,
      log,
      undefined,
      undefined,
      undefined,
      liveEvents,
    );

    await processor({
      id: `job-${outbox.id}`,
      data: {
        id: outbox.id,
        sourceSchema: 'orders',
        aggregateType: outbox.aggregateType,
        aggregateId: outbox.aggregateId,
        eventType: outbox.eventType,
        payload: outbox.payload as Record<string, unknown>,
        createdAt: outbox.createdAt.toISOString(),
      },
    } as never);

    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0]![0]).toBe(REALTIME_GATEWAY_CHANNEL);
    expect(JSON.parse(publish.mock.calls[0]![1] as string)).toEqual({
      namespace: '/buyer',
      room: `user:${ids.buyerId}`,
      event: 'order.updated',
      data: { orderNumber, subOrderId: ids.subOrderId, status: 'confirmed' },
    });
  });
});

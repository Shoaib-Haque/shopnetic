import { describe, expect, it, vi } from 'vitest';
import { REALTIME_GATEWAY_CHANNEL, realtimeGatewayEventSchema } from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import {
  createLiveEventPublisher,
  type LiveEventDb,
  type LiveEventLogger,
  type LiveEventRedisPublisher,
} from './live-event-publisher.js';

function makeJob(
  eventType: string,
  payload: Record<string, unknown>,
  aggregateId = '0193a000-0000-7000-8000-000000000001',
): DomainEventJob<Record<string, unknown>> {
  return {
    id: 'evt-1',
    sourceSchema: 'orders',
    aggregateType: 'sub_order',
    aggregateId,
    eventType,
    payload,
    createdAt: '2026-11-27T00:00:00.000Z',
  };
}

describe('createLiveEventPublisher', () => {
  it('maps inventory stock.updated and coalesces within 2s', async () => {
    const seenKeys = new Set<string>();
    const publish = vi.fn().mockResolvedValue(1);
    const redis: LiveEventRedisPublisher = {
      publish,
      set: vi.fn(async (key: string) => {
        if (seenKeys.has(key)) return null;
        seenKeys.add(key);
        return 'OK';
      }),
    };
    const prisma: LiveEventDb = {
      offer: {
        findUnique: vi.fn().mockResolvedValue({ variantId: 'var-1' }),
      } as object as LiveEventDb['offer'],
      variant: {
        findUnique: vi.fn().mockResolvedValue({ productId: 'prod-1' }),
      } as object as LiveEventDb['variant'],
      subOrder: {} as LiveEventDb['subOrder'],
      returnRequest: {} as LiveEventDb['returnRequest'],
    };
    const log: LiveEventLogger = { warn: vi.fn() };
    const publisher = createLiveEventPublisher(prisma, redis, log);

    await publisher.publish(makeJob('stock.updated', { offerId: 'offer-1' }));
    await publisher.publish(makeJob('stock.updated', { offerId: 'offer-1' }));

    expect(publish).toHaveBeenCalledTimes(1);
    const parsed = realtimeGatewayEventSchema.parse(
      JSON.parse(publish.mock.calls[0]![1] as string),
    );
    expect(parsed).toEqual({
      namespace: '/catalog',
      room: 'product:prod-1',
      event: 'stock.updated',
      data: { productId: 'prod-1' },
    });
  });

  it('emits a single trailing event after the coalesce window when rapid updates arrive', async () => {
    vi.useFakeTimers();
    try {
      const seenKeys = new Set<string>();
      const publish = vi.fn().mockResolvedValue(1);
      const redis: LiveEventRedisPublisher = {
        publish,
        set: vi.fn(async (key: string) => {
          if (seenKeys.has(key)) return null;
          seenKeys.add(key);
          return 'OK';
        }),
      };
      const prisma: LiveEventDb = {
        offer: {
          findUnique: vi.fn().mockResolvedValue({ variantId: 'var-1' }),
        } as object as LiveEventDb['offer'],
        variant: {
          findUnique: vi.fn().mockResolvedValue({ productId: 'prod-1' }),
        } as object as LiveEventDb['variant'],
        subOrder: {} as LiveEventDb['subOrder'],
        returnRequest: {} as LiveEventDb['returnRequest'],
      };
      const publisher = createLiveEventPublisher(prisma, redis, { warn: vi.fn() });

      // Simulate 5 -> 1 -> 0 rapid changes within 2s
      await publisher.publish(makeJob('stock.updated', { offerId: 'offer-1' }));
      await publisher.publish(makeJob('stock.updated', { offerId: 'offer-1' }));
      await publisher.publish(makeJob('stock.updated', { offerId: 'offer-1' }));

      expect(publish).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(2000);

      expect(publish).toHaveBeenCalledTimes(2);
      expect(JSON.parse(publish.mock.calls[1]![1] as string)).toEqual({
        namespace: '/catalog',
        room: 'product:prod-1',
        event: 'stock.updated',
        data: { productId: 'prod-1' },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('maps offer.updated price/status change to price.updated + buybox.updated', async () => {
    const publish = vi.fn().mockResolvedValue(1);
    const redis: LiveEventRedisPublisher = { publish };
    const prisma: LiveEventDb = {
      offer: {
        findUnique: vi.fn().mockResolvedValue({ variantId: 'var-2' }),
      } as object as LiveEventDb['offer'],
      variant: {
        findUnique: vi.fn().mockResolvedValue({ productId: 'prod-2' }),
      } as object as LiveEventDb['variant'],
      subOrder: {} as LiveEventDb['subOrder'],
      returnRequest: {} as LiveEventDb['returnRequest'],
    };
    const publisher = createLiveEventPublisher(prisma, redis, { warn: vi.fn() });

    await publisher.publish(
      makeJob('offer.updated', { offerId: 'offer-2', priceMinor: 1999, priceChanged: true }),
    );
    expect(publish).toHaveBeenCalledTimes(2);
    expect(JSON.parse(publish.mock.calls[0]![1] as string)).toMatchObject({
      namespace: '/catalog',
      room: 'product:prod-2',
      event: 'price.updated',
    });
    expect(JSON.parse(publish.mock.calls[1]![1] as string)).toMatchObject({
      namespace: '/catalog',
      room: 'product:prod-2',
      event: 'buybox.updated',
    });
  });

  it('skips buybox.updated when offer.updated has priceChanged=false and statusChanged=false', async () => {
    const publish = vi.fn().mockResolvedValue(1);
    const prisma: LiveEventDb = {
      offer: {} as LiveEventDb['offer'],
      variant: {
        findUnique: vi.fn().mockResolvedValue({ productId: 'prod-3' }),
      } as object as LiveEventDb['variant'],
      subOrder: {} as LiveEventDb['subOrder'],
      returnRequest: {} as LiveEventDb['returnRequest'],
    };
    const publisher = createLiveEventPublisher(prisma, { publish }, { warn: vi.fn() });

    await publisher.publish(
      makeJob('offer.updated', {
        offerId: 'offer-3',
        variantId: 'var-3',
        status: 'active',
        priceChanged: false,
        statusChanged: false,
      }),
    );

    expect(publish).toHaveBeenCalledTimes(1);
    expect(JSON.parse(publish.mock.calls[0]![1] as string)).toMatchObject({
      namespace: '/catalog',
      room: 'product:prod-3',
      event: 'price.updated',
    });

    publish.mockClear();
    await publisher.publish(
      makeJob(DomainEvent.DISPUTE_RESOLVED, {
        disputeId: 'disp-1',
        caseNumber: 'DISP-1',
        decision: 'refund_full',
      }),
    );
    expect(JSON.parse(publish.mock.calls[0]![1] as string)).toMatchObject({
      namespace: '/admin',
      room: 'queue:disputes',
      event: 'dispute.updated',
      data: { disputeId: 'disp-1', caseNumber: 'DISP-1', status: 'resolved' },
    });
  });

  it('maps all 4 dispute events and report_submitted to /admin queue rooms', async () => {
    const publish = vi.fn().mockResolvedValue(1);
    const publisher = createLiveEventPublisher(
      {
        offer: {} as LiveEventDb['offer'],
        variant: {} as LiveEventDb['variant'],
        subOrder: {} as LiveEventDb['subOrder'],
        returnRequest: {} as LiveEventDb['returnRequest'],
      },
      { publish },
      { warn: vi.fn() },
    );

    for (const ev of [
      DomainEvent.DISPUTE_OPENED,
      DomainEvent.DISPUTE_RESPONDED,
      DomainEvent.DISPUTE_RESOLVED,
      DomainEvent.DISPUTE_WITHDRAWN,
    ]) {
      await publisher.publish(makeJob(ev, { disputeId: 'd-1', caseNumber: 'DISP-1' }));
    }
    await publisher.publish(
      makeJob(DomainEvent.REPORT_SUBMITTED, { reportId: 'r-1', targetType: 'product' }),
    );

    expect(publish).toHaveBeenCalledTimes(5);
    expect(JSON.parse(publish.mock.calls[0]![1] as string)).toMatchObject({
      namespace: '/admin',
      room: 'queue:disputes',
      event: 'dispute.updated',
    });
    expect(JSON.parse(publish.mock.calls[4]![1] as string)).toEqual({
      namespace: '/admin',
      room: 'queue:reports',
      event: 'report.new',
      data: { reportId: 'r-1', targetType: 'product' },
    });
  });

  it.each([
    DomainEvent.ORDER_HELD,
    DomainEvent.ORDER_HOLD_REMINDER,
    DomainEvent.ORDER_FRAUD_WARNING,
  ])('%s rings the staff who decide, with a link to the order (plan/55 FR2)', async (type) => {
    const publish = vi.fn().mockResolvedValue(1);
    const publisher = createLiveEventPublisher(
      {} as LiveEventDb,
      { publish, set: vi.fn().mockResolvedValue('OK') },
      { warn: vi.fn() },
    );
    await publisher.publish(makeJob(type, { orderId: 'order-1', orderNumber: 'SN-1' }));
    expect(publish).toHaveBeenCalledTimes(1);
    expect(
      realtimeGatewayEventSchema.parse(JSON.parse(publish.mock.calls[0]![1] as string)),
    ).toEqual({
      namespace: '/admin',
      room: 'queue:fraud',
      event: 'system.alert',
      data: { kind: type, title: 'SN-1', link: '/order-checks?target=order-1' },
    });
  });

  it('maps every suborder status event to /buyer user:{buyerAccountId}', async () => {
    const publish = vi.fn().mockResolvedValue(1);
    const prisma: LiveEventDb = {
      offer: {} as LiveEventDb['offer'],
      variant: {} as LiveEventDb['variant'],
      subOrder: {
        findUnique: vi.fn().mockResolvedValue({
          order: { accountId: 'buyer-99', orderNumber: 'SN-2026-99' },
        }),
      } as object as LiveEventDb['subOrder'],
      returnRequest: {} as LiveEventDb['returnRequest'],
    };
    const publisher = createLiveEventPublisher(prisma, { publish }, { warn: vi.fn() });

    const statuses = [
      [DomainEvent.SUBORDER_CONFIRMED, 'confirmed'],
      [DomainEvent.SUBORDER_PACKED, 'packed'],
      [DomainEvent.SUBORDER_PICKED_UP, 'picked_up'],
      [DomainEvent.SUBORDER_ATTEMPT_FAILED, 'attempt_failed'],
      [DomainEvent.SUBORDER_DELIVERED, 'delivered'],
      [DomainEvent.SUBORDER_RETURNING, 'returning'],
      [DomainEvent.SUBORDER_RETURNED, 'returned'],
      [DomainEvent.SUBORDER_CANCELLED, 'cancelled'],
      // plan/50 SH5b: a carrier scan re-reads the buyer's order page.
      [DomainEvent.SUBORDER_TRACKING_UPDATED, 'tracking'],
    ] as const;

    for (const [ev, expectedStatus] of statuses) {
      await publisher.publish(makeJob(ev, { subOrderId: 'sub-1' }, 'sub-1'));
      const last = JSON.parse(publish.mock.calls.at(-1)![1] as string);
      expect(publish.mock.calls.at(-1)![0]).toBe(REALTIME_GATEWAY_CHANNEL);
      expect(last).toEqual({
        namespace: '/buyer',
        room: 'user:buyer-99',
        event: 'order.updated',
        data: { orderNumber: 'SN-2026-99', subOrderId: 'sub-1', status: expectedStatus },
      });
    }
  });

  it('a return event re-reads the open return page of its buyer (plan/50 SH6b)', async () => {
    const publish = vi.fn().mockResolvedValue(1);
    const findUnique = vi
      .fn()
      .mockResolvedValue({ buyerAccountId: 'buyer-7', returnNumber: 'RT-261221-AAAAAA' });
    const publisher = createLiveEventPublisher(
      {
        offer: {} as LiveEventDb['offer'],
        variant: {} as LiveEventDb['variant'],
        subOrder: {} as LiveEventDb['subOrder'],
        returnRequest: { findUnique } as object as LiveEventDb['returnRequest'],
      },
      { publish },
      { warn: vi.fn() },
    );
    const events = [
      DomainEvent.RETURN_LABEL_READY,
      DomainEvent.RETURN_TRACKING_UPDATED,
      DomainEvent.RETURN_PICKED_UP,
      DomainEvent.RETURN_RECEIVED,
      DomainEvent.RETURN_SENDING_BACK,
      DomainEvent.RETURN_SENT_BACK,
      DomainEvent.RETURN_WAY_CHANGED,
      DomainEvent.RETURN_CANCELLED,
    ];
    for (const ev of events) await publisher.publish(makeJob(ev, { returnId: 'ret-1' }, 'ret-1'));
    expect(publish).toHaveBeenCalledTimes(events.length);
    for (const [, message] of publish.mock.calls) {
      expect(JSON.parse(message as string)).toEqual({
        namespace: '/buyer',
        room: 'user:buyer-7',
        event: 'return.updated',
        data: { returnNumber: 'RT-261221-AAAAAA' },
      });
    }

    // A return that is gone, and a reminder, tell nobody.
    findUnique.mockResolvedValue(null);
    await publisher.publish(makeJob(DomainEvent.RETURN_RECEIVED, {}, 'ret-2'));
    await publisher.publish(makeJob(DomainEvent.RETURN_LABEL_REMINDER, {}, 'ret-1'));
    expect(publish).toHaveBeenCalledTimes(events.length);
  });

  it('logs and never throws when Redis publish fails', async () => {
    const warn = vi.fn();
    const publish = vi.fn().mockRejectedValue(new Error('redis down'));
    const publisher = createLiveEventPublisher(
      {
        offer: {} as LiveEventDb['offer'],
        variant: {} as LiveEventDb['variant'],
        subOrder: {} as LiveEventDb['subOrder'],
        returnRequest: {} as LiveEventDb['returnRequest'],
      },
      { publish },
      { warn },
    );

    await expect(
      publisher.publish(makeJob(DomainEvent.REPORT_SUBMITTED, { reportId: 'r-1' })),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

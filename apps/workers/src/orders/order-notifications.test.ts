import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma, type PrismaClient } from '@shopnetic/db';
import { REALTIME_NOTIFICATION_CHANNEL } from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import type { NoticeParcel, NoticeReader } from './order-notices.js';
import {
  buildOrderNotifications,
  dispatchOrderNotifications,
  isOrderNotificationEvent,
} from './order-notifications.js';

const SUB = '0193a000-0000-7000-8000-000000000001';
const ORDER = '0193a000-0000-7000-8000-000000000002';
const BUYER = '0193a000-0000-7000-8000-000000000011';
const SELLER = '0193a000-0000-7000-8000-000000000012';

const baseParcel: NoticeParcel = {
  subOrderId: SUB,
  orderNumber: 'SN-1',
  isCard: true,
  totalMinor: 2704,
  currency: 'USD',
  sellerName: 'Acme',
  shipBy: new Date('2026-11-27T12:00:00Z'),
  autoAccepted: false,
  cancelledBy: null,
  cancelReason: null,
  items: [{ title: 'Tee', qty: 2 }],
  buyerEmail: 'b@x.test',
  sellerEmail: 's@x.test',
  buyerAccountId: BUYER,
  sellerAccountId: SELLER,
};

function reader(over: Partial<NoticeParcel> = {}): NoticeReader {
  const p = { ...baseParcel, ...over };
  return {
    parcel: async () => p,
    parcelsOfOrder: async () => [p],
    orderAdmins: async () => [],
  };
}

function job(eventType: string, payload: Record<string, unknown> = {}): DomainEventJob {
  return {
    id: 'evt-1',
    sourceSchema: 'orders',
    aggregateType: 'sub_order',
    aggregateId: SUB,
    eventType,
    payload: { orderId: ORDER, subOrderId: SUB, ...payload },
    createdAt: '2026-11-26T10:00:00Z',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('buildOrderNotifications', () => {
  it('handles order, payment, and deadline events for buyer and seller', async () => {
    expect(isOrderNotificationEvent(DomainEvent.ORDER_PLACED)).toBe(true);
    expect(isOrderNotificationEvent(DomainEvent.SUBORDER_PACKED)).toBe(false);

    const placed = await buildOrderNotifications(job(DomainEvent.ORDER_PLACED), reader());
    expect(placed).toMatchObject([
      { accountId: SELLER, audience: 'seller', type: 'seller.order_new' },
    ]);

    const autoConf = await buildOrderNotifications(
      job(DomainEvent.SUBORDER_CONFIRMED),
      reader({ autoAccepted: true }),
    );
    expect(autoConf).toEqual([]);

    const manualConf = await buildOrderNotifications(job(DomainEvent.SUBORDER_CONFIRMED), reader());
    expect(manualConf).toMatchObject([
      { accountId: BUYER, audience: 'buyer', type: 'buyer.order_confirmed' },
    ]);

    const declinedMid = await buildOrderNotifications(
      job(DomainEvent.PAYMENT_CAPTURE_FAILED, { tryNo: 2 }),
      reader(),
    );
    expect(declinedMid).toEqual([]);

    const declinedLast = await buildOrderNotifications(
      job(DomainEvent.PAYMENT_CAPTURE_FAILED, { tryNo: 3 }),
      reader(),
    );
    expect(declinedLast).toHaveLength(2);

    const holdAdmin = await buildOrderNotifications(
      job(DomainEvent.PAYMENT_HOLD_EXPIRING, { target: 'admin' }),
      reader(),
    );
    expect(holdAdmin).toEqual([]);

    const holdSeller = await buildOrderNotifications(
      job(DomainEvent.PAYMENT_HOLD_EXPIRING, { target: 'seller' }),
      reader(),
    );
    expect(holdSeller).toMatchObject([
      { accountId: SELLER, audience: 'seller', type: 'seller.hold_expiring' },
    ]);
  });
});

describe('dispatchOrderNotifications', () => {
  it('persists new notifications, publishes to Redis, and ignores P2002 retries', async () => {
    const create = vi.fn().mockResolvedValueOnce({
      id: '0193a000-0000-7000-8000-000000000099',
      createdAt: new Date('2026-11-26T10:00:00Z'),
    });
    const count = vi.fn().mockResolvedValue(3);
    const prisma: Partial<PrismaClient> = {
      notification: { create, count } as Partial<
        PrismaClient['notification']
      > as PrismaClient['notification'],
    };
    const publish = vi.fn().mockResolvedValue(1);
    const warn = vi.fn();

    const first = await dispatchOrderNotifications(
      prisma as PrismaClient,
      { publish },
      reader(),
      job(DomainEvent.SUBORDER_DELIVERED),
      { warn },
    );
    expect(first).toBe(1);
    expect(publish).toHaveBeenCalledWith(
      REALTIME_NOTIFICATION_CHANNEL,
      expect.stringContaining('"unreadCount":3'),
    );

    create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: '6.3.1' }),
    );
    publish.mockClear();
    const retry = await dispatchOrderNotifications(
      prisma as PrismaClient,
      { publish },
      reader(),
      job(DomainEvent.SUBORDER_DELIVERED),
      { warn },
    );
    expect(retry).toBe(0);
    expect(publish).not.toHaveBeenCalled();
  });

  it('maps carrier_no_scan and carrier_problem to seller bell notifications', async () => {
    expect(isOrderNotificationEvent(DomainEvent.SUBORDER_CARRIER_NO_SCAN)).toBe(true);
    expect(isOrderNotificationEvent(DomainEvent.SUBORDER_CARRIER_PROBLEM)).toBe(true);
    const noScan = await buildOrderNotifications(
      job(DomainEvent.SUBORDER_CARRIER_NO_SCAN),
      reader(),
    );
    expect(noScan).toMatchObject([
      { accountId: SELLER, audience: 'seller', type: 'seller.carrier_no_scan' },
    ]);
    const problem = await buildOrderNotifications(
      job(DomainEvent.SUBORDER_CARRIER_PROBLEM),
      reader(),
    );
    expect(problem).toMatchObject([
      { accountId: SELLER, audience: 'seller', type: 'seller.carrier_problem' },
    ]);
  });
});

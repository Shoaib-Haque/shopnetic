import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma, PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { NOT_HELD, type PaymentLogger, type PaymentProvider } from '@shopnetic/payments';

const paymentMocks = vi.hoisted(() => ({
  beginVoid: vi.fn(),
  runVoid: vi.fn(),
  syncOrderStatus: vi.fn(),
}));

const stockMocks = vi.hoisted(() => ({
  returnCommittedStock: vi.fn(),
  reverseCampaignUses: vi.fn().mockResolvedValue(0),
}));

vi.mock('@shopnetic/payments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shopnetic/payments')>();
  return {
    ...actual,
    beginVoid: paymentMocks.beginVoid,
    // plan/50 SH-T45: a part that was not charged takes the void path, as before.
    beginPartCancel: async (tx: unknown, id: string) => {
      const call = await paymentMocks.beginVoid(tx, id);
      return call ? { kind: 'void', call } : null;
    },
    returnCommittedStock: stockMocks.returnCommittedStock,
    reverseCouponRedemptionsIfFullCancel: vi.fn().mockResolvedValue(0),
    reverseCampaignUsesForSubOrder: stockMocks.reverseCampaignUses,
    returnSpentPoints: vi.fn().mockResolvedValue(0),
    runVoid: paymentMocks.runVoid,
    syncOrderStatus: paymentMocks.syncOrderStatus,
  };
});

import {
  parseStartAt,
  sendOverdueDailyMail,
  sweepOrderDeadlines,
} from './order-deadline-sweeper.js';

const NOW = new Date('2026-11-26T10:00:00.000Z');
const START_AT = new Date('2026-11-20T00:00:00.000Z');
const SUB_1 = '0193a000-0000-7000-8000-000000000001';
const SUB_2 = '0193a000-0000-7000-8000-000000000002';
const SUB_3 = '0193a000-0000-7000-8000-000000000003';
const ORDER_1 = '0193a000-0000-7000-8000-000000000010';
const SELLER_1 = '0193a000-0000-7000-8000-000000000020';

function makeLogger(): PaymentLogger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function makeProvider(): PaymentProvider {
  return {
    name: 'fake',
    authorize: vi.fn(),
    getAuthorization: vi.fn(),
    capture: vi.fn(),
    void: vi.fn(),
    refund: vi.fn(),
  };
}

function makePrisma() {
  const subOrderUpdateMany = vi.fn().mockResolvedValue({ count: 0 });
  const subOrderFindMany = vi.fn().mockResolvedValue([]);
  const parcelFindMany = vi.fn().mockResolvedValue([]);
  const txParcelUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
  const authFindMany = vi.fn().mockResolvedValue([]);
  const queryRaw = vi.fn().mockResolvedValue([]);
  const txSubOrderUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
  const txSubOrderFindUnique = vi.fn().mockResolvedValue(null);
  const txSubOrderUpdate = vi.fn().mockResolvedValue({});
  const txAuthUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
  const orderEventCreate = vi.fn().mockResolvedValue({});
  const orderOutboxCreate = vi.fn().mockResolvedValue({});
  const auditEventCreate = vi.fn().mockResolvedValue({});

  const tx: Partial<Prisma.TransactionClient> = {
    $queryRaw: vi.fn().mockResolvedValue([]) as Prisma.TransactionClient['$queryRaw'],
    subOrder: {
      updateMany: txSubOrderUpdateMany,
      updateManyAndReturn: vi
        .fn()
        .mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
          Promise.resolve(where.id.in.map((id) => ({ id }))),
        ),
      findUnique: txSubOrderFindUnique,
      update: txSubOrderUpdate,
      // Another part of the order is still open.
      count: vi.fn().mockResolvedValue(1),
    } as Partial<Prisma.TransactionClient['subOrder']> as Prisma.TransactionClient['subOrder'],
    parcel: {
      updateMany: txParcelUpdateMany,
    } as Partial<Prisma.TransactionClient['parcel']> as Prisma.TransactionClient['parcel'],
    paymentAuthorization: {
      updateMany: txAuthUpdateMany,
    } as Partial<
      Prisma.TransactionClient['paymentAuthorization']
    > as Prisma.TransactionClient['paymentAuthorization'],
    orderEvent: {
      create: orderEventCreate,
    } as Partial<Prisma.TransactionClient['orderEvent']> as Prisma.TransactionClient['orderEvent'],
    orderOutbox: {
      create: orderOutboxCreate,
    } as Partial<
      Prisma.TransactionClient['orderOutbox']
    > as Prisma.TransactionClient['orderOutbox'],
    auditEvent: {
      create: auditEventCreate,
    } as Partial<Prisma.TransactionClient['auditEvent']> as Prisma.TransactionClient['auditEvent'],
    shippingLabel: {
      count: vi.fn().mockResolvedValue(0),
    } as Partial<
      Prisma.TransactionClient['shippingLabel']
    > as Prisma.TransactionClient['shippingLabel'],
  };

  const prisma: Partial<PrismaClient> = {
    subOrder: {
      updateMany: subOrderUpdateMany,
      findMany: subOrderFindMany,
    } as Partial<PrismaClient['subOrder']> as PrismaClient['subOrder'],
    parcel: {
      findMany: parcelFindMany,
    } as Partial<PrismaClient['parcel']> as PrismaClient['parcel'],
    paymentAuthorization: {
      findMany: authFindMany,
    } as Partial<PrismaClient['paymentAuthorization']> as PrismaClient['paymentAuthorization'],
  };
  Object.assign(prisma, {
    $queryRaw: queryRaw,
    $transaction: async <T>(fn: (client: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
      fn(tx as Prisma.TransactionClient),
  });

  return {
    prisma: prisma as PrismaClient,
    subOrderUpdateMany,
    subOrderFindMany,
    parcelFindMany,
    txParcelUpdateMany,
    authFindMany,
    queryRaw,
    txSubOrderFindUnique,
    txSubOrderUpdate,
    txAuthUpdateMany,
    orderOutboxCreate,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  paymentMocks.beginVoid.mockResolvedValue(null);
  paymentMocks.runVoid.mockResolvedValue(undefined);
  paymentMocks.syncOrderStatus.mockResolvedValue(undefined);
  stockMocks.returnCommittedStock.mockResolvedValue([]);
});

describe('parseStartAt', () => {
  it('parses valid ISO timestamps and returns null for empty or invalid values', () => {
    expect(parseStartAt(undefined)).toBeNull();
    expect(parseStartAt('')).toBeNull();
    expect(parseStartAt('not-a-date')).toBeNull();
    expect(parseStartAt('2026-11-20T00:00:00Z')?.toISOString()).toBe('2026-11-20T00:00:00.000Z');
  });
});

describe('sweepOrderDeadlines', () => {
  it('marks late parcels, sends ship-by & hold reminders once, and passes startAt filter', async () => {
    const {
      prisma,
      subOrderUpdateMany,
      subOrderFindMany,
      authFindMany,
      txAuthUpdateMany,
      orderOutboxCreate,
    } = makePrisma();
    subOrderUpdateMany.mockResolvedValueOnce({ count: 2 });
    // 1: dayBefore, 2: dayOf, 3: expiringAuth subs, 4: codSubs
    subOrderFindMany
      .mockResolvedValueOnce([
        { id: SUB_1, orderId: ORDER_1, sellerId: SELLER_1, parcels: [], _count: { parcels: 0 } },
      ])
      .mockResolvedValueOnce([
        { id: SUB_2, orderId: ORDER_1, sellerId: SELLER_1, parcels: [], _count: { parcels: 0 } },
      ])
      .mockResolvedValueOnce([
        { id: SUB_1, orderId: ORDER_1, sellerId: SELLER_1, status: 'confirmed', parcels: [] },
        { id: SUB_2, orderId: ORDER_1, sellerId: SELLER_1, status: 'packed', parcels: [] },
      ])
      .mockResolvedValueOnce([]);

    authFindMany
      .mockResolvedValueOnce([
        {
          id: 'auth-1',
          subOrderId: SUB_1,
          authExpiresAt: new Date(NOW.getTime() + 30 * 3_600_000),
        },
        {
          id: 'auth-2',
          subOrderId: SUB_2,
          authExpiresAt: new Date(NOW.getTime() + 30 * 3_600_000),
        },
      ])
      .mockResolvedValueOnce([]);

    // Simulate second hold reminder already sent by another worker.
    txAuthUpdateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

    const res = await sweepOrderDeadlines({
      prisma,
      provider: makeProvider(),
      logger: makeLogger(),
      startAt: START_AT,
      now: NOW,
    });

    expect(res).toEqual({
      markedLate: 2,
      shipByReminders: 2,
      holdReminders: 1,
      cancelledCard: 0,
      cancelledCod: 0,
      cancelledBoxes: 0,
      refundedParts: 0,
    });
    expect(subOrderUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          commissionMinor: { not: null },
          // plan/55 FR-T8: not while the payment check runs.
          order: { AND: [{ placedAt: { gte: START_AT } }, NOT_HELD] },
        }),
      }),
    );
    expect(orderOutboxCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventType: DomainEvent.SUBORDER_SHIP_BY_REMINDER,
        payload: expect.objectContaining({ subOrderId: SUB_1, kind: 'tomorrow' }),
      }),
    });
    expect(orderOutboxCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventType: DomainEvent.SUBORDER_SHIP_BY_REMINDER,
        payload: expect.objectContaining({ subOrderId: SUB_2, kind: 'today' }),
      }),
    });
    expect(orderOutboxCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventType: DomainEvent.PAYMENT_HOLD_EXPIRING,
        payload: expect.objectContaining({ subOrderId: SUB_1, target: 'seller' }),
      }),
    });
  });

  it('auto-cancels card parcels 12h before hold expiry and COD parcels after 7 days', async () => {
    const {
      prisma,
      subOrderFindMany,
      authFindMany,
      queryRaw,
      txSubOrderFindUnique,
      txSubOrderUpdate,
    } = makePrisma();
    subOrderFindMany
      .mockResolvedValueOnce([]) // dayBefore
      .mockResolvedValueOnce([]) // dayOf
      .mockResolvedValueOnce([{ id: SUB_2 }]); // cod subs

    authFindMany.mockResolvedValueOnce([]); // expiringAuths
    queryRaw.mockResolvedValueOnce([{ id: SUB_1 }, { id: SUB_3 }]); // L1 bounded card subs

    const voidCall = {
      paymentAuthorizationId: 'auth-1',
      amountMinor: 2500,
      currency: 'USD',
      providerRef: 'ref-1',
    };
    paymentMocks.beginVoid.mockResolvedValueOnce(voidCall).mockRejectedValueOnce(new Error('409'));

    txSubOrderFindUnique
      .mockResolvedValueOnce({
        id: SUB_1,
        orderId: ORDER_1,
        sellerId: SELLER_1,
        status: 'packed',
        order: { checkoutSessionId: 'chk-1' },
        lines: [{ offerId: 'off-1' }],
      })
      .mockResolvedValueOnce({
        id: SUB_3,
        orderId: ORDER_1,
        sellerId: SELLER_1,
        status: 'confirmed',
        order: { checkoutSessionId: 'chk-1' },
        lines: [{ offerId: 'off-3' }],
      })
      .mockResolvedValueOnce({
        id: SUB_2,
        orderId: ORDER_1,
        sellerId: SELLER_1,
        status: 'confirmed',
        order: { checkoutSessionId: 'chk-2' },
        lines: [{ offerId: 'off-2' }],
      });

    const logger = makeLogger();
    const res = await sweepOrderDeadlines({
      prisma,
      provider: makeProvider(),
      logger,
      now: NOW,
    });

    expect(res).toEqual({
      markedLate: 0,
      shipByReminders: 0,
      holdReminders: 0,
      cancelledCard: 1,
      cancelledCod: 1,
      cancelledBoxes: 0,
      refundedParts: 0,
    });
    expect(paymentMocks.runVoid).toHaveBeenCalledTimes(1);
    expect(stockMocks.returnCommittedStock).toHaveBeenCalledTimes(2);
    expect(stockMocks.reverseCampaignUses).toHaveBeenCalledTimes(2);
    expect(paymentMocks.syncOrderStatus).toHaveBeenCalledTimes(2);
    expect(txSubOrderUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: SUB_1 },
        data: expect.objectContaining({
          status: 'cancelled',
          cancelledBy: 'system',
          cancelReason: 'hold_expired',
        }),
      }),
    );
    expect(txSubOrderUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: SUB_2 },
        data: expect.objectContaining({
          status: 'cancelled',
          cancelledBy: 'system',
          cancelReason: 'late',
        }),
      }),
    );
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe('sendOverdueDailyMail', () => {
  it('sends nothing when 0 overdue parcels exist', async () => {
    const { prisma } = makePrisma();
    const add = vi.fn().mockResolvedValue(undefined);
    const res = await sendOverdueDailyMail({
      prisma,
      reader: { orderAdmins: async () => [{ accountId: 'a1', email: 'admin@x.test' }] },
      mailQueue: { add },
      links: { adminDeliveries: () => 'https://admin.test/base/deliveries' },
      logger: makeLogger(),
      now: NOW,
    });

    expect(res).toEqual({ overdueCount: 0, emailsEnqueued: 0 });
    expect(add).not.toHaveBeenCalled();
  });

  it('enqueues one deduplicated email per admin when overdue parcels exist', async () => {
    const { prisma, parcelFindMany } = makePrisma();
    parcelFindMany.mockResolvedValueOnce([
      {
        parcelCode: '1234-5678',
        pickedUpAt: new Date('2026-11-20T09:00:00.000Z'),
        subOrder: { sellerNameSnapshot: 'Acme', order: { orderNumber: 'SN-101' } },
      },
    ]);
    const add = vi.fn().mockResolvedValue(undefined);

    const res = await sendOverdueDailyMail({
      prisma,
      reader: {
        orderAdmins: async () => [
          { accountId: 'a1', email: 'admin1@x.test' },
          { accountId: 'a2', email: 'admin2@x.test' },
        ],
      },
      mailQueue: { add },
      links: { adminDeliveries: () => 'https://admin.test/base/deliveries' },
      logger: makeLogger(),
      now: NOW,
    });

    expect(res).toEqual({ overdueCount: 1, emailsEnqueued: 2 });
    expect(add).toHaveBeenCalledTimes(2);
    expect(add.mock.calls[0]?.[1]).toMatchObject({
      to: 'admin1@x.test',
      subject: 'Daily overdue deliveries: 1 parcel',
    });
    expect(String(add.mock.calls[0]?.[1]?.text)).toContain(
      'https://admin.test/base/deliveries?view=overdue&list=all',
    );
    expect(add.mock.calls[0]?.[2]?.jobId).toBe('overdue_daily_2026-11-26_a1');
    expect(add.mock.calls[1]?.[2]?.jobId).toBe('overdue_daily_2026-11-26_a2');
  });
});

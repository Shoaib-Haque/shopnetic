import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { NotificationsService } from './notifications.service.js';

const ACC = '0193a000-0000-7000-8000-000000000001';
const N1 = '0193a000-0000-7000-8000-000000000011';
const N2 = '0193a000-0000-7000-8000-000000000012';
const ORD = '0193a000-0000-7000-8000-000000000021';

function makePrisma() {
  const findMany = vi.fn().mockResolvedValue([]);
  const count = vi.fn().mockResolvedValue(0);
  const updateMany = vi.fn().mockResolvedValue({ count: 0 });
  const prisma: Partial<PrismaService> = {
    notification: {
      findMany,
      count,
      updateMany,
    } as Partial<PrismaService['notification']> as PrismaService['notification'],
  };
  return { prisma: prisma as PrismaService, findMany, count, updateMany };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('NotificationsService', () => {
  it('lists notifications with cursor pagination and unread count', async () => {
    const { prisma, findMany, count } = makePrisma();
    const svc = new NotificationsService(prisma);
    const now = new Date('2026-11-26T10:00:00.000Z');
    findMany.mockResolvedValueOnce([
      {
        id: N2,
        accountId: ACC,
        eventId: 'e2',
        type: 'buyer.parcel_delivered',
        payload: { orderId: ORD, orderNumber: 'SN-2' },
        readAt: null,
        createdAt: now,
      },
      {
        id: N1,
        accountId: ACC,
        eventId: 'e1',
        type: 'buyer.order_confirmed',
        payload: { orderId: ORD, orderNumber: 'SN-1' },
        readAt: now,
        createdAt: now,
      },
    ]);
    count.mockResolvedValueOnce(1);

    const res = await svc.list(ACC, { limit: 1 });
    expect(res.data).toHaveLength(1);
    expect(res.data[0]?.id).toBe(N2);
    expect(res.meta).toEqual({ nextCursor: N2, unreadCount: 1 });
  });

  it('returns unreadCount and marks selected or all notifications read', async () => {
    const { prisma, count, updateMany } = makePrisma();
    const svc = new NotificationsService(prisma);

    count.mockResolvedValueOnce(5);
    expect(await svc.unreadCount(ACC)).toEqual({ unreadCount: 5 });

    updateMany.mockResolvedValueOnce({ count: 1 });
    count.mockResolvedValueOnce(4);
    expect(await svc.markRead(ACC, { ids: [N1] })).toEqual({ updated: 1, unreadCount: 4 });
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ accountId: ACC, readAt: null, id: { in: [N1] } }),
      }),
    );

    updateMany.mockResolvedValueOnce({ count: 4 });
    count.mockResolvedValueOnce(0);
    expect(await svc.markRead(ACC, { all: true })).toEqual({ updated: 4, unreadCount: 0 });
  });

  it('keeps the shop bell and the buyer bell apart (plan/53 SD-T45)', async () => {
    const { prisma, findMany, count, updateMany } = makePrisma();
    const svc = new NotificationsService(prisma);
    const shopOnly = expect.objectContaining({
      where: expect.objectContaining({ type: { startsWith: 'seller.' } }),
    });
    await svc.list(ACC, { limit: 20, audience: 'seller' });
    await svc.unreadCount(ACC, 'seller');
    await svc.markRead(ACC, { all: true, audience: 'seller' });
    expect(findMany).toHaveBeenCalledWith(shopOnly);
    expect(updateMany).toHaveBeenCalledWith(shopOnly);
    expect(count).toHaveBeenCalledTimes(3);
    for (const [arg] of count.mock.calls) expect(arg).toEqual(shopOnly);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { sweepCheckoutHolds, type CheckoutHoldPrismaClient } from './checkout-hold-sweeper.js';

describe('sweepCheckoutHolds', () => {
  it('releases expired held reservations and expires stale open sessions', async () => {
    const executeRawMock = vi.fn().mockResolvedValue(1);
    const updateReservationMock = vi.fn().mockResolvedValue({});
    const updateSessionMock = vi.fn().mockResolvedValue({ count: 2 });

    const mockPrisma: CheckoutHoldPrismaClient = {
      stockReservation: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'res-1', stockId: 'stock-1', qty: 2 },
          { id: 'res-2', stockId: 'stock-2', qty: 1 },
        ]),
        update: updateReservationMock,
      },
      checkoutSession: {
        updateMany: updateSessionMock,
      },
      $executeRaw: executeRawMock,
    };

    const res = await sweepCheckoutHolds({
      prisma: mockPrisma,
      now: new Date('2026-11-19T10:00:00Z'),
    });

    expect(res.releasedReservations).toBe(2);
    expect(res.expiredSessions).toBe(2);

    expect(executeRawMock).toHaveBeenCalledTimes(2);
    expect(updateReservationMock).toHaveBeenCalledTimes(2);
    expect(updateSessionMock).toHaveBeenCalledWith({
      where: {
        status: 'open',
        expiresAt: { lt: new Date('2026-11-19T10:00:00Z') },
      },
      data: {
        status: 'expired',
      },
    });
  });

  it('handles empty sweeps without errors', async () => {
    const mockPrisma: CheckoutHoldPrismaClient = {
      stockReservation: {
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn(),
      },
      checkoutSession: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      $executeRaw: vi.fn(),
    };

    const res = await sweepCheckoutHolds({
      prisma: mockPrisma,
    });

    expect(res.releasedReservations).toBe(0);
    expect(res.expiredSessions).toBe(0);
  });
});

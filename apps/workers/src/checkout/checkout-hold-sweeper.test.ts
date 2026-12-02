import { describe, expect, it, vi } from 'vitest';
import { FakePaymentProvider, createPaymentProvider } from '@shopnetic/payments';
import { sweepCheckoutHolds, type CheckoutHoldPrismaClient } from './checkout-hold-sweeper.js';

describe('sweepCheckoutHolds', () => {
  it('releases expired held reservations and expires stale open sessions', async () => {
    const queryRawMock = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'stock-1' }])
      .mockResolvedValueOnce([{ id: 'stock-2' }]);
    const updateSessionMock = vi.fn().mockResolvedValue({ count: 2 });
    const createOutboxMock = vi.fn().mockResolvedValue({});

    const mockPrisma: CheckoutHoldPrismaClient = {
      stockReservation: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'res-1', stockId: 'stock-1', offerId: 'offer-1', qty: 2 },
          { id: 'res-2', stockId: 'stock-2', offerId: 'offer-2', qty: 1 },
        ]),
      },
      checkoutSession: {
        updateMany: updateSessionMock,
      },
      inventoryOutbox: {
        create: createOutboxMock,
      },
      $queryRaw: queryRawMock,
    };

    const res = await sweepCheckoutHolds({
      prisma: mockPrisma,
      now: new Date('2026-11-19T10:00:00Z'),
    });

    expect(res.releasedReservations).toBe(2);
    expect(res.expiredSessions).toBe(2);
    expect(createOutboxMock).toHaveBeenCalledTimes(2);
    expect(createOutboxMock).toHaveBeenNthCalledWith(1, {
      data: {
        aggregateType: 'stock',
        aggregateId: 'stock-1',
        eventType: 'stock.updated',
        payload: { stockId: 'stock-1', offerId: 'offer-1', reason: 'checkout_hold_released' },
      },
    });

    expect(queryRawMock).toHaveBeenCalledTimes(2);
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

  it('skips stock decrement if reservation status was already committed by place order', async () => {
    // queryRaw returns empty array because status was no longer 'held'
    const queryRawMock = vi.fn().mockResolvedValue([]);
    const updateSessionMock = vi.fn().mockResolvedValue({ count: 0 });

    const mockPrisma: CheckoutHoldPrismaClient = {
      stockReservation: {
        findMany: vi.fn().mockResolvedValue([{ id: 'res-1', stockId: 'stock-1', qty: 2 }]),
      },
      checkoutSession: {
        updateMany: updateSessionMock,
      },
      $queryRaw: queryRawMock,
    };

    const res = await sweepCheckoutHolds({
      prisma: mockPrisma,
    });

    expect(res.releasedReservations).toBe(0);
  });

  it('handles empty sweeps without errors', async () => {
    const mockPrisma: CheckoutHoldPrismaClient = {
      stockReservation: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      checkoutSession: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRaw: vi.fn(),
    };

    const res = await sweepCheckoutHolds({
      prisma: mockPrisma,
    });

    expect(res.releasedReservations).toBe(0);
    expect(res.expiredSessions).toBe(0);
  });

  it('voids open checkout_authorization rows for expired/abandoned sessions (SP-T11)', async () => {
    const registry = createPaymentProvider('fake', { nodeEnv: 'test' });
    const fake = registry.for('fake') as FakePaymentProvider;
    const authUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const mockPrisma: CheckoutHoldPrismaClient = {
      stockReservation: { findMany: vi.fn().mockResolvedValue([]) },
      checkoutSession: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findMany: vi.fn().mockResolvedValue([{ id: 'sess_expired' }]),
      },
      checkoutAuthorization: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'ca_1',
            sessionId: 'sess_expired',
            provider: 'fake',
            providerRef: 'fake_auth_abandoned',
            status: 'authorized',
          },
          {
            id: 'ca_2',
            sessionId: 'sess_still_open',
            provider: 'fake',
            providerRef: 'fake_auth_live',
            status: 'authorized',
          },
        ]),
        updateMany: authUpdateMany,
      },
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRaw: vi.fn(),
    };

    const res = await sweepCheckoutHolds({
      prisma: mockPrisma,
      paymentProviders: registry,
    });

    expect(res.cancelledHolds).toBe(1);
    expect(fake.voidedRefs.has('fake_auth_abandoned')).toBe(true);
    expect(fake.voidedRefs.has('fake_auth_live')).toBe(false);
    expect(authUpdateMany).toHaveBeenCalledWith({
      where: { id: 'ca_1', status: 'authorized' },
      data: { status: 'cancelled' },
    });
  });
});

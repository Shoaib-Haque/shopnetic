import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@shopnetic/db';
import type { PaymentContext } from '@shopnetic/payments';
import { sweepDisputeSla } from './dispute-sla-sweeper.js';

vi.mock('@shopnetic/payments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shopnetic/payments')>();
  return {
    ...actual,
    beginRefund: vi.fn().mockResolvedValue({ kind: 'full', subOrderId: 'sub-1' }),
    runRefund: vi.fn().mockResolvedValue(undefined),
  };
});

describe('sweepDisputeSla', () => {
  it('auto-refunds overdue seller_response_pending disputes', async () => {
    const now = new Date('2026-11-26T12:00:00Z');
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      disputeCase: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'disp-1',
          caseNumber: 'DISP-2026-AAAAAA',
          orderId: 'order-1',
          subOrderId: 'sub-1',
          buyerAccountId: 'buyer-1',
          status: 'seller_response_pending',
          sellerDeadlineAt: new Date('2026-11-26T10:00:00Z'),
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      disputeMessage: { create: vi.fn().mockResolvedValue({}) },
      reviewOutbox: { create: vi.fn().mockResolvedValue({}) },
      order: { findUnique: vi.fn().mockResolvedValue({ paymentMethodType: 'card' }) },
      subOrder: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      paymentAuthorization: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    const prisma = {
      disputeCase: { findMany: vi.fn().mockResolvedValue([{ id: 'disp-1' }]) },
      $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as object as PrismaClient;

    const payment = {
      prisma,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    } as object as PaymentContext;
    const res = await sweepDisputeSla({
      prisma,
      payment,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      now,
    });

    expect(res).toEqual({ autoRefunded: 1, escalated: 0, skipped: 0 });
    expect(tx.disputeCase.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'resolved_refund' }),
      }),
    );
  });

  it('plan/47 RT5: never auto-refunds an escalated return case (staff decide)', async () => {
    const now = new Date('2026-11-26T12:00:00Z');
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      disputeCase: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'disp-2',
          caseNumber: 'DISP-2026-BBBBBB',
          orderId: 'order-2',
          subOrderId: 'sub-2',
          buyerAccountId: 'buyer-2',
          claimReason: 'return_rejected',
          status: 'seller_response_pending',
          sellerDeadlineAt: new Date('2026-11-23T10:00:00Z'),
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      disputeMessage: { create: vi.fn().mockResolvedValue({}) },
      reviewOutbox: { create: vi.fn().mockResolvedValue({}) },
      order: { findUnique: vi.fn().mockResolvedValue({ paymentMethodType: 'card' }) },
      subOrder: { findUnique: vi.fn().mockResolvedValue(null) },
      paymentAuthorization: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    const findMany = vi.fn().mockResolvedValue([{ id: 'disp-2' }]);
    const prisma = {
      disputeCase: { findMany },
      $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as object as PrismaClient;
    const payment = {
      prisma,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    } as object as PaymentContext;

    const res = await sweepDisputeSla({
      prisma,
      payment,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      now,
    });

    // Mutation proof (c): apply the 72 h SLA to return cases and these fail.
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ claimReason: { not: 'return_rejected' } }),
      }),
    );
    expect(res.autoRefunded).toBe(0);
    expect(tx.disputeCase.update).not.toHaveBeenCalled();
  });
});

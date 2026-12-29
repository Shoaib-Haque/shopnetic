import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma, PrismaClient } from '@shopnetic/db';
import { REALTIME_NOTIFICATION_CHANNEL } from '@shopnetic/contracts';

const ledgerMocks = vi.hoisted(() => ({
  postJournal: vi.fn(),
  releaseJournal: vi.fn(),
  escrowTakenByReturns: vi.fn(),
  holdReserveOnRelease: vi.fn(),
}));

vi.mock('@shopnetic/payments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shopnetic/payments')>();
  return {
    ...actual,
    postJournal: ledgerMocks.postJournal,
    // The sweeper calls the return-aware release; the tests drive it through `releaseJournal`.
    releaseJournalAfterReturns: ledgerMocks.releaseJournal,
    escrowTakenByReturns: ledgerMocks.escrowTakenByReturns,
    holdReserveOnRelease: ledgerMocks.holdReserveOnRelease,
  };
});

import { sweepEscrowRelease } from './escrow-release-sweeper.js';

const NOW = new Date('2026-11-26T12:00:00.000Z');
const OLD_DELIVERED = new Date('2026-11-18T12:00:00.000Z');
const SUB_1 = '0193a000-0000-7000-8000-000000000001';
const SUB_2 = '0193a000-0000-7000-8000-000000000002';
const ORD_1 = '0193a000-0000-7000-8000-000000000010';
const SELLER_1 = '0193a000-0000-7000-8000-000000000020';
const ACC_1 = '0193a000-0000-7000-8000-000000000030';
const MEMBER_1 = '0193a000-0000-7000-8000-0000000000e1';

beforeEach(() => {
  vi.clearAllMocks();
  ledgerMocks.escrowTakenByReturns.mockResolvedValue(0n);
});

describe('sweepEscrowRelease', () => {
  it('releases eligible delivered parcels, creates seller notification, publishes to Redis, and skips un-handed-in COD', async () => {
    const queryRaw = vi.fn().mockResolvedValueOnce([{ id: SUB_1 }, { id: SUB_2 }]);
    const txSubFind = vi
      .fn()
      .mockResolvedValueOnce({
        id: SUB_1,
        orderId: ORD_1,
        sellerId: SELLER_1,
        status: 'delivered',
        deliveredAt: OLD_DELIVERED,
        itemsSubtotalMinor: 2000n,
        platformDiscountMinor: 0n,
        sellerDiscountMinor: 0n,
        shippingMinor: 500n,
        taxMinor: 200n,
        totalMinor: 2700n,
        walletPaidMinor: 0n,
        commissionMinor: 200n,
        order: { orderNumber: 'SN-1', currency: 'USD', paymentMethodType: 'card' },
      })
      .mockResolvedValueOnce({
        id: SUB_2,
        orderId: ORD_1,
        sellerId: SELLER_1,
        status: 'delivered',
        deliveredAt: OLD_DELIVERED,
        itemsSubtotalMinor: 2000n,
        platformDiscountMinor: 0n,
        sellerDiscountMinor: 0n,
        shippingMinor: 500n,
        taxMinor: 200n,
        totalMinor: 2700n,
        walletPaidMinor: 0n,
        commissionMinor: 200n,
        order: { orderNumber: 'SN-2', currency: 'USD', paymentMethodType: 'cod' },
      });

    const txCashFind = vi.fn().mockResolvedValue({ handinId: null });
    const txSellerFind = vi.fn().mockResolvedValue({ accountId: ACC_1 });
    const txNotifFindFirst = vi.fn().mockResolvedValue(null);
    const txNotifCreate = vi.fn().mockResolvedValue({
      id: '0193a000-0000-7000-8000-000000000099',
      createdAt: NOW,
    });
    const txNotifCount = vi.fn().mockResolvedValue(2);

    const txMemberFind = vi.fn().mockResolvedValue([
      {
        accountId: MEMBER_1,
        sellerId: SELLER_1,
        permissions: ['seller:finance:read'],
        seller: { status: 'approved' },
      },
    ]);
    const tx: Partial<Prisma.TransactionClient> = {
      $queryRaw: vi.fn().mockResolvedValue([]) as Prisma.TransactionClient['$queryRaw'],
      subOrder: { findUnique: txSubFind } as Partial<
        Prisma.TransactionClient['subOrder']
      > as Prisma.TransactionClient['subOrder'],
      cashCollection: { findUnique: txCashFind } as Partial<
        Prisma.TransactionClient['cashCollection']
      > as Prisma.TransactionClient['cashCollection'],
      sellerMember: { findMany: txMemberFind } as Partial<
        Prisma.TransactionClient['sellerMember']
      > as Prisma.TransactionClient['sellerMember'],
      account: { findMany: vi.fn().mockResolvedValue([{ id: MEMBER_1 }]) } as Partial<
        Prisma.TransactionClient['account']
      > as Prisma.TransactionClient['account'],
      seller: { findUnique: txSellerFind } as Partial<
        Prisma.TransactionClient['seller']
      > as Prisma.TransactionClient['seller'],
      notification: {
        findFirst: txNotifFindFirst,
        create: txNotifCreate,
        count: txNotifCount,
      } as Partial<
        Prisma.TransactionClient['notification']
      > as Prisma.TransactionClient['notification'],
    };

    const prisma: Partial<PrismaClient> = {
      $queryRaw: queryRaw as PrismaClient['$queryRaw'],
    };
    Object.assign(prisma, {
      $transaction: async <T>(fn: (client: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
        fn(tx as Prisma.TransactionClient),
    });

    ledgerMocks.releaseJournal.mockReturnValue({
      type: 'release',
      refType: 'sub_order',
      refId: SUB_1,
      lines: [
        { account: { code: `escrow:${SELLER_1}` }, debitMinor: 1799n, creditMinor: 0n },
        { account: { code: `seller_available:${SELLER_1}` }, debitMinor: 0n, creditMinor: 1799n },
      ],
    });
    ledgerMocks.postJournal.mockResolvedValue({ journalId: 'j1', created: true });
    ledgerMocks.holdReserveOnRelease.mockResolvedValue(null);

    const publish = vi.fn().mockResolvedValue(1);
    const res = await sweepEscrowRelease({
      prisma: prisma as PrismaClient,
      redisPub: { publish },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      now: NOW,
    });

    expect(res).toEqual({ released: 1, skipped: 1 });
    // plan/45 PO-T3: the reserve hook gets what reached seller_available, in the same tx.
    expect(ledgerMocks.holdReserveOnRelease).toHaveBeenCalledTimes(1);
    expect(ledgerMocks.holdReserveOnRelease).toHaveBeenCalledWith(tx, {
      sellerId: SELLER_1,
      subOrderId: SUB_1,
      releasedMinor: 1799n,
      now: NOW,
    });
    expect(txNotifCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        accountId: ACC_1,
        eventId: `escrow_release:${SUB_1}`,
        type: 'seller.escrow_released',
        payload: expect.objectContaining({ orderNumber: 'SN-1', amountMinor: 1799 }), // the journal's amount (RV-73)
      }),
    });
    // plan/53 SD-T45: a member with the finance tick gets the bell row too.
    expect(txNotifCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ accountId: MEMBER_1, type: 'seller.escrow_released' }),
    });
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledWith(
      REALTIME_NOTIFICATION_CHANNEL,
      expect.stringContaining('"seller.escrow_released"'),
    );
  });

  it('still releases the money once when a notification already existed (no P2002 tx abort)', async () => {
    const queryRaw = vi.fn().mockResolvedValue([{ id: SUB_1 }]);
    const txSubFind = vi.fn().mockResolvedValue({
      id: SUB_1,
      orderId: 'o1',
      sellerId: SELLER_1,
      status: 'delivered',
      deliveredAt: new Date(NOW.getTime() - 8 * 86_400_000),
      itemsSubtotalMinor: 2000n,
      platformDiscountMinor: 0n,
      sellerDiscountMinor: 0n,
      shippingMinor: 500n,
      taxMinor: 200n,
      totalMinor: 2700n,
      commissionMinor: 200n,
      order: { orderNumber: 'SN-1', currency: 'USD', paymentMethodType: 'card' },
    });
    const txNotifFindFirst = vi.fn().mockResolvedValue({ id: 'existing-notif' });
    const txNotifCreate = vi.fn();

    const tx: Partial<Prisma.TransactionClient> = {
      $queryRaw: vi.fn().mockResolvedValue([]) as Prisma.TransactionClient['$queryRaw'],
      subOrder: { findUnique: txSubFind } as Partial<
        Prisma.TransactionClient['subOrder']
      > as Prisma.TransactionClient['subOrder'],
      sellerMember: { findMany: vi.fn().mockResolvedValue([]) } as Partial<
        Prisma.TransactionClient['sellerMember']
      > as Prisma.TransactionClient['sellerMember'],
      seller: { findUnique: vi.fn().mockResolvedValue({ accountId: ACC_1 }) } as Partial<
        Prisma.TransactionClient['seller']
      > as Prisma.TransactionClient['seller'],
      notification: {
        findFirst: txNotifFindFirst,
        create: txNotifCreate,
      } as Partial<
        Prisma.TransactionClient['notification']
      > as Prisma.TransactionClient['notification'],
    };
    const prisma: Partial<PrismaClient> = {
      $queryRaw: queryRaw as PrismaClient['$queryRaw'],
    };
    Object.assign(prisma, {
      $transaction: async <T>(fn: (client: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
        fn(tx as Prisma.TransactionClient),
    });

    ledgerMocks.releaseJournal.mockReturnValue({
      type: 'release',
      refType: 'sub_order',
      refId: SUB_1,
      lines: [],
    });
    ledgerMocks.postJournal.mockResolvedValue({ journalId: 'j1', created: true });
    ledgerMocks.holdReserveOnRelease.mockResolvedValue(null);

    const res = await sweepEscrowRelease({
      prisma: prisma as PrismaClient,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      now: NOW,
    });

    expect(res).toEqual({ released: 1, skipped: 0 });
    expect(txNotifCreate).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '@shopnetic/auth';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LedgerReadService } from './ledger-read.service.js';

const accountBalanceMock = vi.hoisted(() => vi.fn());

vi.mock('@shopnetic/payments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shopnetic/payments')>();
  return {
    ...actual,
    accountBalance: accountBalanceMock,
  };
});

const SELLER_ID = '0193a000-0000-7000-8000-000000000010';
const ACC_ID = '0193a000-0000-7000-8000-000000000001';
const SUB_ID = '0193a000-0000-7000-8000-000000000020';

const actor: Actor = {
  accountId: ACC_ID,
  plane: 'marketplace',
  grants: [],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('LedgerReadService', () => {
  it('computes sellerBalance and paginates sellerEntries with orderNumber', async () => {
    const prisma: Partial<PrismaService> = {
      seller: {
        findFirst: vi.fn().mockResolvedValue({ id: SELLER_ID }),
      } as Partial<PrismaService['seller']> as PrismaService['seller'],
      ledgerAccount: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'la-1', code: `escrow:${SELLER_ID}` },
          { id: 'la-2', code: `seller_available:${SELLER_ID}` },
        ]),
      } as Partial<PrismaService['ledgerAccount']> as PrismaService['ledgerAccount'],
      ledgerEntry: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: '0193a000-0000-7000-8000-000000000091',
            journalId: '0193a000-0000-7000-8000-000000000081',
            debitMinor: 0n,
            creditMinor: 1800n,
            createdAt: new Date('2026-11-26T10:00:00Z'),
            account: { code: `seller_available:${SELLER_ID}` },
            journal: {
              type: 'release',
              refType: 'sub_order',
              refId: SUB_ID,
              currency: 'USD',
              description: null,
            },
          },
        ]),
      } as Partial<PrismaService['ledgerEntry']> as PrismaService['ledgerEntry'],
      subOrder: {
        findMany: vi.fn().mockResolvedValue([{ id: SUB_ID, order: { orderNumber: 'SN-1' } }]),
      } as Partial<PrismaService['subOrder']> as PrismaService['subOrder'],
    };

    accountBalanceMock
      .mockResolvedValueOnce({ debitMinor: 1800n, creditMinor: 3600n })
      .mockResolvedValueOnce({ debitMinor: 0n, creditMinor: 1800n });

    const svc = new LedgerReadService(prisma as PrismaService);
    const summary = await svc.sellerBalance(actor);
    expect(summary).toEqual({
      currency: 'USD',
      pendingMinor: 1800,
      availableMinor: 1800,
      totalMinor: 3600,
    });

    const entries = await svc.sellerEntries(actor, { bucket: 'all', limit: 20 });
    expect(entries.data).toHaveLength(1);
    expect(entries.data[0]).toMatchObject({
      journalType: 'release',
      bucket: 'available',
      orderNumber: 'SN-1',
      netMinor: 1800,
    });
  });

  it('computes adminLedger account balances and journals', async () => {
    const prisma: Partial<PrismaService> = {
      ledgerAccount: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'a1',
            code: 'gateway_clearing',
            type: 'asset',
            ownerType: 'platform',
            ownerId: null,
          },
          {
            id: 'a2',
            code: 'commission_revenue',
            type: 'revenue',
            ownerType: 'platform',
            ownerId: null,
          },
          {
            id: 'a3',
            code: 'promotion_expense',
            type: 'expense',
            ownerType: 'platform',
            ownerId: null,
          },
        ]),
      } as Partial<PrismaService['ledgerAccount']> as PrismaService['ledgerAccount'],
      ledgerEntry: {
        groupBy: vi.fn().mockResolvedValue([
          { accountId: 'a1', _sum: { debitMinor: 2000n, creditMinor: 0n } },
          { accountId: 'a2', _sum: { debitMinor: 0n, creditMinor: 200n } },
          { accountId: 'a3', _sum: { debitMinor: 1605n, creditMinor: 100n } },
        ]),
      } as Partial<PrismaService['ledgerEntry']> as PrismaService['ledgerEntry'],
      ledgerJournal: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'j1',
            type: 'commission',
            refType: 'sub_order',
            refId: SUB_ID,
            currency: 'USD',
            description: null,
            createdAt: new Date('2026-11-26T10:00:00Z'),
            entries: [
              {
                id: 'e1',
                debitMinor: 200n,
                creditMinor: 0n,
                account: { code: `escrow:${SELLER_ID}`, type: 'liability' },
              },
              {
                id: 'e2',
                debitMinor: 0n,
                creditMinor: 200n,
                account: { code: 'commission_revenue', type: 'revenue' },
              },
            ],
          },
        ]),
      } as Partial<PrismaService['ledgerJournal']> as PrismaService['ledgerJournal'],
    };

    const svc = new LedgerReadService(prisma as PrismaService);
    const res = await svc.adminLedger({ limit: 25 });
    expect(res.data.accounts[0]?.balanceMinor).toBe(2000);
    expect(res.data.accounts[0]?.label).toBe('Gateway clearing');
    expect(res.data.accounts[1]?.balanceMinor).toBe(200);
    expect(res.data.accounts[1]?.label).toBe('Commission revenue');
    // Expenses are debit-normal: spent promotion money shows as a positive amount.
    expect(res.data.accounts[2]?.balanceMinor).toBe(1505);
    expect(res.data.journals).toHaveLength(1);
    expect(res.data.journals[0]?.refLabel).toBe('Order (deleted)');
    expect(res.data.journals[0]?.entries[0]?.accountLabel).toBe('Escrow: (deleted)');
  });

  it('resolves seller shop name, staff email, order+parcel, and hand-in date without raw UUIDs', async () => {
    const STAFF_ID = '00000000-0000-4000-8000-000000000077';
    const HANDIN_ID = '00000000-0000-4000-8000-000000000088';
    const prisma: Partial<PrismaService> = {
      ledgerAccount: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'la-1',
            code: `escrow:${SELLER_ID}`,
            type: 'liability',
            ownerType: 'seller',
            ownerId: SELLER_ID,
          },
          {
            id: 'la-2',
            code: `cash_with_staff:${STAFF_ID}`,
            type: 'asset',
            ownerType: 'staff',
            ownerId: STAFF_ID,
          },
        ]),
      } as Partial<PrismaService['ledgerAccount']> as PrismaService['ledgerAccount'],
      ledgerEntry: {
        groupBy: vi.fn().mockResolvedValue([]),
      } as Partial<PrismaService['ledgerEntry']> as PrismaService['ledgerEntry'],
      ledgerJournal: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'j1',
            type: 'sale',
            refType: 'sub_order',
            refId: SUB_ID,
            currency: 'USD',
            description: null,
            createdAt: new Date('2026-11-26T10:00:00Z'),
            entries: [
              {
                id: 'e1',
                debitMinor: 0n,
                creditMinor: 1000n,
                account: { code: `escrow:${SELLER_ID}`, type: 'liability' },
              },
            ],
          },
          {
            id: 'j2',
            type: 'cash_handin',
            refType: 'cash_handin',
            refId: HANDIN_ID,
            currency: 'USD',
            description: null,
            createdAt: new Date('2026-11-26T11:00:00Z'),
            entries: [
              {
                id: 'e2',
                debitMinor: 0n,
                creditMinor: 1000n,
                account: { code: `cash_with_staff:${STAFF_ID}`, type: 'asset' },
              },
            ],
          },
        ]),
      } as Partial<PrismaService['ledgerJournal']> as PrismaService['ledgerJournal'],
      seller: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: SELLER_ID,
            legalName: 'Acme LLC',
            deletedAt: null,
            shop: { displayName: 'Acme Gadgets' },
          },
        ]),
      } as Partial<PrismaService['seller']> as PrismaService['seller'],
      account: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: STAFF_ID, email: 'courier@shopnetic.test', deletedAt: null }]),
      } as Partial<PrismaService['account']> as PrismaService['account'],
      subOrder: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: SUB_ID, order: { orderNumber: 'SN-555' }, parcels: [{ parcelCode: 'PCL-55' }] },
          ]),
      } as Partial<PrismaService['subOrder']> as PrismaService['subOrder'],
      cashHandin: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: HANDIN_ID, createdAt: new Date('2026-11-26T11:00:00Z') }]),
      } as Partial<PrismaService['cashHandin']> as PrismaService['cashHandin'],
    };

    const svc = new LedgerReadService(prisma as PrismaService);
    const res = await svc.adminLedger({ limit: 25 });
    expect(res.data.accounts[0]?.label).toBe('Escrow: Acme Gadgets');
    expect(res.data.accounts[1]?.label).toBe('Cash with staff: courier@shopnetic.test');
    expect(res.data.journals[0]?.refLabel).toBe('Order #SN-555 (PCL-55)');
    expect(res.data.journals[1]?.refLabel).toBe('Hand-in 2026-11-26');
  });
});

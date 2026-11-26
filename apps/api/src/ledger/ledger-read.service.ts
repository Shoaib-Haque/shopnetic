import { Injectable } from '@nestjs/common';
import type { Actor } from '@shopnetic/auth';
import type {
  AdminLedgerAccountSummary,
  AdminLedgerJournal,
  AdminLedgerQuery,
  AdminLedgerResponse,
  SellerBalanceEntriesQuery,
  SellerBalanceEntriesResponse,
  SellerBalanceEntry,
  SellerBalanceSummary,
} from '@shopnetic/contracts';
import { accountBalance } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class LedgerReadService {
  constructor(private readonly prisma: PrismaService) {}

  private async sellerIdOf(actor: Actor): Promise<string> {
    const seller = await this.prisma.seller.findFirst({
      where: { accountId: actor.accountId, deletedAt: null },
      select: { id: true },
    });
    if (!seller) {
      throw new AppError('FORBIDDEN', 403, { detail: 'seller profile required' });
    }
    return seller.id;
  }

  async sellerBalance(actor: Actor): Promise<SellerBalanceSummary> {
    const sellerId = await this.sellerIdOf(actor);
    const [escrow, available] = await Promise.all([
      accountBalance(this.prisma, `escrow:${sellerId}`),
      accountBalance(this.prisma, `seller_available:${sellerId}`),
    ]);
    const pendingMinor = Number(escrow.creditMinor - escrow.debitMinor);
    const availableMinor = Number(available.creditMinor - available.debitMinor);
    return {
      currency: 'USD',
      pendingMinor,
      availableMinor,
      totalMinor: pendingMinor + availableMinor,
    };
  }

  async sellerEntries(
    actor: Actor,
    query: SellerBalanceEntriesQuery,
  ): Promise<SellerBalanceEntriesResponse> {
    const sellerId = await this.sellerIdOf(actor);
    const codes =
      query.bucket === 'escrow'
        ? [`escrow:${sellerId}`]
        : query.bucket === 'available'
          ? [`seller_available:${sellerId}`]
          : [`escrow:${sellerId}`, `seller_available:${sellerId}`];

    const accounts = await this.prisma.ledgerAccount.findMany({
      where: { code: { in: codes } },
      select: { id: true, code: true },
    });
    if (accounts.length === 0) {
      return { data: [], meta: { nextCursor: null } };
    }

    const rows = await this.prisma.ledgerEntry.findMany({
      where: {
        accountId: { in: accounts.map((a) => a.id) },
        ...(query.cursor ? { id: { lt: query.cursor } } : {}),
      },
      include: {
        account: { select: { code: true } },
        journal: true,
      },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });

    const hasMore = rows.length > query.limit;
    const slice = hasMore ? rows.slice(0, query.limit) : rows;
    const subOrderIds = [
      ...new Set(
        slice.filter((r) => r.journal.refType === 'sub_order').map((r) => r.journal.refId),
      ),
    ];
    const orderNumberOf = new Map<string, string>();
    if (subOrderIds.length > 0) {
      const subs = await this.prisma.subOrder.findMany({
        where: { id: { in: subOrderIds } },
        select: { id: true, order: { select: { orderNumber: true } } },
      });
      for (const s of subs) orderNumberOf.set(s.id, s.order.orderNumber);
    }

    const data: SellerBalanceEntry[] = slice.map((r) => {
      const debitMinor = Number(r.debitMinor);
      const creditMinor = Number(r.creditMinor);
      return {
        id: r.id,
        journalId: r.journalId,
        journalType: r.journal.type,
        bucket: r.account.code.startsWith('escrow:') ? 'escrow' : 'available',
        refType: r.journal.refType,
        refId: r.journal.refId,
        orderNumber:
          r.journal.refType === 'sub_order' ? (orderNumberOf.get(r.journal.refId) ?? null) : null,
        debitMinor,
        creditMinor,
        netMinor: creditMinor - debitMinor,
        currency: r.journal.currency,
        description: r.journal.description,
        createdAt: r.createdAt.toISOString(),
      };
    });

    return {
      data,
      meta: { nextCursor: hasMore ? (slice.at(-1)?.id ?? null) : null },
    };
  }

  async adminLedger(query: AdminLedgerQuery): Promise<AdminLedgerResponse> {
    const [rawAccounts, sums, rawJournals] = await Promise.all([
      this.prisma.ledgerAccount.findMany({ orderBy: { code: 'asc' } }),
      this.prisma.ledgerEntry.groupBy({
        by: ['accountId'],
        _sum: { debitMinor: true, creditMinor: true },
      }),
      this.prisma.ledgerJournal.findMany({
        where: {
          ...(query.type ? { type: query.type } : {}),
          ...(query.accountCode
            ? {
                entries: {
                  some: { account: { code: { contains: query.accountCode, mode: 'insensitive' } } },
                },
              }
            : {}),
          ...(query.cursor ? { id: { lt: query.cursor } } : {}),
        },
        include: {
          entries: {
            include: { account: { select: { code: true, type: true } } },
            orderBy: { id: 'asc' },
          },
        },
        orderBy: { id: 'desc' },
        take: query.limit + 1,
      }),
    ]);

    const sumMap = new Map(
      sums.map((s) => [
        s.accountId,
        {
          debitMinor: Number(s._sum.debitMinor ?? 0n),
          creditMinor: Number(s._sum.creditMinor ?? 0n),
        },
      ]),
    );

    const accounts: AdminLedgerAccountSummary[] = rawAccounts.map((a) => {
      const s = sumMap.get(a.id) ?? { debitMinor: 0, creditMinor: 0 };
      const balanceMinor =
        a.type === 'asset' || a.type === 'difference'
          ? s.debitMinor - s.creditMinor
          : s.creditMinor - s.debitMinor;
      return {
        id: a.id,
        code: a.code,
        type: a.type,
        ownerType: a.ownerType,
        ownerId: a.ownerId,
        debitMinor: s.debitMinor,
        creditMinor: s.creditMinor,
        balanceMinor,
      };
    });

    const hasMore = rawJournals.length > query.limit;
    const slice = hasMore ? rawJournals.slice(0, query.limit) : rawJournals;
    const journals: AdminLedgerJournal[] = slice.map((j) => ({
      id: j.id,
      type: j.type,
      refType: j.refType,
      refId: j.refId,
      currency: j.currency,
      description: j.description,
      createdAt: j.createdAt.toISOString(),
      entries: j.entries.map((e) => ({
        id: e.id,
        accountCode: e.account.code,
        accountType: e.account.type,
        debitMinor: Number(e.debitMinor),
        creditMinor: Number(e.creditMinor),
      })),
    }));

    return {
      data: { accounts, journals },
      meta: { nextCursor: hasMore ? (slice.at(-1)?.id ?? null) : null },
    };
  }
}

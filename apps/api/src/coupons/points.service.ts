import { Injectable } from '@nestjs/common';
import {
  POINTS_EXPIRING_WARN_DAYS,
  POINTS_MIN_BALANCE,
  POINTS_STEP,
  type PointsCheckinResult,
  type AdjustPointsInput,
  type AdminPointsBuyerView,
  type PointsEntriesQuery,
  type PointsEntriesResponse,
  type PointsEntryView,
  type PointsLiabilityView,
  type PointsSummaryView,
} from '@shopnetic/contracts';
import type { PointsEntry } from '@shopnetic/db';
import {
  PointsError,
  accountBalance,
  adjustPoints,
  checkIn,
  checkinState,
  ledgerAccounts,
  localDay,
  pointsExpiringSoon,
} from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import type { Prisma } from '@shopnetic/db';
import { PrismaService } from '../prisma/prisma.service.js';

/** C6a buyer points page and admin "Buyer points" (plan/34 LP7, LP8). */
@Injectable()
export class PointsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async balanceOf(
    accountId: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<number> {
    const acc = await db.pointsAccount.findUnique({
      where: { accountId },
      select: { balance: true },
    });
    return acc?.balance ?? 0;
  }

  /** CP-D52: the buyer's time zone from their notification settings, else UTC. */
  async timeZoneOf(accountId: string): Promise<string> {
    const pref = await this.prisma.notificationPreference.findFirst({
      where: { accountId },
      orderBy: { updatedAt: 'desc' },
      select: { timezone: true },
    });
    return pref?.timezone || 'UTC';
  }

  async summary(accountId: string, now: Date = new Date()): Promise<PointsSummaryView> {
    const [balance, tz, expiring] = await Promise.all([
      this.balanceOf(accountId),
      this.timeZoneOf(accountId),
      pointsExpiringSoon(this.prisma, accountId, POINTS_EXPIRING_WARN_DAYS, now),
    ]);
    const checkin = await checkinState(this.prisma, accountId, localDay(now, tz));
    return {
      balance,
      valueMinor: balance,
      minBalance: POINTS_MIN_BALANCE,
      step: POINTS_STEP,
      checkin,
      expiring: expiring
        ? { points: expiring.points, expiresAt: expiring.expiresAt.toISOString() }
        : null,
    };
  }

  /** CI1: once per buyer per day (their date). 409 CHECKIN_DONE on a second try. */
  async checkIn(accountId: string, now: Date = new Date()): Promise<PointsCheckinResult> {
    const today = localDay(now, await this.timeZoneOf(accountId));
    try {
      const r = await this.prisma.$transaction((tx) => checkIn(tx, accountId, today, now));
      return { points: r.points, streakDay: r.streakDay, balance: await this.balanceOf(accountId) };
    } catch (err) {
      if (err instanceof PointsError && err.code === 'CHECKIN_DONE') {
        throw AppError.conflict('CHECKIN_DONE', 'You already checked in today');
      }
      throw err;
    }
  }

  /** Newest first; uuid v7 ids sort by time, so the id is the cursor. */
  async entries(accountId: string, query: PointsEntriesQuery): Promise<PointsEntriesResponse> {
    const rows = await this.prisma.pointsEntry.findMany({
      where: { accountId, ...(query.cursor ? { id: { lt: query.cursor } } : {}) },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const orderIds = [...new Set(page.flatMap((r) => (r.orderId ? [r.orderId] : [])))];
    const orders = orderIds.length
      ? await this.prisma.order.findMany({
          where: { id: { in: orderIds } },
          select: { id: true, orderNumber: true },
        })
      : [];
    const numberOf = new Map(orders.map((o) => [o.id, o.orderNumber]));
    return {
      data: page.map((r) => toEntryView(r, numberOf)),
      meta: { nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null },
    };
  }

  async findBuyer(email: string): Promise<AdminPointsBuyerView> {
    const account = await this.prisma.account.findFirst({
      where: { email, plane: 'marketplace', deletedAt: null },
      select: { id: true, email: true },
    });
    if (!account) throw new AppError('NOT_FOUND', 404, { detail: 'Buyer not found' });
    return {
      accountId: account.id,
      email: account.email,
      balance: await this.balanceOf(account.id),
    };
  }

  async getBuyer(accountId: string): Promise<AdminPointsBuyerView> {
    const account = await this.prisma.account.findFirst({
      where: { id: accountId, plane: 'marketplace' },
      select: { id: true, email: true },
    });
    if (!account) throw new AppError('NOT_FOUND', 404, { detail: 'Buyer not found' });
    return {
      accountId: account.id,
      email: account.email,
      balance: await this.balanceOf(account.id),
    };
  }

  /** LP8: audited; a removal never takes more than the balance. */
  async adjust(
    staffAccountId: string,
    accountId: string,
    input: AdjustPointsInput,
    meta: RequestMeta,
  ): Promise<AdminPointsBuyerView> {
    const buyer = await this.getBuyer(accountId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const entryId = await adjustPoints(tx, {
          accountId,
          points: input.points,
          staffAccountId,
          reason: input.reason,
        });
        const balance = await this.balanceOf(accountId, tx);
        await this.audit.record(
          {
            actorAccountId: staffAccountId,
            action: 'points.adjusted',
            targetType: 'account',
            targetId: accountId,
            reason: input.reason,
            // From the row this transaction holds, not from a read before it.
            before: { balance: balance - input.points },
            after: { balance, points: input.points, entryId },
            ...(meta.ip ? { ip: meta.ip } : {}),
            ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
          },
          tx,
        );
        return { ...buyer, balance };
      });
    } catch (err) {
      if (err instanceof PointsError) {
        throw new AppError('POINTS_INSUFFICIENT', 422, {
          detail: 'The buyer does not have that many points',
          extra: { balance: buyer.balance },
        });
      }
      throw err;
    }
  }

  /** Ledger page: points owed to buyers. */
  async liability(): Promise<PointsLiabilityView> {
    const [sum, ledger] = await Promise.all([
      this.prisma.pointsAccount.aggregate({ _sum: { balance: true } }),
      accountBalance(this.prisma, ledgerAccounts.pointsLiability.code),
    ]);
    return {
      owedPoints: sum._sum.balance ?? 0,
      ledgerMinor: Number(ledger.creditMinor - ledger.debitMinor),
    };
  }
}

function toEntryView(r: PointsEntry, numberOf: ReadonlyMap<string, string>): PointsEntryView {
  return {
    id: r.id,
    kind: r.kind,
    points: r.points,
    orderId: r.orderId,
    orderNumber: r.orderId ? (numberOf.get(r.orderId) ?? null) : null,
    reason: r.reason,
    expiresAt: r.expiresAt?.toISOString() ?? null,
    remaining: r.remaining,
    createdAt: r.createdAt.toISOString(),
  };
}

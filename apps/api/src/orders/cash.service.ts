import { Injectable } from '@nestjs/common';
import type { CashHandin } from '@shopnetic/db';
import type { Actor } from '@shopnetic/auth';
import {
  CASH_PARCELS_MAX,
  type AdminCashHandin,
  type CashHandinListQuery,
  type CashHandinRequest,
  type CashHolder,
  type CashSummary,
  type DeliveryStaff,
  type MyCash,
} from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import { paginate } from '../common/pagination.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { openCash } from './cash.js';

/** Cash of delivery staff and its hand-in at the office (plan/42 section 3, OL-6). */
@Injectable()
export class CashService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentOperationsService,
  ) {}

  async mine(actor: Actor): Promise<MyCash> {
    const [summary, handins] = await Promise.all([
      this.summary(actor.accountId),
      this.prisma.cashHandin.findMany({
        where: { staffAccountId: actor.accountId },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);
    return { ...summary, handins: handins.map(toView) };
  }

  async summary(staffAccountId: string): Promise<CashSummary> {
    const [open, collections] = await Promise.all([
      openCash(this.prisma, staffAccountId),
      this.prisma.cashCollection.findMany({
        where: { staffAccountId, handinId: null },
        orderBy: { id: 'desc' },
        take: CASH_PARCELS_MAX,
      }),
    ]);
    const subs = await this.prisma.subOrder.findMany({
      where: { id: { in: collections.map((c) => c.subOrderId) } },
      select: { id: true, sellerNameSnapshot: true, order: { select: { orderNumber: true } } },
    });
    const subOf = new Map(subs.map((s) => [s.id, s]));
    return {
      ...open,
      parcels: collections.map((c) => ({
        id: c.subOrderId,
        orderNumber: subOf.get(c.subOrderId)?.order.orderNumber ?? '',
        shopName: subOf.get(c.subOrderId)?.sellerNameSnapshot ?? '',
        amountMinor: Number(c.amountMinor),
        collectedAt: c.createdAt.toISOString(),
      })),
    };
  }

  /** Everybody with open cash, the oldest first; also people who no longer deliver. */
  async holders(actor: Actor): Promise<CashHolder[]> {
    const groups = await this.prisma.cashCollection.groupBy({
      by: ['staffAccountId'],
      where: { handinId: null },
      _sum: { amountMinor: true },
      _count: true,
      _min: { createdAt: true },
      orderBy: { _min: { createdAt: 'asc' } },
    });
    const people = await this.people(groups.map((g) => g.staffAccountId));
    return groups.map((g) => ({
      staff: people(g.staffAccountId),
      totalMinor: Number(g._sum.amountMinor ?? 0n),
      parcelCount: g._count,
      oldestAt: (g._min.createdAt ?? new Date(0)).toISOString(),
      own: g.staffAccountId === actor.accountId,
    }));
  }

  async handins(
    query: CashHandinListQuery,
  ): Promise<{ data: AdminCashHandin[]; nextCursor: string | null }> {
    // The id comes from the client, so it has no order.
    const rows = await this.prisma.cashHandin.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const { page, nextCursor } = paginate(rows, query.limit);
    return { data: await this.adminViews(page), nextCursor: nextCursor ?? null };
  }

  async receive(
    actor: Actor,
    body: CashHandinRequest,
    meta: RequestMeta,
  ): Promise<AdminCashHandin> {
    const note = body.note ?? null;
    await this.prisma.$transaction(async (tx) => {
      const created = await this.payments.receiveCash(tx, {
        id: body.id,
        staffAccountId: body.staffAccountId,
        confirmedBy: actor.accountId,
        expectedMinor: BigInt(body.expectedMinor),
        receivedMinor: BigInt(body.receivedMinor),
        note,
      });
      if (!created) return;
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'orders.cash_handin',
          targetType: 'cash_handin',
          targetId: body.id,
          after: {
            staffAccountId: body.staffAccountId,
            expectedMinor: body.expectedMinor,
            receivedMinor: body.receivedMinor,
            differenceMinor: body.receivedMinor - body.expectedMinor,
            note,
          },
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });
    const row = await this.prisma.cashHandin.findUniqueOrThrow({ where: { id: body.id } });
    const [view] = await this.adminViews([row]);
    if (!view) throw new AppError('NOT_FOUND', 404, { detail: 'hand-in not found' });
    return view;
  }

  private async adminViews(rows: CashHandin[]): Promise<AdminCashHandin[]> {
    const people = await this.people(rows.flatMap((r) => [r.staffAccountId, r.confirmedBy]));
    return rows.map((r) => ({
      ...toView(r),
      staff: people(r.staffAccountId),
      confirmedBy: people(r.confirmedBy),
      note: r.note,
    }));
  }

  private async people(ids: string[]): Promise<(id: string) => DeliveryStaff> {
    const accounts = await this.prisma.account.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, email: true },
    });
    const emails = new Map(accounts.map((a) => [a.id, a.email]));
    return (id) => ({ id, email: emails.get(id) ?? '' });
  }
}

function toView(row: CashHandin): MyCash['handins'][number] {
  return {
    id: row.id,
    expectedMinor: Number(row.expectedMinor),
    receivedMinor: Number(row.receivedMinor),
    differenceMinor: Number(row.differenceMinor),
    createdAt: row.createdAt.toISOString(),
  };
}

import { Injectable } from '@nestjs/common';
import {
  WALLET_MIN_CASHOUT_MINOR,
  type AdminBuyerWalletView,
  type AdminCashoutListQuery,
  type AdminCashoutView,
  type BuyerWalletView,
  type CancelWalletCashoutInput,
  type MarkWalletCashoutPaidInput,
  type RequestWalletCashoutInput,
  type WalletCashoutEventPayload,
  type WalletCashoutView,
  type WalletEntriesQuery,
  type WalletEntryView,
} from '@shopnetic/contracts';
import type { Prisma, WalletCashoutRequest, WalletEntry } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import {
  WalletError,
  cancelCashout,
  markCashoutPaid,
  requestCashout,
  walletBalance,
} from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Page<T> = { data: T[]; meta: { nextCursor: string | null } };

/** WalletError → API error (plan/47 RT4). */
function toAppError(err: unknown): unknown {
  if (!(err instanceof WalletError)) return err;
  switch (err.code) {
    case 'CASHOUT_OPEN':
      return new AppError('WALLET_CASHOUT_OPEN', 409, { detail: err.message });
    case 'CASHOUT_TOO_SMALL':
      return new AppError('WALLET_CASHOUT_TOO_SMALL', 422, {
        detail: err.message,
        extra: { minMinor: Number(WALLET_MIN_CASHOUT_MINOR) },
      });
    case 'CASHOUT_OVER_BALANCE':
      return new AppError('WALLET_CASHOUT_OVER_BALANCE', 422, { detail: err.message });
    case 'CASHOUT_NOT_OPEN':
      return new AppError('WALLET_CASHOUT_NOT_OPEN', 409, { detail: err.message });
    case 'CASHOUT_NOT_FOUND':
      return new AppError('NOT_FOUND', 404, { detail: 'Cash-out not found' });
    case 'STALE':
      return new AppError('CONFLICT', 409, { detail: err.message });
    case 'WALLET_CHANGED':
      return new AppError('WALLET_CHANGED', 409, { detail: err.message });
  }
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

function cashoutView(r: WalletCashoutRequest): WalletCashoutView {
  return {
    id: r.id,
    amountMinor: Number(r.amountMinor),
    status: r.status,
    paidAt: iso(r.paidAt),
    cancelReason: r.cancelReason,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/** Today in UTC as YYYY-MM-DD. */
const utcDay = (d: Date): string => d.toISOString().slice(0, 10);

/**
 * Buyer wallet (plan/47 RT4, RT-P4): the buyer's balance, entries and cash-out requests; staff
 * with `wallet:manage` mark cash-outs paid (reference + date, no bank details) or cancel them.
 */
@Injectable()
export class WalletService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Storefront wallet page header: balance and the open (or latest) cash-out. */
  async summary(accountId: string): Promise<BuyerWalletView> {
    const [balance, latest] = await Promise.all([
      walletBalance(this.prisma, accountId),
      this.latestCashout(accountId),
    ]);
    return {
      balanceMinor: Number(balance),
      minCashoutMinor: Number(WALLET_MIN_CASHOUT_MINOR),
      cashout: latest ? cashoutView(latest) : null,
    };
  }

  private async latestCashout(accountId: string): Promise<WalletCashoutRequest | null> {
    const open = await this.prisma.walletCashoutRequest.findFirst({
      where: { buyerAccountId: accountId, status: 'requested' },
    });
    if (open) return open;
    return this.prisma.walletCashoutRequest.findFirst({
      where: { buyerAccountId: accountId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Newest first; uuid v7 ids sort by time. */
  async entries(accountId: string, query: WalletEntriesQuery): Promise<Page<WalletEntryView>> {
    const rows = await this.prisma.walletEntry.findMany({
      where: { buyerAccountId: accountId, ...(query.cursor ? { id: { lt: query.cursor } } : {}) },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return {
      data: await this.entryViews(page),
      meta: { nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null },
    };
  }

  /** Links each entry to its order, return or cash-out. */
  private async entryViews(rows: readonly WalletEntry[]): Promise<WalletEntryView[]> {
    const refundIds = rows.filter((r) => r.refType === 'refund').map((r) => r.refId);
    const refunds = refundIds.length
      ? await this.prisma.paymentRefund.findMany({
          where: { id: { in: refundIds } },
          select: { id: true, returnId: true, subOrderId: true },
        })
      : [];
    const subIds = [
      ...new Set([
        ...rows.filter((r) => r.refType === 'sub_order').map((r) => r.refId),
        ...refunds.map((r) => r.subOrderId),
      ]),
    ];
    const returnIds = refunds.flatMap((r) => (r.returnId ? [r.returnId] : []));
    const [subs, returns] = await Promise.all([
      subIds.length
        ? this.prisma.subOrder.findMany({
            where: { id: { in: subIds } },
            select: { id: true, order: { select: { orderNumber: true } } },
          })
        : [],
      returnIds.length
        ? this.prisma.returnRequest.findMany({
            where: { id: { in: returnIds } },
            select: { id: true, returnNumber: true },
          })
        : [],
    ]);
    const orderOfSub = new Map(subs.map((s) => [s.id, s.order.orderNumber]));
    const refundOf = new Map(refunds.map((r) => [r.id, r]));
    const returnNumberOf = new Map(returns.map((r) => [r.id, r.returnNumber]));
    return rows.map((r) => {
      const refund = r.refType === 'refund' ? refundOf.get(r.refId) : undefined;
      return {
        id: r.id,
        kind: r.kind,
        amountMinor: Number(r.amountMinor),
        createdAt: r.createdAt.toISOString(),
        orderNumber:
          r.refType === 'sub_order'
            ? (orderOfSub.get(r.refId) ?? null)
            : refund
              ? (orderOfSub.get(refund.subOrderId) ?? null)
              : null,
        returnNumber: refund?.returnId ? (returnNumberOf.get(refund.returnId) ?? null) : null,
        cashoutId: r.refType === 'wallet_cashout' ? r.refId : null,
      };
    });
  }

  /** RT-P4: one open request per buyer, at least $1.00, not more than the balance. */
  async requestCashout(
    accountId: string,
    input: RequestWalletCashoutInput,
    meta: RequestMeta,
  ): Promise<BuyerWalletView> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const row = await requestCashout(
          tx,
          accountId,
          input.amountMinor === undefined ? null : BigInt(input.amountMinor),
        );
        await this.outbox(tx, DomainEvent.WALLET_CASHOUT_REQUESTED, {
          cashoutId: row.id,
          buyerAccountId: accountId,
          amountMinor: Number(row.amountMinor),
          currency: 'USD',
        });
        await this.audit.record(
          {
            actorAccountId: accountId,
            action: 'wallet.cashout_requested',
            targetType: 'wallet_cashout',
            targetId: row.id,
            after: { amountMinor: Number(row.amountMinor), status: 'requested' },
            ...(meta.ip ? { ip: meta.ip } : {}),
            ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
          },
          tx,
        );
      });
    } catch (err) {
      throw toAppError(err);
    }
    return this.summary(accountId);
  }

  // ── Admin ───────────────────────────────────────────────────────────────────

  async listCashouts(query: AdminCashoutListQuery): Promise<Page<AdminCashoutView>> {
    const rows = await this.prisma.walletCashoutRequest.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.cursor ? { id: { lt: query.cursor } } : {}),
      },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return {
      data: await this.adminViews(page),
      meta: { nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null },
    };
  }

  async getCashout(id: string): Promise<AdminCashoutView> {
    const row = await this.prisma.walletCashoutRequest.findUnique({ where: { id } });
    if (!row) throw new AppError('NOT_FOUND', 404, { detail: 'Cash-out not found' });
    const [view] = await this.adminViews([row]);
    if (!view) throw new AppError('NOT_FOUND', 404, { detail: 'Cash-out not found' });
    return view;
  }

  private async adminViews(rows: readonly WalletCashoutRequest[]): Promise<AdminCashoutView[]> {
    const buyerIds = [...new Set(rows.map((r) => r.buyerAccountId))];
    const accountIds = [
      ...new Set([
        ...buyerIds,
        ...rows.flatMap((r) => (r.adminAccountId ? [r.adminAccountId] : [])),
      ]),
    ];
    const [accounts, balances] = await Promise.all([
      accountIds.length
        ? this.prisma.account.findMany({
            where: { id: { in: accountIds } },
            select: { id: true, email: true },
          })
        : [],
      buyerIds.length
        ? this.prisma.walletEntry.groupBy({
            by: ['buyerAccountId'],
            where: { buyerAccountId: { in: buyerIds } },
            _sum: { amountMinor: true },
          })
        : [],
    ]);
    const emailOf = new Map(accounts.map((a) => [a.id, a.email]));
    const balanceOf = new Map(balances.map((b) => [b.buyerAccountId, b._sum.amountMinor ?? 0n]));
    return rows.map((r) => ({
      ...cashoutView(r),
      buyerAccountId: r.buyerAccountId,
      buyerEmail: emailOf.get(r.buyerAccountId) ?? null,
      balanceMinor: Number(balanceOf.get(r.buyerAccountId) ?? 0n),
      reference: r.reference,
      adminAccountId: r.adminAccountId,
      adminEmail: r.adminAccountId ? (emailOf.get(r.adminAccountId) ?? null) : null,
    }));
  }

  /** RT-P4: the money was sent outside Shopnetic; only a reference and the day are kept. */
  async markPaid(
    staffAccountId: string,
    id: string,
    input: MarkWalletCashoutPaidInput,
    meta: RequestMeta,
    now: Date = new Date(),
  ): Promise<AdminCashoutView> {
    if (input.paidOn > utcDay(now)) {
      throw AppError.validation(
        [{ field: 'paidOn', rule: 'not_future', message: 'errors.field.invalid' }],
        'The day cannot be in the future',
      );
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        const done = await markCashoutPaid(tx, {
          id,
          adminAccountId: staffAccountId,
          reference: input.reference,
          paidAt: new Date(`${input.paidOn}T00:00:00.000Z`),
          expectedUpdatedAt: new Date(input.expectedUpdatedAt),
        });
        await this.outbox(tx, DomainEvent.WALLET_CASHOUT_PAID, {
          cashoutId: id,
          buyerAccountId: done.buyerAccountId,
          amountMinor: Number(done.amountMinor),
          currency: 'USD',
          reference: input.reference,
          paidOn: input.paidOn,
        });
        await this.audit.record(
          {
            actorAccountId: staffAccountId,
            action: 'wallet.cashout_paid',
            targetType: 'wallet_cashout',
            targetId: id,
            before: { status: 'requested' },
            after: {
              status: 'paid',
              amountMinor: Number(done.amountMinor),
              buyerAccountId: done.buyerAccountId,
              reference: input.reference,
              paidOn: input.paidOn,
            },
            ...(meta.ip ? { ip: meta.ip } : {}),
            ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
          },
          tx,
        );
      });
    } catch (err) {
      throw toAppError(err);
    }
    return this.getCashout(id);
  }

  /** The balance is untouched; the buyer may ask again. */
  async cancel(
    staffAccountId: string,
    id: string,
    input: CancelWalletCashoutInput,
    meta: RequestMeta,
  ): Promise<AdminCashoutView> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const done = await cancelCashout(tx, {
          id,
          adminAccountId: staffAccountId,
          reason: input.reason,
          expectedUpdatedAt: new Date(input.expectedUpdatedAt),
        });
        await this.outbox(tx, DomainEvent.WALLET_CASHOUT_CANCELLED, {
          cashoutId: id,
          buyerAccountId: done.buyerAccountId,
          amountMinor: Number(done.amountMinor),
          currency: 'USD',
          reason: input.reason,
        });
        await this.audit.record(
          {
            actorAccountId: staffAccountId,
            action: 'wallet.cashout_cancelled',
            targetType: 'wallet_cashout',
            targetId: id,
            reason: input.reason,
            before: { status: 'requested' },
            after: {
              status: 'cancelled',
              amountMinor: Number(done.amountMinor),
              buyerAccountId: done.buyerAccountId,
            },
            ...(meta.ip ? { ip: meta.ip } : {}),
            ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
          },
          tx,
        );
      });
    } catch (err) {
      throw toAppError(err);
    }
    return this.getCashout(id);
  }

  /** Admin buyer page: balance, open cash-out and the latest entries. */
  async buyerWallet(accountId: string): Promise<AdminBuyerWalletView> {
    const account = await this.prisma.account.findFirst({
      where: { id: accountId, plane: 'marketplace' },
      select: { id: true },
    });
    if (!account) throw new AppError('BUYER_NOT_FOUND', 404, { detail: 'buyer not found' });
    const [balance, open, rows] = await Promise.all([
      walletBalance(this.prisma, accountId),
      this.prisma.walletCashoutRequest.findFirst({
        where: { buyerAccountId: accountId, status: 'requested' },
      }),
      this.prisma.walletEntry.findMany({
        where: { buyerAccountId: accountId },
        orderBy: { id: 'desc' },
        take: 20,
      }),
    ]);
    return {
      balanceMinor: Number(balance),
      openCashout: open ? cashoutView(open) : null,
      entries: await this.entryViews(rows),
    };
  }

  private async outbox(
    tx: Prisma.TransactionClient,
    eventType: string,
    payload: WalletCashoutEventPayload,
  ): Promise<void> {
    await tx.orderOutbox.create({
      data: {
        aggregateType: 'wallet_cashout',
        aggregateId: payload.cashoutId,
        eventType,
        payload,
      },
    });
  }
}

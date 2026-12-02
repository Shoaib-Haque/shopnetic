import { Injectable } from '@nestjs/common';
import { Prisma, type BuyerStatus } from '@shopnetic/db';
import { can, Permission, type Actor } from '@shopnetic/auth';
import {
  BUYER_ACTION_RULES,
  BUYER_ANONYMIZE_FROM,
  anonymizedEmail,
  buyerActionSchema,
  buyerStatusSchema,
  canTransition,
  type AdminBuyerActionParsed,
  type AdminBuyerAnonymizeInput,
  type AdminBuyerDetail,
  type AdminBuyerListQuery,
  type AdminBuyerOpenParcel,
  type AdminBuyerPage,
  type AdminBuyerSummary,
  type AnonymizeBlocker,
  type BuyerAction,
  type BuyerHistoryAction,
  type BuyerStatusChangedPayload,
  type BuyerStatusEvent,
  type DisputeStatus,
  type SubOrderStatus,
} from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import { expireAllPoints, type VoidCall } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { escapeLike } from '../common/escape-like.js';
import { isRecord } from '../common/is-record.js';
import { paginate } from '../common/pagination.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { hasSellerGrant } from '../identity/buyer-gate.js';
import { StockService } from '../inventory/stock.service.js';
import { cancelLocked, lockSubOrder } from '../orders/sub-order-change.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Parcels that are done: nothing left to cancel or deliver (plan/43 BM-D2). */
const FINAL: readonly SubOrderStatus[] = ['delivered', 'cancelled', 'returned'];
/** Before pickup: the suspend/ban dialog may cancel these. */
const BEFORE_PICKUP: readonly SubOrderStatus[] = ['pending', 'confirmed', 'packed'];
/** Disputes still being worked on: anonymize waits for them (BM-D3). */
const OPEN_DISPUTES: readonly DisputeStatus[] = [
  'opened',
  'seller_response_pending',
  'under_review',
];
/** How many accounts one name or order-number search may match. */
const SEARCH_MATCHES_MAX = 50;
const RECENT_ORDERS = 5;
const HISTORY_MAX = 20;

const ACTION_PERMISSION: Record<BuyerAction, Permission> = {
  suspend: Permission.BUYER_SUSPEND,
  reinstate: Permission.BUYER_SUSPEND,
  ban: Permission.BUYER_BAN,
  unban: Permission.BUYER_BAN,
};

const AUDIT_ACTION: Record<BuyerAction, string> = {
  suspend: 'buyer.suspended',
  reinstate: 'buyer.reinstated',
  ban: 'buyer.banned',
  unban: 'buyer.unbanned',
};
const AUDIT_ANONYMIZED = 'buyer.anonymized';
const AUDIT_TO_ACTION = new Map<string, BuyerHistoryAction>([
  ...buyerActionSchema.options.map((a): [string, BuyerHistoryAction] => [AUDIT_ACTION[a], a]),
  [AUDIT_ANONYMIZED, 'anonymize'],
]);

/** The note staff see on each parcel this action cancels (not shown to the seller or buyer). */
const CANCEL_NOTE = 'Buyer account blocked';

/**
 * Admin buyer management (plan/43 BM1): list, detail, suspend / reinstate / ban / unban. A block
 * stops buying only; an account without a seller is also signed out (BM-D7, BM-D9).
 */
@Injectable()
export class AdminBuyersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentOperationsService,
    private readonly stock: StockService,
  ) {}

  async list(query: AdminBuyerListQuery): Promise<AdminBuyerPage> {
    const and: Prisma.AccountWhereInput[] = [{ plane: 'marketplace', deletedAt: null }];
    if (query.status) and.push({ buyerStatus: query.status });
    const q = query.q?.trim();
    if (q) {
      const pattern = escapeLike(q);
      const byOrder = await this.prisma.order.findMany({
        where: { orderNumber: { contains: pattern, mode: 'insensitive' } },
        select: { accountId: true },
        take: SEARCH_MATCHES_MAX,
      });
      and.push({
        OR: [
          { email: { contains: pattern, mode: 'insensitive' } },
          { addresses: { some: { fullName: { contains: pattern, mode: 'insensitive' } } } },
          ...(byOrder.length > 0 ? [{ id: { in: byOrder.map((o) => o.accountId) } }] : []),
        ],
      });
    }
    // A typed full email shows that buyer first (only on the first page, never twice).
    const exact = q
      ? await this.prisma.account.findFirst({ where: { AND: [...and, { email: q }] } })
      : null;
    if (exact) and.push({ id: { not: exact.id } });
    if (query.cursor) and.push({ id: { lt: query.cursor } });
    const rows = await this.prisma.account.findMany({
      where: { AND: and },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    const { page, nextCursor } = paginate(rows, query.limit);
    const shown = exact && !query.cursor ? [exact, ...page] : page;
    const extras = await this.summaryExtras(shown.map((a) => a.id));
    return {
      data: shown.map((a) => this.toSummary(a, extras)),
      nextCursor: nextCursor ?? null,
    };
  }

  async get(actor: Actor, id: string): Promise<AdminBuyerDetail> {
    const account = await this.findBuyer(id);
    const now = new Date();
    const [
      extras,
      lastSession,
      activeSessions,
      pref,
      addressCount,
      reviews,
      questions,
      reports,
      disputes,
      orders,
      open,
      audits,
      blockers,
    ] = await Promise.all([
      this.summaryExtras([id]),
      this.prisma.session.findFirst({
        where: { accountId: id },
        orderBy: { issuedAt: 'desc' },
        select: { issuedAt: true },
      }),
      this.prisma.session.count({
        where: { accountId: id, revokedAt: null, expiresAt: { gt: now } },
      }),
      this.prisma.notificationPreference.findFirst({
        where: { accountId: id },
        select: { timezone: true },
      }),
      this.prisma.address.count({ where: { accountId: id } }),
      this.prisma.productReview.count({ where: { accountId: id } }),
      this.prisma.productQuestion.count({ where: { accountId: id } }),
      this.prisma.misinformationReport.count({ where: { reporterAccountId: id } }),
      this.prisma.disputeCase.count({ where: { buyerAccountId: id } }),
      this.prisma.order.findMany({
        where: { accountId: id },
        orderBy: { placedAt: 'desc' },
        take: RECENT_ORDERS,
      }),
      this.openParcels(id),
      this.prisma.auditEvent.findMany({
        where: {
          targetType: 'buyer',
          targetId: id,
          action: { in: [...Object.values(AUDIT_ACTION), AUDIT_ANONYMIZED] },
        },
        orderBy: { createdAt: 'desc' },
        take: HISTORY_MAX,
        include: { actor: { select: { email: true } } },
      }),
      anonymizeBlockers(this.prisma, id),
    ]);
    return {
      ...this.toSummary(account, extras),
      emailVerified: account.emailVerifiedAt !== null,
      phone: account.phone,
      statusChangedAt: account.buyerStatusChangedAt?.toISOString() ?? null,
      updatedAt: account.updatedAt.toISOString(),
      lastSignInAt: lastSession?.issuedAt.toISOString() ?? null,
      activeSessions,
      timezone: pref?.timezone ?? null,
      addressCount,
      counts: { reviews, questions, reports, disputes },
      recentOrders: orders.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        placedAt: o.placedAt.toISOString(),
        grandTotalMinor: Number(o.grandTotalMinor),
      })),
      openParcels: open,
      history: audits.flatMap((e): BuyerStatusEvent[] => {
        const action = AUDIT_TO_ACTION.get(e.action);
        if (!action) return [];
        const before = isRecord(e.before) ? e.before : {};
        const after = isRecord(e.after) ? e.after : {};
        const rule = action === 'anonymize' ? null : BUYER_ACTION_RULES[action];
        return [
          {
            action,
            from: statusOr(before['buyerStatus'], rule?.from[0] ?? 'active'),
            to: statusOr(after['buyerStatus'], rule?.to ?? 'anonymized'),
            reason: e.reason,
            noteToBuyer: typeof after['noteToBuyer'] === 'string' ? after['noteToBuyer'] : null,
            cancelledParcels:
              typeof after['cancelledParcels'] === 'number' ? after['cancelledParcels'] : 0,
            staffEmail: e.actor?.email ?? null,
            at: e.createdAt.toISOString(),
          },
        ];
      }),
      allowedActions: allowedActions(actor, account.buyerStatus),
      canAnonymize:
        can(actor, Permission.BUYER_ANONYMIZE) &&
        BUYER_ANONYMIZE_FROM.includes(account.buyerStatus),
      anonymizeBlockers: blockers,
    };
  }

  /**
   * BM-D3, BM-D10: clears the buyer's personal data in one transaction and keeps orders, parcels,
   * payments, ledger, disputes and reports. Cannot be undone. Refused while a parcel or dispute
   * is open, or when the account owns a seller (close the seller first).
   */
  async anonymize(
    actor: Actor,
    id: string,
    input: AdminBuyerAnonymizeInput,
    meta: RequestMeta,
  ): Promise<AdminBuyerDetail> {
    if (!can(actor, Permission.BUYER_ANONYMIZE)) {
      throw new AppError('FORBIDDEN', 403, { detail: 'not allowed to anonymize a buyer' });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "identity"."account" WHERE "id" = ${id}::uuid FOR UPDATE`,
      );
      const account = await tx.account.findFirst({
        where: { id, plane: 'marketplace', deletedAt: null },
      });
      if (!account) throw new AppError('BUYER_NOT_FOUND', 404, { detail: 'buyer not found' });
      if (account.updatedAt.toISOString() !== input.expectedUpdatedAt) {
        throw AppError.conflict('CONFLICT', 'the buyer was changed; reload and try again');
      }
      if (!BUYER_ANONYMIZE_FROM.includes(account.buyerStatus)) {
        throw new AppError('BUYER_STATUS_INVALID', 409, {
          detail: `cannot anonymize a buyer who is ${account.buyerStatus}`,
        });
      }
      if (input.confirmEmail.toLowerCase() !== account.email.toLowerCase()) {
        throw new AppError('BUYER_CONFIRM_MISMATCH', 422, {
          detail: 'the typed email does not match',
        });
      }
      const blockers = await anonymizeBlockers(tx, id);
      if (blockers.length > 0) {
        throw new AppError('BUYER_ANONYMIZE_BLOCKED', 409, {
          detail: `cannot anonymize yet: ${blockers.join(', ')}`,
          extra: { blockers },
        });
      }
      const cleared = await clearBuyerData(tx, id);
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: AUDIT_ANONYMIZED,
          targetType: 'buyer',
          targetId: id,
          // Never the old email or name: the audit row must not keep what was cleared.
          before: { buyerStatus: account.buyerStatus },
          after: { buyerStatus: 'anonymized', ...cleared },
          reason: input.reason,
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });
    return this.get(actor, id);
  }

  /** BM-D1, BM-D2, BM-D8. One transaction: status, audit, outbox, sign-out and parcel cancels. */
  async act(
    actor: Actor,
    id: string,
    input: AdminBuyerActionParsed,
    meta: RequestMeta,
  ): Promise<AdminBuyerDetail> {
    if (!can(actor, ACTION_PERMISSION[input.action])) {
      throw new AppError('FORBIDDEN', 403, { detail: `not allowed to ${input.action} a buyer` });
    }
    const rule = BUYER_ACTION_RULES[input.action];
    const blocking = input.action === 'suspend' || input.action === 'ban';
    const staff = { type: 'staff', accountId: actor.accountId } as const;

    const voids = await this.prisma.$transaction(async (tx): Promise<VoidCall[]> => {
      let cancelled = 0;
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "identity"."account" WHERE "id" = ${id}::uuid FOR UPDATE`,
      );
      const account = await tx.account.findFirst({
        where: { id, plane: 'marketplace', deletedAt: null },
        include: { grants: { select: { role: { select: { key: true } } } } },
      });
      if (!account) throw new AppError('BUYER_NOT_FOUND', 404, { detail: 'buyer not found' });
      if (account.updatedAt.toISOString() !== input.expectedUpdatedAt) {
        throw AppError.conflict('CONFLICT', 'the buyer was changed; reload and try again');
      }
      if (!rule.from.includes(account.buyerStatus)) {
        throw new AppError('BUYER_STATUS_INVALID', 409, {
          detail: `cannot ${input.action} a buyer who is ${account.buyerStatus}`,
        });
      }

      const calls: VoidCall[] = [];
      if (blocking && input.cancelOpenParcels) {
        const parcels = await tx.subOrder.findMany({
          where: { order: { accountId: id }, status: { in: [...BEFORE_PICKUP] } },
          select: { id: true },
          orderBy: { id: 'asc' },
        });
        for (const p of parcels) {
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${p.id}::uuid FOR UPDATE`,
          );
          const fresh = await tx.subOrder.findUniqueOrThrow({
            where: { id: p.id },
            select: { updatedAt: true },
          });
          const sub = await lockSubOrder(tx, { id: p.id }, fresh.updatedAt.toISOString());
          if (!canTransition(sub.status, 'cancelled', 'staff').allowed) continue;
          const call = await cancelLocked(
            tx,
            { payments: this.payments, stock: this.stock },
            sub,
            staff,
            { reason: 'other', note: null },
            meta,
            { staffOnly: { note: CANCEL_NOTE } },
          );
          cancelled++;
          if (call) calls.push(call);
        }
      }

      const now = new Date();
      await tx.account.update({
        where: { id },
        data: { buyerStatus: rule.to, buyerStatusChangedAt: now },
      });
      // BM-D9: without a seller the buyer is signed out everywhere at once.
      const ownsSeller = hasSellerGrant(account.grants.map((g) => ({ role: g.role.key })));
      if (blocking && !ownsSeller) {
        await tx.session.updateMany({
          where: { accountId: id, revokedAt: null },
          data: { revokedAt: now, revokedReason: 'admin' },
        });
      }
      const noteToBuyer = input.noteToBuyer ?? null;
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: AUDIT_ACTION[input.action],
          targetType: 'buyer',
          targetId: id,
          before: { buyerStatus: account.buyerStatus },
          after: {
            buyerStatus: rule.to,
            noteToBuyer,
            cancelledParcels: cancelled,
            signedOut: blocking && !ownsSeller,
          },
          reason: input.reason,
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
      const payload: BuyerStatusChangedPayload = {
        accountId: id,
        action: input.action,
        from: account.buyerStatus,
        to: rule.to,
        noteToBuyer,
      };
      await tx.outbox.create({
        data: {
          aggregateType: 'account',
          aggregateId: id,
          eventType: DomainEvent.BUYER_STATUS_CHANGED,
          payload,
          ...(meta.correlationId ? { headers: { correlationId: meta.correlationId } } : {}),
        },
      });
      return calls;
    });

    for (const call of voids) void this.payments.finishVoid(call, staff);
    return this.get(actor, id);
  }

  private async findBuyer(id: string) {
    const account = await this.prisma.account.findFirst({
      where: { id, plane: 'marketplace', deletedAt: null },
    });
    if (!account) throw new AppError('BUYER_NOT_FOUND', 404, { detail: 'buyer not found' });
    return account;
  }

  private async openParcels(accountId: string): Promise<AdminBuyerOpenParcel[]> {
    const rows = await this.prisma.subOrder.findMany({
      where: { order: { accountId }, status: { notIn: [...FINAL] } },
      orderBy: { id: 'asc' },
      include: { order: { select: { orderNumber: true } } },
    });
    return rows.map((s) => ({
      id: s.id,
      orderId: s.orderId,
      orderNumber: s.order.orderNumber,
      sellerName: s.sellerNameSnapshot,
      status: s.status,
      totalMinor: Number(s.totalMinor),
      canCancel: BEFORE_PICKUP.includes(s.status),
    }));
  }

  /** Name, order count, last order, points and seller for a page of accounts (few queries). */
  private async summaryExtras(ids: string[]): Promise<SummaryExtras> {
    if (ids.length === 0) return emptyExtras();
    const [addresses, orderStats, points, sellers] = await Promise.all([
      this.prisma.address.findMany({
        where: { accountId: { in: ids } },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
        select: { accountId: true, fullName: true },
      }),
      this.prisma.order.groupBy({
        by: ['accountId'],
        where: { accountId: { in: ids } },
        _count: { _all: true },
        _max: { placedAt: true },
      }),
      this.prisma.pointsAccount.findMany({
        where: { accountId: { in: ids } },
        select: { accountId: true, balance: true },
      }),
      this.prisma.seller.findMany({
        where: { accountId: { in: ids } },
        select: { accountId: true, legalName: true, shop: { select: { displayName: true } } },
      }),
    ]);
    const names = new Map<string, string>();
    for (const a of addresses) if (!names.has(a.accountId)) names.set(a.accountId, a.fullName);
    return {
      names,
      orders: new Map(
        orderStats.map((o) => [
          o.accountId,
          { count: o._count._all, last: o._max.placedAt ?? null },
        ]),
      ),
      points: new Map(points.map((p) => [p.accountId, p.balance])),
      sellers: new Map(sellers.map((s) => [s.accountId, s.shop?.displayName ?? s.legalName])),
    };
  }

  private toSummary(
    a: { id: string; email: string; buyerStatus: BuyerStatus; createdAt: Date },
    x: SummaryExtras,
  ): AdminBuyerSummary {
    const orders = x.orders.get(a.id);
    return {
      id: a.id,
      email: a.email,
      name: x.names.get(a.id) ?? null,
      status: a.buyerStatus,
      joinedAt: a.createdAt.toISOString(),
      orderCount: orders?.count ?? 0,
      lastOrderAt: orders?.last?.toISOString() ?? null,
      points: x.points.get(a.id) ?? 0,
      sellerName: x.sellers.get(a.id) ?? null,
    };
  }
}

interface SummaryExtras {
  names: Map<string, string>;
  orders: Map<string, { count: number; last: Date | null }>;
  points: Map<string, number>;
  sellers: Map<string, string>;
}

function emptyExtras(): SummaryExtras {
  return { names: new Map(), orders: new Map(), points: new Map(), sellers: new Map() };
}

function statusOr(v: unknown, fallback: BuyerStatus): BuyerStatus {
  const parsed = buyerStatusSchema.safeParse(v);
  return parsed.success ? parsed.data : fallback;
}

/** What this staff member may do now (by permission and the buyer's status). */
export function allowedActions(actor: Actor, status: BuyerStatus): BuyerAction[] {
  return buyerActionSchema.options.filter(
    (a) => BUYER_ACTION_RULES[a].from.includes(status) && can(actor, ACTION_PERMISSION[a]),
  );
}

type Db = Pick<Prisma.TransactionClient, 'subOrder' | 'disputeCase' | 'seller'>;

/** BM-D3: what stops anonymize now (open parcels, open disputes, a seller of their own). */
export async function anonymizeBlockers(db: Db, accountId: string): Promise<AnonymizeBlocker[]> {
  const [parcels, disputes, sellers] = await Promise.all([
    db.subOrder.count({ where: { order: { accountId }, status: { notIn: [...FINAL] } } }),
    db.disputeCase.count({
      where: { buyerAccountId: accountId, status: { in: [...OPEN_DISPUTES] } },
    }),
    // A closed seller no longer counts: "close the seller first" (BM-D3).
    db.seller.count({ where: { accountId, status: { not: 'closed' }, deletedAt: null } }),
  ]);
  const out: AnonymizeBlocker[] = [];
  if (parcels > 0) out.push('open_parcels');
  if (disputes > 0) out.push('open_disputes');
  if (sellers > 0) out.push('owns_seller');
  return out;
}

/** What one anonymize removed, for the audit row (counts only). */
export interface ClearedCounts {
  addresses: number;
  orders: number;
  sessions: number;
  pointsExpired: number;
}

/**
 * BM-D3: the clearing step, shared by admin anonymize and (BM3b) the nightly self-serve job. Runs
 * inside the caller's transaction with the account row already locked.
 */
export async function clearBuyerData(
  tx: Prisma.TransactionClient,
  accountId: string,
): Promise<ClearedCounts> {
  const now = new Date();
  await tx.account.update({
    where: { id: accountId },
    data: {
      email: anonymizedEmail(accountId),
      phone: null,
      status: 'anonymized',
      buyerStatus: 'anonymized',
      buyerStatusChangedAt: now,
      deletionDueAt: null,
    },
  });
  await tx.credential.deleteMany({ where: { accountId } });
  await tx.emailVerification.deleteMany({ where: { accountId } });
  await tx.totpSecret.deleteMany({ where: { accountId } });
  await tx.recoveryCode.deleteMany({ where: { accountId } });
  const sessions = await tx.session.deleteMany({ where: { accountId } });
  await tx.pushSubscription.deleteMany({ where: { accountId } });
  await tx.notificationPreference.deleteMany({ where: { accountId } });
  await tx.notification.deleteMany({ where: { accountId } });
  const addresses = await tx.address.deleteMany({ where: { accountId } });
  await tx.cart.deleteMany({ where: { accountId } });
  await tx.savedItem.deleteMany({ where: { accountId } });
  // Order snapshots keep city, state, postal code and country (tax and legal records).
  const orders = await tx.$executeRaw(
    Prisma.sql`UPDATE "orders"."order"
               SET "shipping_address" = "shipping_address"
                 || jsonb_build_object('fullName', '', 'line1', '', 'line2', null, 'phone', null)
               WHERE "account_id" = ${accountId}::uuid AND jsonb_typeof("shipping_address") = 'object'`,
  );
  await tx.$executeRaw(
    Prisma.sql`UPDATE "orders"."checkout_session"
               SET "address_id" = NULL,
                   "address_snapshot" = CASE WHEN jsonb_typeof("address_snapshot") = 'object'
                     THEN "address_snapshot"
                       || jsonb_build_object('fullName', '', 'line1', '', 'line2', null, 'phone', null)
                     ELSE "address_snapshot" END
               WHERE "account_id" = ${accountId}::uuid`,
  );
  const pointsExpired = await expireAllPoints(tx, accountId);
  return { addresses: addresses.count, orders, sessions: sessions.count, pointsExpired };
}

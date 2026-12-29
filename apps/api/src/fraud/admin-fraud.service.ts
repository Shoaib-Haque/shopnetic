import { Injectable, Logger } from '@nestjs/common';
import { can, Permission, type Actor } from '@shopnetic/auth';
import {
  FRAUD_CHECKS_PAGE_SIZE,
  FRAUD_JUMP_FACTOR,
  FRAUD_JUMP_MIN_MINOR,
  FRAUD_SETTINGS,
  FRAUD_SETTING_KEYS,
  fraudSignSchema,
  isFraudValueAllowed,
  type AdminFraudCancelBody,
  type AdminFraudCheck,
  type AdminFraudCheckDetail,
  type AdminFraudCheckListQuery,
  type AdminFraudCheckListResponse,
  type AdminFraudDecisionResponse,
  type AdminFraudSalesJumpsResponse,
  type AdminFraudSetting,
  type AdminFraudSettingsResponse,
  type AdminFraudSettingUpdateBody,
  type FraudCheckTab,
  type FraudSettingKey,
  type FraudSignCode,
} from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AdminBuyersService } from '../buyers/admin-buyers.service.js';
import { AppError } from '../common/app-error.js';
import { escapeLike } from '../common/escape-like.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { OrderHoldService } from '../orders/order-hold.service.js';
import { lineTitle } from '../orders/line-title.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { fraudLimits } from './fraud-rules.js';

const DAY_MS = 86_400_000;
const CARD_TRIES_SHOWN = 20;
const JUMPS_SHOWN = 20;

const TAB_FILTER: Record<FraudCheckTab, Prisma.Sql> = {
  waiting: Prisma.sql`c.state = 'held'`,
  decided: Prisma.sql`c.state IN ('approved', 'cancelled', 'expired')`,
  noted: Prisma.sql`c.state = 'noted'`,
};

/** plan/55 FR2: what staff see and decide. Signs leave the API only here (FR-T15). */
@Injectable()
export class AdminFraudService {
  private readonly logger = new Logger(AdminFraudService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly holds: OrderHoldService,
    private readonly buyers: AdminBuyersService,
    private readonly audit: AuditService,
  ) {}

  async list(query: AdminFraudCheckListQuery): Promise<AdminFraudCheckListResponse> {
    const isWaiting = query.tab === 'waiting';
    const like = query.q ? `%${escapeLike(query.q)}%` : null;
    // The most urgent waiting order first (FR-T4), else the newest first.
    const after = !query.cursor
      ? Prisma.empty
      : isWaiting
        ? Prisma.sql`AND (c.deadline_at, c.order_id) > (
            SELECT x.deadline_at, x.order_id FROM fraud.order_check x
            WHERE x.order_id = ${query.cursor}::uuid)`
        : Prisma.sql`AND (c.created_at, c.order_id) < (
            SELECT x.created_at, x.order_id FROM fraud.order_check x
            WHERE x.order_id = ${query.cursor}::uuid)`;
    const [rows, waiting] = await Promise.all([
      this.prisma.$queryRaw<{ id: string }[]>`
        SELECT c.order_id AS id
        FROM fraud.order_check c
        JOIN orders."order" o ON o.id = c.order_id
        LEFT JOIN identity.account a ON a.id = c.account_id AND a.deleted_at IS NULL
        WHERE ${TAB_FILTER[query.tab]}
          ${like === null ? Prisma.empty : Prisma.sql`AND (o.order_number ILIKE ${like} OR a.email::text ILIKE ${like})`}
          ${after}
        ORDER BY ${isWaiting ? Prisma.sql`c.deadline_at, c.order_id` : Prisma.sql`c.created_at DESC, c.order_id DESC`}
        LIMIT ${FRAUD_CHECKS_PAGE_SIZE + 1}`,
      this.prisma.fraudOrderCheck.count({ where: { state: 'held' } }),
    ]);
    const ids = rows.slice(0, FRAUD_CHECKS_PAGE_SIZE).map((r) => r.id);
    return {
      items: await this.view(ids),
      nextCursor: rows.length > FRAUD_CHECKS_PAGE_SIZE ? (ids.at(-1) ?? null) : null,
      waiting,
    };
  }

  async get(orderId: string): Promise<AdminFraudCheckDetail> {
    const [check, row] = await Promise.all([
      this.view([orderId]),
      this.prisma.fraudOrderCheck.findUnique({ where: { orderId } }),
    ]);
    const [summary] = check;
    if (!summary || !row) {
      throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'no check for this order' });
    }
    const { accountId } = row;
    const [account, orders, deliveredOrders, parts, tries] = await Promise.all([
      this.prisma.account.findUnique({
        where: { id: accountId },
        select: { createdAt: true, buyerStatus: true },
      }),
      this.prisma.order.count({ where: { accountId } }),
      this.prisma.order.count({
        where: { accountId, subOrders: { some: { status: 'delivered' } } },
      }),
      this.prisma.subOrder.findMany({
        where: { orderId },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          sellerNameSnapshot: true,
          kind: true,
          status: true,
          lines: { select: { titleSnapshot: true, qty: true }, orderBy: { id: 'asc' } },
        },
      }),
      this.prisma.fraudCardAttempt.findMany({
        where: {
          accountId,
          createdAt: { gte: new Date(row.createdAt.getTime() - DAY_MS), lte: row.createdAt },
        },
        orderBy: { createdAt: 'desc' },
        take: CARD_TRIES_SHOWN,
      }),
    ]);
    return {
      ...summary,
      note: row.note,
      buyer: {
        since: account?.createdAt.toISOString() ?? null,
        status: account?.buyerStatus ?? null,
        orders,
        deliveredOrders,
      },
      parts: parts.map((p) => ({
        id: p.id,
        sellerName: p.sellerNameSnapshot,
        kind: p.kind,
        status: p.status,
        items: p.lines.map((l) => ({ title: lineTitle(l.titleSnapshot), qty: l.qty })),
      })),
      cardTries: tries.map((t) => ({
        at: t.createdAt.toISOString(),
        result: t.result,
        declineCode: t.declineCode,
      })),
    };
  }

  async approve(
    actor: Actor,
    orderId: string,
    note: string | null,
    meta: RequestMeta,
  ): Promise<AdminFraudDecisionResponse> {
    await this.holds.approve({ orderId, accountId: actor.accountId, note }, meta);
    return { check: await this.get(orderId), buyerSuspended: null };
  }

  /** FR-P6. The permission is checked before anything is cancelled. */
  async cancel(
    actor: Actor,
    orderId: string,
    body: AdminFraudCancelBody,
    meta: RequestMeta,
  ): Promise<AdminFraudDecisionResponse> {
    if (body.suspendBuyer && !can(actor, Permission.BUYER_SUSPEND)) {
      throw new AppError('FORBIDDEN', 403, { detail: 'not allowed to suspend a buyer' });
    }
    await this.holds.cancel({ orderId, accountId: actor.accountId, note: body.note }, meta);
    const buyerSuspended = body.suspendBuyer
      ? await this.suspend(actor, orderId, body.note, meta)
      : null;
    return { check: await this.get(orderId), buyerSuspended };
  }

  /** The order is already cancelled, so a refusal here is told, not thrown. */
  private async suspend(
    actor: Actor,
    orderId: string,
    reason: string,
    meta: RequestMeta,
  ): Promise<boolean> {
    const { accountId } = await this.prisma.fraudOrderCheck.findUniqueOrThrow({
      where: { orderId },
      select: { accountId: true },
    });
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: { updatedAt: true, buyerStatus: true },
    });
    if (!account) return false;
    if (account.buyerStatus === 'suspended' || account.buyerStatus === 'banned') return true;
    try {
      await this.buyers.act(
        actor,
        accountId,
        {
          action: 'suspend',
          reason,
          noteToBuyer: undefined,
          cancelOpenParcels: false,
          expectedUpdatedAt: account.updatedAt.toISOString(),
        },
        meta,
      );
      return true;
    } catch (err) {
      this.logger.warn({ err, orderId }, 'buyer not suspended after a cancelled check');
      return false;
    }
  }

  async settings(): Promise<AdminFraudSettingsResponse> {
    const since = new Date(Date.now() - 30 * DAY_MS);
    const [rows, strong, checked, signs] = await Promise.all([
      this.prisma.fraudSetting.findMany(),
      this.prisma.fraudOrderCheck.count({ where: { createdAt: { gte: since }, wouldHold: true } }),
      this.prisma.fraudOrderCheck.count({ where: { createdAt: { gte: since } } }),
      this.prisma.$queryRaw<
        { code: FraudSignCode; found: number; approved: number; cancelled: number }[]
      >`
        SELECT x->>'code' AS code, COUNT(*)::int AS found,
          COUNT(*) FILTER (WHERE c.state = 'approved' AND a.id IS NOT NULL)::int AS approved,
          COUNT(*) FILTER (WHERE c.state = 'cancelled' AND a.id IS NOT NULL)::int AS cancelled
        FROM fraud.order_check c
        CROSS JOIN LATERAL jsonb_array_elements(c.signs) x
        LEFT JOIN identity.account a ON a.id = c.decided_by AND a.plane = 'staff'
        WHERE c.created_at >= ${since}
        GROUP BY 1 ORDER BY 1`,
    ]);
    const names = await this.staffEmails(rows.map((r) => r.updatedBy));
    const limits = fraudLimits(rows);
    return {
      settings: FRAUD_SETTING_KEYS.map((key): AdminFraudSetting => {
        const row = rows.find((r) => r.key === key);
        return {
          key,
          ...limits[key],
          updatedAt: row?.updatedAt.toISOString() ?? null,
          updatedByName: row?.updatedBy ? (names.get(row.updatedBy) ?? null) : null,
        };
      }),
      last30Days: { strong, checked },
      signs,
    };
  }

  /** FR-Q1, from the daily rollup: the last 7 days with today against the 28 days before. */
  async salesJumps(): Promise<AdminFraudSalesJumpsResponse> {
    const rows = await this.prisma.$queryRaw<
      { sellerId: string; name: string; week: bigint; before: bigint }[]
    >`
      WITH today AS (SELECT (now() AT TIME ZONE 'UTC')::date AS d), sales AS (
        SELECT r.seller_id,
          COALESCE(SUM(r.gross_sales_minor) FILTER (WHERE r.day > today.d - 7), 0)::bigint AS week,
          COALESCE(SUM(r.gross_sales_minor) FILTER (WHERE r.day <= today.d - 7), 0)::bigint AS before
        FROM report.daily_seller r, today
        WHERE r.day > today.d - 35 AND r.day <= today.d
        GROUP BY r.seller_id
      )
      SELECT s.seller_id AS "sellerId", COALESCE(h.display_name, l.legal_name) AS name,
        s.week, s.before
      FROM sales s
      JOIN seller.seller l ON l.id = s.seller_id
      LEFT JOIN seller.shop h ON h.seller_id = s.seller_id
      WHERE s.week > ${FRAUD_JUMP_MIN_MINOR} AND s.week * 4 >= s.before * ${FRAUD_JUMP_FACTOR}
      ORDER BY s.week DESC
      LIMIT ${JUMPS_SHOWN}`;
    return {
      shops: rows.map((r) => ({
        sellerId: r.sellerId,
        name: r.name,
        weekMinor: Number(r.week),
        averageWeekMinor: Math.round(Number(r.before) / 4),
      })),
    };
  }

  async setSetting(
    actor: Actor,
    key: FraudSettingKey,
    body: AdminFraudSettingUpdateBody,
    meta: RequestMeta,
  ): Promise<AdminFraudSetting> {
    if (!isFraudValueAllowed(key, body.value)) {
      const { min, max } = FRAUD_SETTINGS[key];
      throw new AppError('VALIDATION_ERROR', 422, { detail: `value must be ${min} to ${max}` });
    }
    const row = await this.prisma.$transaction(async (tx) => {
      // Also covers the first change, when there is no row to lock yet.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`fraud-setting:${key}`}))`;
      const before = await tx.fraudSetting.findUnique({ where: { key } });
      if ((before?.updatedAt.toISOString() ?? null) !== body.expectedUpdatedAt) {
        throw AppError.conflict('CONFLICT', 'the limit was changed meanwhile');
      }
      const start = fraudLimits(before ? [before] : [])[key];
      const data = { enabled: body.enabled, value: body.value, updatedBy: actor.accountId };
      const after = await tx.fraudSetting.upsert({
        where: { key },
        create: { key, ...data },
        update: data,
      });
      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: key === 'holds' ? 'fraud.holds_switched' : 'fraud.limit_changed',
          targetType: 'fraud_setting',
          targetId: key,
          before: { ...start },
          after: { enabled: after.enabled, value: after.value },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return after;
    });
    const names = await this.staffEmails([row.updatedBy]);
    return {
      key,
      enabled: row.enabled,
      value: row.value,
      updatedAt: row.updatedAt.toISOString(),
      updatedByName: row.updatedBy ? (names.get(row.updatedBy) ?? null) : null,
    };
  }

  /** Rows in the order of `ids`; an id without a check is left out. */
  private async view(ids: string[]): Promise<AdminFraudCheck[]> {
    if (ids.length === 0) return [];
    const [checks, orders, parts] = await Promise.all([
      this.prisma.fraudOrderCheck.findMany({ where: { orderId: { in: ids } } }),
      this.prisma.order.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          orderNumber: true,
          currency: true,
          grandTotalMinor: true,
          paymentMethodType: true,
        },
      }),
      this.prisma.subOrder.findMany({
        where: { orderId: { in: ids } },
        select: { id: true, orderId: true },
      }),
    ]);
    const holds = await this.prisma.paymentAuthorization.findMany({
      where: {
        subOrderId: { in: parts.map((p) => p.id) },
        status: 'authorized',
        authExpiresAt: { not: null },
      },
      select: { subOrderId: true, authExpiresAt: true },
    });
    const buyers = await this.prisma.account.findMany({
      where: { id: { in: checks.map((c) => c.accountId) }, deletedAt: null },
      select: { id: true, email: true },
    });
    const staff = await this.staffEmails(checks.map((c) => c.decidedBy));
    return ids.flatMap((id): AdminFraudCheck[] => {
      const c = checks.find((x) => x.orderId === id);
      const o = orders.find((x) => x.id === id);
      if (!c || !o) return [];
      const mine = new Set(parts.filter((p) => p.orderId === id).map((p) => p.id));
      const ends = holds
        .filter((h) => mine.has(h.subOrderId))
        .flatMap((h) => (h.authExpiresAt ? h.authExpiresAt.getTime() : []));
      const signs = fraudSignSchema.array().safeParse(c.signs);
      return [
        {
          orderId: id,
          orderNumber: o.orderNumber,
          buyerId: c.accountId,
          buyerEmail: buyers.find((b) => b.id === c.accountId)?.email ?? null,
          totalMinor: Number(o.grandTotalMinor),
          currency: o.currency,
          paymentMethodType: o.paymentMethodType,
          state: c.state,
          wouldHold: c.wouldHold,
          signs: signs.success ? signs.data : [],
          createdAt: c.createdAt.toISOString(),
          deadlineAt: c.deadlineAt?.toISOString() ?? null,
          cardHoldEndsAt: ends.length > 0 ? new Date(Math.min(...ends)).toISOString() : null,
          decidedAt: c.decidedAt?.toISOString() ?? null,
          decidedByName: c.decidedBy ? (staff.get(c.decidedBy) ?? null) : null,
        },
      ];
    });
  }

  /** Staff only: a buyer who cancelled the order is not shown as the one who decided. */
  private async staffEmails(ids: (string | null)[]): Promise<Map<string, string>> {
    const known = ids.filter((i): i is string => i !== null);
    if (known.length === 0) return new Map();
    const rows = await this.prisma.account.findMany({
      where: { id: { in: known }, plane: 'staff' },
      select: { id: true, email: true },
    });
    return new Map(rows.map((r) => [r.id, r.email]));
  }
}

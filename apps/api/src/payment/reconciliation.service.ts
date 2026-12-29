import { Injectable } from '@nestjs/common';
import type { Actor } from '@shopnetic/auth';
import {
  type ListReconciliationIssuesQuery,
  type ReconciliationIssueKind,
  type ReconciliationIssueView,
  type ReconciliationOurRefKind,
  type ResolveReconciliationIssueRequest,
} from '@shopnetic/contracts';
import type { Prisma, ReconciliationIssue } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { auditRecordFor } from '../audit/audit-record-for.js';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { afterCursor } from '../reviews/after-cursor.js';

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

const STRIPE_TEST_DASHBOARD_PREFIXES: ReadonlyArray<[string, string]> = [
  ['ch_', 'https://dashboard.stripe.com/test/payments/'],
  ['py_', 'https://dashboard.stripe.com/test/payments/'],
  ['pi_', 'https://dashboard.stripe.com/test/payments/'],
  ['re_', 'https://dashboard.stripe.com/test/refunds/'],
  ['du_', 'https://dashboard.stripe.com/test/disputes/'],
  ['dp_', 'https://dashboard.stripe.com/test/disputes/'],
  // plan/33 TX-T19: Stripe Tax transactions (sale and reversal).
  ['tax_', 'https://dashboard.stripe.com/test/tax/transactions/'],
];

export function buildStripeTestDashboardUrl(providerRef: string | null): string | null {
  if (!providerRef) return null;
  for (const [prefix, baseUrl] of STRIPE_TEST_DASHBOARD_PREFIXES) {
    if (providerRef.startsWith(prefix)) {
      return `${baseUrl}${encodeURIComponent(providerRef)}`;
    }
  }
  return null;
}

interface OrderLinkInfo {
  orderId: string;
  orderNumber: string;
  subOrderId: string;
  ourRefKind: ReconciliationOurRefKind;
}

@Injectable()
export class ReconciliationService {
  private readonly record: ReturnType<typeof auditRecordFor>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {
    this.record = auditRecordFor(this.audit, 'reconciliation_issue');
  }

  private async resolveOrderLinks(ourRefs: string[]): Promise<Map<string, OrderLinkInfo>> {
    const out = new Map<string, OrderLinkInfo>();
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const uuidRefs = ourRefs.filter((r) => uuidRe.test(r));
    if (uuidRefs.length === 0) return out;

    const [captures, refunds, chargebacks, parcels] = await Promise.all([
      this.prisma.paymentCapture.findMany({
        where: { id: { in: uuidRefs } },
        select: { id: true, subOrderId: true },
      }),
      this.prisma.paymentRefund.findMany({
        where: { id: { in: uuidRefs } },
        select: { id: true, subOrderId: true },
      }),
      this.prisma.chargeback.findMany({
        where: { id: { in: uuidRefs } },
        select: { id: true, subOrderId: true },
      }),
      // plan/33 TX-T15: tax issues point at the parcel itself.
      this.prisma.subOrder.findMany({
        where: { id: { in: uuidRefs } },
        select: { id: true },
      }),
    ]);

    const subOrderByOurRef = new Map<
      string,
      { subOrderId: string; ourRefKind: ReconciliationOurRefKind }
    >();
    for (const c of captures) {
      subOrderByOurRef.set(c.id, { subOrderId: c.subOrderId, ourRefKind: 'capture' });
    }
    for (const r of refunds) {
      subOrderByOurRef.set(r.id, { subOrderId: r.subOrderId, ourRefKind: 'refund' });
    }
    for (const cb of chargebacks) {
      subOrderByOurRef.set(cb.id, { subOrderId: cb.subOrderId, ourRefKind: 'chargeback' });
    }
    for (const p of parcels) {
      subOrderByOurRef.set(p.id, { subOrderId: p.id, ourRefKind: 'sub_order' });
    }

    const subOrderIds = Array.from(
      new Set(Array.from(subOrderByOurRef.values(), (v) => v.subOrderId)),
    );
    if (subOrderIds.length === 0) return out;

    const subOrders = await this.prisma.subOrder.findMany({
      where: { id: { in: subOrderIds } },
      select: {
        id: true,
        orderId: true,
        order: { select: { orderNumber: true } },
      },
    });
    const subOrderInfo = new Map(
      subOrders.map((s) => [
        s.id,
        { orderId: s.orderId, orderNumber: s.order.orderNumber, subOrderId: s.id },
      ]),
    );

    for (const [ourRef, refMeta] of subOrderByOurRef) {
      const info = subOrderInfo.get(refMeta.subOrderId);
      if (info) {
        out.set(ourRef, { ...info, ourRefKind: refMeta.ourRefKind });
      }
    }
    return out;
  }

  private serialize(
    row: ReconciliationIssue & { resolvedByAccount?: { email: string } | null },
    orderLinks: Map<string, OrderLinkInfo>,
  ): ReconciliationIssueView {
    const link = row.ourRef ? orderLinks.get(row.ourRef) : undefined;
    return {
      id: row.id,
      kind: row.kind as ReconciliationIssueKind,
      providerRef: row.providerRef,
      ourRef: row.ourRef,
      ourRefKind: link?.ourRefKind ?? null,
      expectedMinor: row.expectedMinor !== null ? Number(row.expectedMinor) : null,
      actualMinor: row.actualMinor !== null ? Number(row.actualMinor) : null,
      currency: row.currency.trim(),
      day: row.day.toISOString().slice(0, 10),
      detectedAt: row.detectedAt.toISOString(),
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
      resolvedByAccountId: row.resolvedBy,
      resolvedByName: row.resolvedByAccount?.email ?? null,
      note: row.note,
      updatedAt: row.updatedAt.toISOString(),
      orderId: link?.orderId ?? null,
      orderNumber: link?.orderNumber ?? null,
      subOrderId: link?.subOrderId ?? null,
      stripeDashboardUrl: buildStripeTestDashboardUrl(row.providerRef),
    };
  }

  async list(query: ListReconciliationIssuesQuery): Promise<{
    items: ReconciliationIssueView[];
    nextCursor: string | null;
  }> {
    const limit = Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const where: Prisma.ReconciliationIssueWhereInput = {
      ...(query.status === 'open'
        ? { resolvedAt: null }
        : query.status === 'resolved'
          ? { resolvedAt: { not: null } }
          : {}),
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.day ? { day: new Date(`${query.day}T00:00:00.000Z`) } : {}),
    };

    const rows = await this.prisma.reconciliationIssue.findMany({
      where: { ...where, ...afterCursor(query.cursor).where },
      take: limit + 1,
      ...afterCursor(query.cursor).page,
      orderBy: [
        // Not among open ones: the last one shown would jump to the end once it is resolved.
        ...(query.status === 'open'
          ? []
          : [{ resolvedAt: { sort: 'asc' as const, nulls: 'first' as const } }]),
        { detectedAt: 'desc' },
        { id: 'desc' },
      ],
      include: {
        resolvedByAccount: { select: { email: true } },
      },
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? (page[page.length - 1]?.id ?? null) : null;

    const ourRefs = page.map((r) => r.ourRef).filter((v): v is string => v !== null);
    const orderLinks = await this.resolveOrderLinks(ourRefs);

    return {
      items: page.map((r) => this.serialize(r, orderLinks)),
      nextCursor,
    };
  }

  async getById(id: string): Promise<ReconciliationIssueView> {
    const row = await this.prisma.reconciliationIssue.findUnique({
      where: { id },
      include: {
        resolvedByAccount: { select: { email: true } },
      },
    });
    if (!row) {
      throw new AppError('NOT_FOUND', 404, { detail: 'reconciliation issue not found' });
    }
    const orderLinks = row.ourRef ? await this.resolveOrderLinks([row.ourRef]) : new Map();
    return this.serialize(row, orderLinks);
  }

  async resolve(
    id: string,
    body: ResolveReconciliationIssueRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<ReconciliationIssueView> {
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; resolvedAt: Date | null; updatedAt: Date }>
      >`
        SELECT
          "id",
          "resolved_at" AS "resolvedAt",
          "updated_at" AS "updatedAt"
        FROM "payment"."reconciliation_issue"
        WHERE "id" = ${id}::uuid
        FOR UPDATE
      `;
      const existing = locked[0];
      if (!existing) {
        throw new AppError('NOT_FOUND', 404, { detail: 'reconciliation issue not found' });
      }
      if (existing.resolvedAt !== null) {
        throw AppError.conflict('CONFLICT', 'reconciliation issue is already resolved');
      }
      if (existing.updatedAt.toISOString() !== body.expectedUpdatedAt) {
        throw AppError.conflict('CONFLICT', 'reconciliation issue was modified concurrently');
      }

      const res = await tx.reconciliationIssue.updateMany({
        where: {
          id,
          resolvedAt: null,
        },
        data: {
          resolvedAt: now,
          resolvedBy: actor.accountId,
          note: body.note,
          updatedAt: now,
        },
      });
      if (res.count === 0) {
        throw AppError.conflict('CONFLICT', 'reconciliation issue was modified concurrently');
      }

      const row = await tx.reconciliationIssue.findUniqueOrThrow({
        where: { id },
        include: {
          resolvedByAccount: { select: { email: true } },
        },
      });

      await this.record(
        actor,
        'payment.reconciliation_resolved',
        id,
        meta,
        {
          before: { resolvedAt: null },
          after: {
            kind: row.kind,
            providerRef: row.providerRef,
            ourRef: row.ourRef,
            expectedMinor: row.expectedMinor !== null ? Number(row.expectedMinor) : null,
            actualMinor: row.actualMinor !== null ? Number(row.actualMinor) : null,
            note: row.note,
            resolvedAt: row.resolvedAt?.toISOString() ?? null,
          },
          reason: body.note,
        },
        tx,
      );

      return row;
    });

    const orderLinks = updated.ourRef
      ? await this.resolveOrderLinks([updated.ourRef])
      : new Map<string, OrderLinkInfo>();
    return this.serialize(updated, orderLinks);
  }
}

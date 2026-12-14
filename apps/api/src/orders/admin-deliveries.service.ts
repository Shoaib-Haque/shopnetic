import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  DELIVERY_OVERDUE_DAYS,
  addressViewSchema,
  type AdminParcel,
  type AdminParcelListQuery,
  type AdminParcelPage,
  type AdminParcelView,
  type DeliveryStaff,
  type ParcelPayment,
  type ReassignRequest,
} from '@shopnetic/contracts';
import { cashDueMinor } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { paginate } from '../common/pagination.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { parcelPayments } from './parcel-payment.js';

const include = {
  replacementOf: { select: { returnNumber: true } },
  order: { select: { orderNumber: true, shippingAddress: true, paymentMethodType: true } },
  parcel: {
    include: {
      attempts: { where: { reason: { not: null } }, orderBy: { attemptNo: 'asc' } },
    },
  },
} satisfies Prisma.SubOrderInclude;

type ParcelRow = Prisma.SubOrderGetPayload<{ include: typeof include }>;
type Refund = NonNullable<AdminParcel['refund']>;

/** Staff with `order:manage` see every parcel and can move it to someone else (plan/42 OL-D4). */
@Injectable()
export class AdminDeliveriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentOperationsService,
  ) {}

  async list(query: AdminParcelListQuery): Promise<AdminParcelPage> {
    const [active, attention, waiting_pickup, overdue] = await Promise.all([
      this.where('active'),
      this.where('attention'),
      this.where('waiting_pickup'),
      this.where('overdue'),
    ]);
    const whereMap: Record<AdminParcelView, Prisma.SubOrderWhereInput> = {
      active,
      attention,
      waiting_pickup,
      overdue,
    };
    const where = whereMap[query.view];

    const [pageResult, activeCount, attentionCount, waitingCount, overdueCount] = await Promise.all(
      [
        query.view === 'waiting_pickup'
          ? this.listWaitingPickup(query.limit, query.cursor)
          : this.listById(where, query.view === 'overdue', query.limit, query.cursor),
        this.prisma.subOrder.count({ where: active }),
        this.prisma.subOrder.count({ where: attention }),
        this.prisma.subOrder.count({ where: waiting_pickup }),
        this.prisma.subOrder.count({ where: overdue }),
      ],
    );
    return {
      data: await this.views(pageResult.page),
      nextCursor: pageResult.nextCursor,
      counts: {
        active: activeCount,
        attention: attentionCount,
        waiting_pickup: waitingCount,
        overdue: overdueCount,
      },
    };
  }

  private async listById(
    where: Prisma.SubOrderWhereInput,
    oldestFirst: boolean,
    limit: number,
    cursor?: string,
  ): Promise<{ page: ParcelRow[]; nextCursor: string | null }> {
    const rows = await this.prisma.subOrder.findMany({
      where: cursor
        ? { AND: [where, { id: oldestFirst ? { gt: cursor } : { lt: cursor } }] }
        : where,
      include,
      orderBy: { id: oldestFirst ? 'asc' : 'desc' },
      take: limit + 1,
    });
    const { page, nextCursor } = paginate(rows, limit);
    return { page, nextCursor: nextCursor ?? null };
  }

  /**
   * Waiting for pickup sorts by auth hold expiry ascending (nulls last, then id) with a
   * keyset cursor on `(auth_expires_at, id)` so the earliest expiring card holds surface first.
   */
  private async listWaitingPickup(
    limit: number,
    cursor?: string,
  ): Promise<{ page: ParcelRow[]; nextCursor: string | null }> {
    const parsedCursor = parsePickupCursor(cursor);
    const cursorClause = parsedCursor
      ? parsedCursor.authExpiresIso === null
        ? Prisma.sql`AND pa."auth_expires_at" IS NULL AND s."id" > ${parsedCursor.id}::uuid`
        : Prisma.sql`AND (
            pa."auth_expires_at" > ${parsedCursor.authExpiresIso}::timestamptz
            OR (pa."auth_expires_at" = ${parsedCursor.authExpiresIso}::timestamptz AND s."id" > ${parsedCursor.id}::uuid)
            OR pa."auth_expires_at" IS NULL
          )`
      : Prisma.empty;

    const idRows = await this.prisma.$queryRaw<{ id: string; auth_expires_iso: string | null }[]>(
      Prisma.sql`
        SELECT
          s."id",
          to_char(pa."auth_expires_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "auth_expires_iso"
        FROM "orders"."sub_order" s
        JOIN "orders"."parcel" p ON p."sub_order_id" = s."id"
        LEFT JOIN "payment"."authorization" pa ON pa."sub_order_id" = s."id"
        WHERE s."status" = 'packed'
          ${cursorClause}
        ORDER BY pa."auth_expires_at" ASC NULLS LAST, s."id" ASC
        LIMIT ${limit + 1}
      `,
    );

    const hasMore = idRows.length > limit;
    const slice = hasMore ? idRows.slice(0, limit) : idRows;
    if (slice.length === 0) return { page: [], nextCursor: null };

    const ids = slice.map((r) => r.id);
    const rows = await this.prisma.subOrder.findMany({
      where: { id: { in: ids } },
      include,
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const page = ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    const last = slice.at(-1);
    const nextCursor = hasMore && last ? `${last.auth_expires_iso ?? 'null'}|${last.id}` : null;
    return { page, nextCursor };
  }

  /**
   * attention: finished without the buyer's code and not checked yet, or the bank refused the refund.
   * waiting_pickup: packed and not picked up yet (red 48h before hold expiry).
   * overdue: picked up 5+ days ago and still not delivered.
   */
  private async where(view: AdminParcelView): Promise<Prisma.SubOrderWhereInput> {
    if (view === 'active') {
      return { status: { in: ['packed', 'picked_up', 'returning'] }, parcel: { isNot: null } };
    }
    if (view === 'waiting_pickup') {
      return { status: 'packed', parcel: { isNot: null } };
    }
    if (view === 'overdue') {
      const cutoff = new Date(Date.now() - DELIVERY_OVERDUE_DAYS * 86_400_000);
      return { status: 'picked_up', pickedUpAt: { lte: cutoff }, parcel: { isNot: null } };
    }
    const failed = await this.prisma.paymentRefund.findMany({
      where: { status: 'failed', returnId: null },
      select: { subOrderId: true },
    });
    return {
      parcel: { isNot: null },
      OR: [
        { parcel: { is: { flaggedAt: { not: null }, flagCheckedAt: null } } },
        { id: { in: failed.map((r) => r.subOrderId) } },
      ],
    };
  }

  async get(id: string): Promise<AdminParcel> {
    const row = await this.prisma.subOrder.findUnique({ where: { id }, include });
    const [view] = row?.parcel ? await this.views([row]) : [];
    if (!view) throw notFound();
    return view;
  }

  /** Active delivery staff, the only ones a parcel can be given to. */
  async staff(): Promise<DeliveryStaff[]> {
    return this.prisma.account.findMany({
      where: deliveryStaff(),
      select: { id: true, email: true },
      orderBy: { email: 'asc' },
    });
  }

  async reassign(
    actor: Actor,
    id: string,
    body: ReassignRequest,
    meta: RequestMeta,
  ): Promise<AdminParcel> {
    const { staffAccountId: to, expectedAssignedTo } = body;
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${id}::uuid FOR UPDATE`,
      );
      const sub = await tx.subOrder.findUnique({
        where: { id },
        select: {
          status: true,
          commissionMinor: true,
          parcel: { select: { assignedTo: true } },
          order: { select: { paymentMethodType: true } },
        },
      });
      if (!sub?.parcel) throw notFound();
      const from = sub.parcel.assignedTo;
      // The answer to the first request was lost.
      if (from === to) return;
      if (from !== expectedAssignedTo) {
        throw AppError.conflict('CONFLICT', 'the parcel was reassigned; reload and try again');
      }
      const open =
        sub.status === 'packed' || sub.status === 'picked_up' || sub.status === 'returning';
      // After pickup somebody always has the box.
      if (!open || (to === null && sub.status !== 'packed')) {
        throw new AppError('INVALID_TRANSITION', 409, { detail: `the parcel is ${sub.status}` });
      }
      if (sub.status === 'packed' && sub.order.paymentMethodType === 'card') {
        const payment = (await parcelPayments(tx, [id])).get(id);
        // The settle job gives the parcel to whoever it is assigned to.
        if (payment === 'checking') {
          throw AppError.conflict('PAYMENT_PENDING', 'the payment is being checked');
        }
        if (to !== null && (payment === 'blocked' || sub.commissionMinor === null)) {
          throw new AppError('INVALID_TRANSITION', 409, { detail: 'the payment cannot be made' });
        }
      }
      if (to !== null) {
        const ok = await tx.account.count({ where: { ...deliveryStaff(), id: to } });
        if (ok === 0) throw new AppError('NOT_FOUND', 404, { detail: 'no such delivery staff' });
      }
      await tx.parcel.update({
        where: { subOrderId: id },
        data: { assignedTo: to, assignedAt: to === null ? null : new Date() },
      });
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'orders.parcel_reassigned',
          targetType: 'sub_order',
          targetId: id,
          before: { assignedTo: from },
          after: { assignedTo: to },
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });
    return this.get(id);
  }

  async reassignReturn(
    actor: Actor,
    id: string,
    body: ReassignRequest,
    meta: RequestMeta,
  ): Promise<{ id: string; status: string; assignedTo: string | null }> {
    const { staffAccountId: to, expectedAssignedTo } = body;
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "orders"."return_request" WHERE "id" = ${id}::uuid FOR UPDATE`,
      );
      const ret = await tx.returnRequest.findUnique({
        where: { id },
        select: { id: true, status: true, assignedTo: true, sendBackPickedUpAt: true },
      });
      if (!ret) throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
      const from = ret.assignedTo;
      if (from === to) return { id: ret.id, status: ret.status, assignedTo: ret.assignedTo };
      if (from !== expectedAssignedTo) {
        throw AppError.conflict('CONFLICT', 'the return was reassigned; reload and try again');
      }
      const open =
        ret.status === 'approved' ||
        ret.status === 'pickup_assigned' ||
        ret.status === 'in_transit' ||
        ret.status === 'sending_back';
      // Somebody always has the items once they are picked up (from the buyer or the seller).
      const carrying =
        ret.status === 'in_transit' ||
        (ret.status === 'sending_back' && ret.sendBackPickedUpAt !== null);
      if (!open || (to === null && carrying)) {
        throw new AppError('INVALID_TRANSITION', 409, { detail: `the return is ${ret.status}` });
      }
      if (to !== null) {
        const count = await tx.account.count({ where: { ...deliveryStaff(), id: to } });
        if (count === 0) throw new AppError('NOT_FOUND', 404, { detail: 'no such delivery staff' });
      }
      const nextStatus =
        ret.status === 'sending_back'
          ? 'sending_back'
          : to === null
            ? 'approved'
            : ret.status === 'approved'
              ? 'pickup_assigned'
              : ret.status;
      const updated = await tx.returnRequest.update({
        where: { id },
        data: {
          assignedTo: to,
          assignedAt: to === null ? null : new Date(),
          status: nextStatus,
        },
        select: { id: true, status: true, assignedTo: true },
      });
      await tx.returnEvent.create({
        data: {
          returnId: id,
          type: 'return.reassigned',
          payload: { from, to },
          actorType: 'staff',
          actorAccountId: actor.accountId,
        },
      });
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'orders.return_reassigned',
          targetType: 'return_request',
          targetId: id,
          before: { assignedTo: from },
          after: { assignedTo: to },
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
      return updated;
    });
  }

  /** An admin looked at a parcel delivered without the buyer's code (OL-7a). Asked twice = once. */
  async checkFlag(actor: Actor, id: string, meta: RequestMeta): Promise<AdminParcel> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${id}::uuid FOR UPDATE`,
      );
      const parcel = await tx.parcel.findUnique({ where: { subOrderId: id } });
      if (!parcel) throw notFound();
      if (parcel.flagCheckedAt !== null) return;
      if (parcel.flaggedAt === null) {
        throw new AppError('INVALID_TRANSITION', 409, { detail: 'the parcel is not flagged' });
      }
      const now = new Date();
      await tx.parcel.update({
        where: { subOrderId: id },
        data: { flagCheckedAt: now, flagCheckedBy: actor.accountId },
      });
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'orders.parcel_flag_checked',
          targetType: 'sub_order',
          targetId: id,
          after: { flagCheckedAt: now.toISOString() },
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });
    return this.get(id);
  }

  /** Only a refund the bank has refused; the amount stays what it was. */
  async retryRefund(actor: Actor, id: string, meta: RequestMeta): Promise<AdminParcel> {
    const refund = await this.prisma.paymentRefund.findFirst({
      where: { subOrderId: id, returnId: null },
    });
    if (!refund) throw notFound();
    const kind = refund.reason;
    if (refund.status !== 'failed' || (kind !== 'full' && kind !== 'buyer_refused')) {
      throw AppError.conflict('CONFLICT', `the refund is ${refund.status}`);
    }
    await this.prisma.auditEvent.create({
      data: {
        actorAccountId: actor.accountId,
        action: 'orders.refund_retried',
        targetType: 'sub_order',
        targetId: id,
        ip: meta.ip ?? null,
        correlationId: meta.correlationId ?? null,
      },
    });
    await this.payments.refund(id, kind, { type: 'staff', accountId: actor.accountId });
    return this.get(id);
  }

  private async views(rows: ParcelRow[]): Promise<AdminParcel[]> {
    const ids = rows.map((r) => r.id);
    const people = new Set(
      rows.flatMap((r) => [
        r.parcel?.assignedTo ?? null,
        ...(r.parcel?.attempts ?? []).map((a) => a.staffAccountId),
      ]),
    );
    people.delete(null);
    const [payments, refunds, auths, accounts] = await Promise.all([
      parcelPayments(this.prisma, ids),
      this.prisma.paymentRefund.findMany({ where: { subOrderId: { in: ids }, returnId: null } }),
      this.prisma.paymentAuthorization.findMany({
        where: { subOrderId: { in: ids } },
        select: { subOrderId: true, authExpiresAt: true },
      }),
      this.prisma.account.findMany({
        where: { id: { in: [...people].filter((p) => p !== null) } },
        select: { id: true, email: true },
      }),
    ]);
    const emails = new Map(accounts.map((a) => [a.id, a.email]));
    const refundOf = new Map(
      refunds.map((r): [string, Refund] => [
        r.subOrderId,
        { status: r.status, amountMinor: Number(r.amountMinor) },
      ]),
    );
    const expiresOf = new Map(auths.map((a) => [a.subOrderId, a.authExpiresAt]));
    return rows.map((row) =>
      toView(
        row,
        payments.get(row.id) ?? 'ok',
        refundOf.get(row.id) ?? null,
        expiresOf.get(row.id) ?? null,
        emails,
      ),
    );
  }
}

function deliveryStaff(): Prisma.AccountWhereInput {
  return {
    plane: 'staff',
    status: 'active',
    deletedAt: null,
    grants: {
      some: {
        role: { permissions: { some: { permission: { key: Permission.ORDER_DELIVER } } } },
      },
    },
  };
}

function notFound(): AppError {
  return new AppError('PARCEL_NOT_FOUND', 404, { detail: 'parcel not found' });
}

function parsePickupCursor(cursor?: string): { authExpiresIso: string | null; id: string } | null {
  if (!cursor) return null;
  const sep = cursor.indexOf('|');
  if (sep === -1) return null;
  const tsRaw = cursor.slice(0, sep);
  const id = cursor.slice(sep + 1);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  if (tsRaw === 'null') return { authExpiresIso: null, id };
  const date = new Date(tsRaw);
  if (Number.isNaN(date.getTime())) return null;
  return { authExpiresIso: tsRaw, id };
}

function toView(
  row: ParcelRow,
  payment: ParcelPayment,
  refund: Refund | null,
  authExpiresAt: Date | null,
  emails: ReadonlyMap<string, string>,
): AdminParcel {
  const to = addressViewSchema
    .pick({ city: true, state: true })
    .safeParse(row.order.shippingAddress);
  const assigned = row.parcel?.assignedTo ?? null;
  return {
    id: row.id,
    replacementOfReturnNumber: row.replacementOf?.returnNumber ?? null,
    walletPaidAll:
      row.order.paymentMethodType === 'cod' &&
      row.replacementOfReturnId === null &&
      cashDueMinor(row) === 0n,
    orderId: row.orderId,
    orderNumber: row.order.orderNumber,
    status: row.status,
    shopName: row.sellerNameSnapshot,
    toCity: to.success ? to.data.city : '',
    toState: to.success ? to.data.state : '',
    paymentMethodType: row.order.paymentMethodType,
    payment,
    packedAt: row.packedAt?.toISOString() ?? null,
    pickedUpAt: row.pickedUpAt?.toISOString() ?? null,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    authExpiresAt: authExpiresAt?.toISOString() ?? null,
    assignedTo: assigned === null ? null : { id: assigned, email: emails.get(assigned) ?? '' },
    attempts: (row.parcel?.attempts ?? []).flatMap((a) =>
      a.reason === null
        ? []
        : [
            {
              attemptNo: a.attemptNo,
              reason: a.reason,
              note: a.note,
              staffEmail: emails.get(a.staffAccountId) ?? null,
              createdAt: a.createdAt.toISOString(),
            },
          ],
    ),
    receivedBy: row.parcel?.receivedBy ?? null,
    withoutCodeReason: row.parcel?.withoutCodeReason ?? null,
    flaggedAt: row.parcel?.flaggedAt?.toISOString() ?? null,
    flagCheckedAt: row.parcel?.flagCheckedAt?.toISOString() ?? null,
    refund,
  };
}

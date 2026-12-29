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
import {
  STAFF_BOX,
  STAFF_BOX_SQL,
  WHOLE_PART_REFUND,
  boxOfPart,
  cashDueMinor,
  isStaffBox,
  type OnRefundTry,
} from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { paginate } from '../common/pagination.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { parcelPayments } from './parcel-payment.js';
import { lockPartOfBox } from './sub-order-change.js';

const include = {
  subOrder: {
    include: {
      replacementOf: { select: { returnNumber: true } },
      order: { select: { orderNumber: true, shippingAddress: true, paymentMethodType: true } },
      _count: { select: { parcels: true } },
    },
  },
  attempts: { where: { reason: { not: null } }, orderBy: { attemptNo: 'asc' } },
} satisfies Prisma.ParcelInclude;

type BoxRow = Prisma.ParcelGetPayload<{ include: typeof include }>;
type Refund = NonNullable<AdminParcel['refund']>;

/**
 * Staff with `order:manage` see every box and can move it to someone else (plan/42 OL-D4). An id here
 * is the id of a box (plan/50 SH2).
 */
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
    const whereMap: Record<AdminParcelView, Prisma.ParcelWhereInput> = {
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
        this.prisma.parcel.count({ where: active }),
        this.prisma.parcel.count({ where: attention }),
        this.prisma.parcel.count({ where: waiting_pickup }),
        this.prisma.parcel.count({ where: overdue }),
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
    where: Prisma.ParcelWhereInput,
    oldestFirst: boolean,
    limit: number,
    cursor?: string,
  ): Promise<{ page: BoxRow[]; nextCursor: string | null }> {
    const rows = await this.prisma.parcel.findMany({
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
  ): Promise<{ page: BoxRow[]; nextCursor: string | null }> {
    const parsedCursor = parsePickupCursor(cursor);
    const cursorClause = parsedCursor
      ? parsedCursor.authExpiresIso === null
        ? Prisma.sql`AND pa."auth_expires_at" IS NULL AND p."id" > ${parsedCursor.id}::uuid`
        : Prisma.sql`AND (
            pa."auth_expires_at" > ${parsedCursor.authExpiresIso}::timestamptz
            OR (pa."auth_expires_at" = ${parsedCursor.authExpiresIso}::timestamptz AND p."id" > ${parsedCursor.id}::uuid)
            OR pa."auth_expires_at" IS NULL
          )`
      : Prisma.empty;

    const idRows = await this.prisma.$queryRaw<{ id: string; auth_expires_iso: string | null }[]>(
      Prisma.sql`
        SELECT
          p."id",
          to_char(pa."auth_expires_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "auth_expires_iso"
        FROM "orders"."parcel" p
        -- A charged hold cannot run out: the part's later boxes have no date.
        LEFT JOIN "payment"."authorization" pa
          ON pa."sub_order_id" = p."sub_order_id" AND pa."status" <> 'captured'
        WHERE p."status" = 'packed'
          AND ${STAFF_BOX_SQL}
          ${cursorClause}
        ORDER BY pa."auth_expires_at" ASC NULLS LAST, p."id" ASC
        LIMIT ${limit + 1}
      `,
    );

    const hasMore = idRows.length > limit;
    const slice = hasMore ? idRows.slice(0, limit) : idRows;
    if (slice.length === 0) return { page: [], nextCursor: null };

    const ids = slice.map((r) => r.id);
    const rows = await this.prisma.parcel.findMany({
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
  private async where(view: AdminParcelView): Promise<Prisma.ParcelWhereInput> {
    // plan/50 SH-T52: the lists of our delivery staff; carrier boxes are on the label list.
    if (view === 'active') {
      return { ...STAFF_BOX, status: { in: ['packed', 'picked_up', 'returning'] } };
    }
    if (view === 'waiting_pickup') {
      return { ...STAFF_BOX, status: 'packed' };
    }
    if (view === 'overdue') {
      const cutoff = new Date(Date.now() - DELIVERY_OVERDUE_DAYS * 86_400_000);
      return { ...STAFF_BOX, status: 'picked_up', pickedUpAt: { lte: cutoff } };
    }
    const failed = await this.prisma.paymentRefund.findMany({
      where: { status: 'failed', returnId: null },
      select: { subOrderId: true, parcelId: true },
    });
    return {
      OR: [
        { flaggedAt: { not: null }, flagCheckedAt: null },
        { id: { in: failed.flatMap((r) => r.parcelId ?? []) } },
        // A refund of the whole part; its first box stands for it.
        {
          boxNo: 1,
          subOrderId: { in: failed.flatMap((r) => (r.parcelId === null ? r.subOrderId : [])) },
        },
      ],
    };
  }

  async get(id: string): Promise<AdminParcel> {
    const row = await this.prisma.parcel.findUnique({ where: { id }, include });
    const [view] = row ? await this.views([row]) : [];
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
      await lockPartOfBox(tx, id);
      const box = await tx.parcel.findUnique({
        where: { id },
        select: {
          status: true,
          way: true,
          assignedTo: true,
          boxNo: true,
          subOrderId: true,
          subOrder: {
            select: {
              commissionMinor: true,
              order: { select: { paymentMethodType: true } },
              _count: { select: { parcels: true } },
            },
          },
        },
      });
      // A carrier box is never given to delivery staff (plan/50 SH-T52).
      if (!box || !isStaffBox(box)) throw notFound();
      const { subOrderId, subOrder: sub } = box;
      const from = box.assignedTo;
      // The answer to the first request was lost.
      if (from === to) return;
      if (from !== expectedAssignedTo) {
        throw AppError.conflict('CONFLICT', 'the parcel was reassigned; reload and try again');
      }
      const open =
        box.status === 'packed' || box.status === 'picked_up' || box.status === 'returning';
      // After pickup somebody always has the box.
      if (!open || (to === null && box.status !== 'packed')) {
        throw new AppError('INVALID_TRANSITION', 409, { detail: `the parcel is ${box.status}` });
      }
      if (box.status === 'packed' && sub.order.paymentMethodType === 'card') {
        const payment = (await parcelPayments(tx, [subOrderId])).get(subOrderId);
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
        where: { id },
        data: { assignedTo: to, assignedAt: to === null ? null : new Date() },
      });
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'orders.parcel_reassigned',
          targetType: 'sub_order',
          targetId: subOrderId,
          before: { assignedTo: from },
          after: { assignedTo: to, ...boxOfPart(box.boxNo, sub._count.parcels) },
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
      await lockPartOfBox(tx, id);
      const parcel = await tx.parcel.findUnique({
        where: { id },
        include: { subOrder: { select: { _count: { select: { parcels: true } } } } },
      });
      if (!parcel) throw notFound();
      if (parcel.flagCheckedAt !== null) return;
      if (parcel.flaggedAt === null) {
        throw new AppError('INVALID_TRANSITION', 409, { detail: 'the parcel is not flagged' });
      }
      const now = new Date();
      await tx.parcel.update({
        where: { id },
        data: { flagCheckedAt: now, flagCheckedBy: actor.accountId },
      });
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'orders.parcel_flag_checked',
          targetType: 'sub_order',
          targetId: parcel.subOrderId,
          after: {
            flagCheckedAt: now.toISOString(),
            ...boxOfPart(parcel.boxNo, parcel.subOrder._count.parcels),
          },
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });
    return this.get(id);
  }

  /** Only a refund the bank has refused; the amount stays what it was. */
  async retryRefund(actor: Actor, id: string, meta: RequestMeta): Promise<AdminParcel> {
    const box = await this.prisma.parcel.findUnique({
      where: { id },
      select: { subOrderId: true, boxNo: true },
    });
    if (!box) throw notFound();
    const { subOrderId } = box;
    const refund = await this.prisma.paymentRefund.findFirst({
      where: { OR: [{ parcelId: id }, { subOrderId, ...WHOLE_PART_REFUND }] },
    });
    if (!refund) throw notFound();
    const kind = refund.reason;
    const isBox = refund.parcelId !== null;
    if (refund.status !== 'failed' || (!isBox && kind !== 'full' && kind !== 'buyer_refused')) {
      throw AppError.conflict('CONFLICT', `the refund is ${refund.status}`);
    }
    const audit: OnRefundTry = async (tx) => {
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'orders.refund_retried',
          targetType: 'sub_order',
          targetId: subOrderId,
          ...(isBox ? { after: { boxNo: box.boxNo } } : {}),
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    };
    const by = { type: 'staff', accountId: actor.accountId } as const;
    if (isBox) await this.payments.boxRefund(refund.id, by, audit);
    else
      await this.payments.refund(subOrderId, kind === 'full' ? 'full' : 'buyer_refused', by, audit);
    return this.get(id);
  }

  private async views(rows: BoxRow[]): Promise<AdminParcel[]> {
    const ids = [...new Set(rows.map((r) => r.subOrderId))];
    const people = new Set(
      rows.flatMap((r) => [r.assignedTo, ...r.attempts.map((a) => a.staffAccountId)]),
    );
    people.delete(null);
    const [payments, refunds, auths, accounts] = await Promise.all([
      parcelPayments(this.prisma, ids),
      this.prisma.paymentRefund.findMany({ where: { subOrderId: { in: ids }, returnId: null } }),
      this.prisma.paymentAuthorization.findMany({
        where: { subOrderId: { in: ids }, status: { not: 'captured' } },
        select: { subOrderId: true, authExpiresAt: true },
      }),
      this.prisma.account.findMany({
        where: { id: { in: [...people].filter((p) => p !== null) } },
        select: { id: true, email: true },
      }),
    ]);
    const emails = new Map(accounts.map((a) => [a.id, a.email]));
    const refundOf = new Map(
      // Of the box itself, or of the whole part.
      refunds.map((r): [string, Refund] => [
        r.parcelId ?? r.subOrderId,
        { status: r.status, amountMinor: Number(r.amountMinor) },
      ]),
    );
    const expiresOf = new Map(auths.map((a) => [a.subOrderId, a.authExpiresAt]));
    return rows.map((row) =>
      toView(
        row,
        payments.get(row.subOrderId) ?? 'ok',
        refundOf.get(row.id) ?? refundOf.get(row.subOrderId) ?? null,
        expiresOf.get(row.subOrderId) ?? null,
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
  box: BoxRow,
  payment: ParcelPayment,
  refund: Refund | null,
  authExpiresAt: Date | null,
  emails: ReadonlyMap<string, string>,
): AdminParcel {
  const row = box.subOrder;
  const to = addressViewSchema
    .pick({ city: true, state: true })
    .safeParse(row.order.shippingAddress);
  const assigned = box.assignedTo;
  return {
    id: box.id,
    boxNo: box.boxNo,
    boxCount: row._count.parcels,
    replacementOfReturnNumber: row.replacementOf?.returnNumber ?? null,
    walletPaidAll:
      row.order.paymentMethodType === 'cod' &&
      row.replacementOfReturnId === null &&
      cashDueMinor(row) === 0n,
    orderId: row.orderId,
    orderNumber: row.order.orderNumber,
    // A waiting box is in no list here; opened by its id it is still with the seller.
    status: box.status === 'waiting' ? 'confirmed' : box.status,
    shopName: row.sellerNameSnapshot,
    toCity: to.success ? to.data.city : '',
    toState: to.success ? to.data.state : '',
    paymentMethodType: row.order.paymentMethodType,
    payment,
    packedAt: box.packedAt?.toISOString() ?? null,
    pickedUpAt: box.pickedUpAt?.toISOString() ?? null,
    deliveredAt: box.deliveredAt?.toISOString() ?? null,
    authExpiresAt: authExpiresAt?.toISOString() ?? null,
    assignedTo: assigned === null ? null : { id: assigned, email: emails.get(assigned) ?? '' },
    attempts: box.attempts.flatMap((a) =>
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
    receivedBy: box.receivedBy,
    withoutCodeReason: box.withoutCodeReason,
    flaggedAt: box.flaggedAt?.toISOString() ?? null,
    flagCheckedAt: box.flagCheckedAt?.toISOString() ?? null,
    refund,
  };
}

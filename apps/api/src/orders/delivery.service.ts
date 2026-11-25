import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import type { Actor } from '@shopnetic/auth';
import {
  addressViewSchema,
  warehouseAddressSchema,
  type DeliveryCounts,
  type DeliveryListQuery,
  type DeliveryPage,
  type DeliveryParcel,
  type DeliveryPlace,
  type ParcelPayment,
  type SubOrderStatus,
} from '@shopnetic/contracts';
import { CAPTURE_MAX_TRIES } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { paginate } from '../common/pagination.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { parcelPayments } from './parcel-payment.js';

const include = {
  order: {
    select: {
      orderNumber: true,
      shippingAddress: true,
      paymentMethodType: true,
      checkoutSessionId: true,
    },
  },
  lines: { select: { offerId: true, qty: true } },
  parcel: true,
} satisfies Prisma.SubOrderInclude;

type ParcelRow = Prisma.SubOrderGetPayload<{ include: typeof include }>;

/** What one staff member carries or is about to fetch. */
const MINE_STATUSES: SubOrderStatus[] = ['packed', 'picked_up', 'returning'];

/**
 * Packed, not taken, and payable: an old order without commission, a hold that has run out or a
 * card declined too often can never be picked up (owner decision 2026-11-25).
 */
const POOL = Prisma.sql`
  FROM "orders"."sub_order" s
  JOIN "orders"."parcel" p ON p."sub_order_id" = s."id"
  JOIN "orders"."order" o ON o."id" = s."order_id"
  LEFT JOIN "payment"."authorization" a ON a."sub_order_id" = s."id"
  LEFT JOIN "payment"."capture" c ON c."sub_order_id" = s."id"
  WHERE s."status" = 'packed'
    AND p."assigned_to" IS NULL
    AND p."parcel_code" IS NOT NULL
    AND (
      o."payment_method_type" = 'cod'
      OR (
        s."commission_minor" IS NOT NULL
        AND a."status" = 'authorized'
        AND (a."auth_expires_at" IS NULL OR a."auth_expires_at" > now())
        AND (c."id" IS NULL OR c."status" <> 'failed' OR c."try_no" < ${CAPTURE_MAX_TRIES})
      )
    )`;

/** Delivery staff (plan/42 section 8, OL-4): shared list, take, pick up with card capture. */
@Injectable()
export class DeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentOperationsService,
  ) {}

  async list(actor: Actor, query: DeliveryListQuery): Promise<DeliveryPage> {
    const mine: Prisma.SubOrderWhereInput = {
      status: { in: MINE_STATUSES },
      parcel: { assignedTo: actor.accountId },
    };
    const [ids, counts] = await Promise.all([
      query.view === 'mine'
        ? this.prisma.subOrder.findMany({
            where: { ...mine, ...(query.cursor ? { id: { gt: query.cursor } } : {}) },
            select: { id: true },
            orderBy: { id: 'asc' },
            take: query.limit + 1,
          })
        : this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
            SELECT s."id" ${POOL}
            ${query.cursor ? Prisma.sql`AND s."id" > ${query.cursor}::uuid` : Prisma.empty}
            ORDER BY s."id" LIMIT ${query.limit + 1}`),
      this.counts(mine),
    ]);
    const rows = await this.prisma.subOrder.findMany({
      where: { id: { in: ids.map((r) => r.id) } },
      include,
      orderBy: { id: 'asc' },
    });
    const { page, nextCursor } = paginate(rows, query.limit);
    return { data: await this.views(actor, page), nextCursor: nextCursor ?? null, counts };
  }

  private async counts(mine: Prisma.SubOrderWhereInput): Promise<DeliveryCounts> {
    const [pool, own] = await Promise.all([
      this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n ${POOL}`),
      this.prisma.subOrder.count({ where: mine }),
    ]);
    return { pickup: pool[0]?.n ?? 0, mine: own };
  }

  /** My own parcel or one that can be taken; everything else is not there. */
  async get(actor: Actor, id: string): Promise<DeliveryParcel> {
    const sub = await this.prisma.subOrder.findUnique({ where: { id }, include });
    const own = sub?.parcel?.assignedTo === actor.accountId && MINE_STATUSES.includes(sub.status);
    if (!sub || (!own && !(await this.inPool(this.prisma, id)))) throw notFound();
    const [view] = await this.views(actor, [sub]);
    if (!view) throw notFound();
    return view;
  }

  private async inPool(
    tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
    id: string,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT s."id" ${POOL} AND s."id" = ${id}::uuid`,
    );
    return rows.length > 0;
  }

  async take(actor: Actor, id: string, meta: RequestMeta): Promise<DeliveryParcel> {
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lock(tx, id);
      const { assignedTo } = sub.parcel;
      // The answer to the first request was lost.
      if (assignedTo === actor.accountId && MINE_STATUSES.includes(sub.status)) return;
      if (assignedTo !== null) {
        throw AppError.conflict('PARCEL_TAKEN', 'another staff member has this parcel');
      }
      if (!(await this.inPool(tx, id))) throw notFound();
      await tx.parcel.update({
        where: { subOrderId: id },
        data: { assignedTo: actor.accountId, assignedAt: new Date() },
      });
      await this.audit(tx, actor, meta, id, 'orders.parcel_taken', {
        assignedTo: actor.accountId,
      });
    });
    return this.get(actor, id);
  }

  /** Gives a parcel back before pickup. */
  async release(actor: Actor, id: string, meta: RequestMeta): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lock(tx, id);
      if (sub.parcel.assignedTo !== actor.accountId) throw notFound();
      if (sub.status !== 'packed') {
        throw new AppError('INVALID_TRANSITION', 409, { detail: `the parcel is ${sub.status}` });
      }
      const capture = await tx.paymentCapture.findUnique({ where: { subOrderId: id } });
      if (capture?.status === 'pending') {
        throw AppError.conflict('PAYMENT_PENDING', 'the payment is being checked');
      }
      await tx.parcel.update({
        where: { subOrderId: id },
        data: { assignedTo: null, assignedAt: null },
      });
      await this.audit(tx, actor, meta, id, 'orders.parcel_released', { assignedTo: null });
    });
  }

  /** The answer says `checking` when the bank did not reply; the settle job then finishes it. */
  async pickup(actor: Actor, id: string, parcelCode: string): Promise<DeliveryParcel> {
    await this.payments.pickup(id, { staffAccountId: actor.accountId, parcelCode });
    return this.get(actor, id);
  }

  /** Same lock as every other change of a parcel. */
  private async lock(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<{ status: SubOrderStatus; parcel: { assignedTo: string | null } }> {
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${id}::uuid FOR UPDATE`,
    );
    const sub = await tx.subOrder.findUnique({
      where: { id },
      select: { status: true, parcel: { select: { assignedTo: true } } },
    });
    if (!sub?.parcel) throw notFound();
    return { status: sub.status, parcel: sub.parcel };
  }

  private async audit(
    tx: Prisma.TransactionClient,
    actor: Actor,
    meta: RequestMeta,
    id: string,
    action: string,
    after: Prisma.InputJsonObject,
  ): Promise<void> {
    await tx.auditEvent.create({
      data: {
        actorAccountId: actor.accountId,
        action,
        targetType: 'sub_order',
        targetId: id,
        after,
        ip: meta.ip ?? null,
        correlationId: meta.correlationId ?? null,
      },
    });
  }

  private async views(actor: Actor, rows: ParcelRow[]): Promise<DeliveryParcel[]> {
    const [payments, places] = await Promise.all([
      parcelPayments(
        this.prisma,
        rows.map((r) => r.id),
      ),
      this.pickupPlaces(rows),
    ]);
    return rows.map((r) => toView(actor, r, payments.get(r.id) ?? 'ok', places.get(r.id) ?? []));
  }

  /** The warehouses the reserved units came from. */
  private async pickupPlaces(rows: ParcelRow[]): Promise<Map<string, DeliveryPlace[]>> {
    const reservations = await this.prisma.stockReservation.findMany({
      where: {
        sessionId: { in: rows.map((r) => r.order.checkoutSessionId) },
        status: 'committed',
      },
      select: {
        sessionId: true,
        offerId: true,
        stock: { select: { warehouse: { select: { id: true, name: true, address: true } } } },
      },
    });
    return new Map(
      rows.map((row) => {
        const offers = new Set(row.lines.map((l) => l.offerId));
        const found = new Map<string, DeliveryPlace>();
        for (const r of reservations) {
          if (r.sessionId !== row.order.checkoutSessionId || !offers.has(r.offerId)) continue;
          const { id, name, address } = r.stock.warehouse;
          const parsed = warehouseAddressSchema.safeParse(address);
          found.set(id, {
            name,
            line1: parsed.success ? parsed.data.line1 : '',
            line2: (parsed.success ? parsed.data.line2 : null) ?? null,
            city: parsed.success ? parsed.data.city : '',
            state: (parsed.success ? parsed.data.state : null) ?? null,
            postalCode: parsed.success ? parsed.data.postalCode : '',
          });
        }
        return [row.id, [...found.values()]];
      }),
    );
  }
}

function notFound(): AppError {
  return new AppError('PARCEL_NOT_FOUND', 404, { detail: 'parcel not found' });
}

function toView(
  actor: Actor,
  row: ParcelRow,
  payment: ParcelPayment,
  pickupPlaces: DeliveryPlace[],
): DeliveryParcel {
  const mine = row.parcel?.assignedTo === actor.accountId;
  const parsed = addressViewSchema
    .pick({
      fullName: true,
      line1: true,
      line2: true,
      city: true,
      state: true,
      postalCode: true,
      phone: true,
    })
    .safeParse(row.order.shippingAddress);
  const to = parsed.success ? parsed.data : null;
  return {
    id: row.id,
    orderNumber: row.order.orderNumber,
    status: row.status,
    shopName: row.sellerNameSnapshot,
    itemCount: row.lines.reduce((n, l) => n + l.qty, 0),
    paymentMethodType: row.order.paymentMethodType,
    packedAt: row.packedAt?.toISOString() ?? null,
    pickupPlaces,
    toCity: to?.city ?? '',
    toState: to?.state ?? '',
    mine,
    assignedAt: mine ? (row.parcel?.assignedAt?.toISOString() ?? null) : null,
    pickedUpAt: row.pickedUpAt?.toISOString() ?? null,
    payment,
    receiver:
      mine && to
        ? {
            name: to.fullName,
            line1: to.line1,
            line2: to.line2 ?? null,
            city: to.city,
            state: to.state,
            postalCode: to.postalCode,
            phone: to.phone ?? null,
          }
        : null,
    parcelCode: mine && row.status !== 'packed' ? (row.parcel?.parcelCode ?? null) : null,
  };
}

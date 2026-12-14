import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import type { Actor } from '@shopnetic/auth';
import {
  DELIVERY_ATTEMPT_GAP_HOURS,
  DELIVERY_CODE_MAX_TRIES,
  addressViewSchema,
  canTransition,
  countsAsUnpaid,
  goesBack,
  warehouseAddressSchema,
  type AttemptFailedRequest,
  type DeliverRequest,
  type DeliveryCounts,
  type DeliveryListQuery,
  type DeliveryPage,
  type DeliveryParcel,
  type DeliveryPlace,
  type ParcelPayment,
  type SubOrderStatus,
} from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import {
  CAPTURE_MAX_TRIES,
  cashDueMinor,
  earnPointsForParcel,
  returnSpentPoints,
  stockSessionOf,
  syncOrderStatus,
  type RefundCall,
} from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { paginate } from '../common/pagination.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DeliveryCodeService } from './delivery-code.service.js';
import { openCash } from './cash.js';
import { parcelPayments } from './parcel-payment.js';

const include = {
  replacementOf: { select: { returnNumber: true } },
  order: {
    select: {
      orderNumber: true,
      shippingAddress: true,
      paymentMethodType: true,
      checkoutSessionId: true,
    },
  },
  lines: { select: { offerId: true, qty: true } },
  parcel: {
    include: {
      attempts: {
        where: { outcome: { not: 'delivered' } },
        orderBy: { attemptNo: 'asc' },
        select: { createdAt: true },
      },
    },
  },
} satisfies Prisma.SubOrderInclude;

type ParcelRow = Prisma.SubOrderGetPayload<{ include: typeof include }>;

type LockedRow = Prisma.SubOrderGetPayload<{
  include: { parcel: true; order: { select: { paymentMethodType: true; accountId: true } } };
}>;
type LockedParcel = Omit<LockedRow, 'parcel'> & { parcel: NonNullable<LockedRow['parcel']> };

/** What one staff member carries or is about to fetch. */
const MINE_STATUSES: SubOrderStatus[] = ['packed', 'picked_up', 'returning'];

/**
 * Packed, not taken, and payable: an old order without commission, a hold that has run out or a
 * card declined too often can never be picked up (owner decision 2026-11-25). A parcel paid wholly
 * with the wallet needs no hold (plan/47 RT4).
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
      -- plan/47 RT4: paid wholly with the wallet, so there is no card hold.
      OR (s."commission_minor" IS NOT NULL AND s."wallet_paid_minor" = s."total_minor")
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
    private readonly codes: DeliveryCodeService,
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
      this.counts(actor, mine),
    ]);
    const rows = await this.prisma.subOrder.findMany({
      where: { id: { in: ids.map((r) => r.id) } },
      include,
      orderBy: { id: 'asc' },
    });
    const { page, nextCursor } = paginate(rows, query.limit);
    return { data: await this.views(actor, page), nextCursor: nextCursor ?? null, counts };
  }

  private async counts(actor: Actor, mine: Prisma.SubOrderWhereInput): Promise<DeliveryCounts> {
    const [pool, own, cash] = await Promise.all([
      this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n ${POOL}`),
      this.prisma.subOrder.count({ where: mine }),
      openCash(this.prisma, actor.accountId),
    ]);
    return { pickup: pool[0]?.n ?? 0, mine: own, cashMinor: cash.totalMinor };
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

  /**
   * Could not be delivered (OL-D9). The third failure, or a reason that is never tried again, sends
   * the parcel back and starts the refund in the same transaction.
   */
  async attemptFailed(
    actor: Actor,
    id: string,
    body: AttemptFailedRequest,
    meta: RequestMeta,
  ): Promise<DeliveryParcel> {
    const { reason, attemptNo } = body;
    const refund = await this.prisma.$transaction(async (tx): Promise<RefundCall | null> => {
      const sub = await this.lockMine(tx, actor, id);
      const last = await tx.deliveryAttempt.findFirst({
        where: { parcelId: sub.parcel.id },
        orderBy: { attemptNo: 'desc' },
      });
      // The answer to the first request was lost.
      if (
        last?.attemptNo === attemptNo &&
        last.staffAccountId === actor.accountId &&
        last.reason === reason
      ) {
        return null;
      }
      if (sub.status !== 'picked_up') {
        throw new AppError('INVALID_TRANSITION', 409, { detail: `the parcel is ${sub.status}` });
      }
      if (attemptNo !== (last?.attemptNo ?? 0) + 1) {
        throw AppError.conflict('CONFLICT', 'the attempts were changed; reload and try again');
      }
      const back = goesBack(reason, attemptNo);
      const tooSoon = last !== null && attemptAllowedAt(last.createdAt) > new Date();
      if (tooSoon && !goesBack(reason, 1)) {
        throw AppError.conflict('ATTEMPT_TOO_SOON', 'the last attempt was a short time ago');
      }
      await tx.deliveryAttempt.create({
        data: {
          parcelId: sub.parcel.id,
          attemptNo,
          staffAccountId: actor.accountId,
          outcome: reason === 'refused' ? 'refused' : 'failed',
          reason,
          note: body.note || null,
        },
      });
      // Every visit gets its own tries.
      await tx.parcel.update({ where: { subOrderId: id }, data: { codeTries: 0 } });
      await this.changed(tx, sub, actor, meta, {
        type: 'attempt_failed',
        name: DomainEvent.SUBORDER_ATTEMPT_FAILED,
        payload: { attemptNo, reason },
        // Staff and admin only; never in the buyer's or seller's event.
        auditOnly: body.note ? { note: body.note } : {},
      });
      if (!back) return null;

      if (
        sub.order.paymentMethodType === 'cod' &&
        sub.replacementOfReturnId === null &&
        countsAsUnpaid(reason, attemptNo)
      ) {
        await tx.codUnpaid.create({
          data: { subOrderId: id, accountId: sub.order.accountId, reason },
        });
      }

      const allowed = canTransition(sub.status, 'returning', 'staff');
      if (!allowed.allowed) throw new AppError('INVALID_TRANSITION', 409, { detail: allowed.code });
      await tx.subOrder.update({ where: { id }, data: { status: 'returning' } });
      // Locks the authorization, so before the order.
      const call = await this.payments.beginRefund(
        tx,
        id,
        reason === 'refused' ? 'buyer_refused' : 'full',
      );
      // CP-D49: the parcel's points go back to the buyer (card and cash on delivery).
      await returnSpentPoints(tx, id);
      await syncOrderStatus(tx, sub.orderId);
      await this.changed(tx, sub, actor, meta, {
        type: 'returning',
        name: DomainEvent.SUBORDER_RETURNING,
        payload: { reason },
        auditOnly: { status: 'returning' },
      });
      return call;
    });
    if (refund) {
      // Not awaited: staff do not wait for the bank.
      void this.payments.finishRefund(refund, { type: 'staff', accountId: actor.accountId });
    }
    return this.get(actor, id);
  }

  /**
   * With the buyer's code, or without it and flagged (OL-D7, OL-D8): no money moves. Cash on
   * delivery: the exact cash, posted in the same transaction.
   */
  async deliver(actor: Actor, id: string, body: DeliverRequest, meta: RequestMeta): Promise<void> {
    const outcome = await this.prisma.$transaction(
      async (tx): Promise<'done' | 'wrong' | 'locked'> => {
        const sub = await this.lockMine(tx, actor, id);
        // The answer to the first request was lost.
        if (sub.status === 'delivered') return 'done';
        const allowed = canTransition(sub.status, 'delivered', 'staff');
        if (!allowed.allowed) {
          throw new AppError('INVALID_TRANSITION', 409, { detail: `the parcel is ${sub.status}` });
        }
        const inCash = 'cashMinor' in body;
        // plan/47 RT5: a replacement parcel is never paid at the door.
        const codSale = sub.order.paymentMethodType === 'cod' && sub.replacementOfReturnId === null;
        // plan/47 RT4: the wallet part was paid at placement; the door takes only the rest. A
        // parcel the wallet paid in full takes no cash and is delivered with the buyer's code.
        const due = cashDueMinor(sub);
        const payInCash = codSale && due > 0n;
        if (inCash !== payInCash) {
          throw AppError.validation([
            { field: 'cashMinor', rule: 'payment_method', message: 'validation.payment_method' },
          ]);
        }
        // No partial payment and no rounding (plan/42 section 3).
        if (inCash && BigInt(body.cashMinor) !== due) {
          throw AppError.validation([
            { field: 'cashMinor', rule: 'exact', message: 'validation.exact' },
          ]);
        }
        const proofType = inCash ? 'cod_cash' : 'code' in body ? 'code' : 'override';
        const withoutCodeReason = 'withoutCodeReason' in body ? body.withoutCodeReason : null;
        if ('code' in body) {
          const { codeTries, codeEncrypted } = sub.parcel;
          if (codeTries >= DELIVERY_CODE_MAX_TRIES) return 'locked';
          if (!this.codes.matches(id, codeEncrypted, body.code)) {
            const tries = codeTries + 1;
            // Kept although the request fails, so this transaction must not be rolled back.
            await tx.parcel.update({ where: { subOrderId: id }, data: { codeTries: tries } });
            if (tries < DELIVERY_CODE_MAX_TRIES) return 'wrong';
            await this.audit(tx, actor, meta, id, 'orders.delivery_code_locked', { tries });
            return 'locked';
          }
        }
        const now = new Date();
        const last = await tx.deliveryAttempt.findFirst({
          where: { parcelId: sub.parcel.id },
          orderBy: { attemptNo: 'desc' },
          select: { attemptNo: true },
        });
        await tx.deliveryAttempt.create({
          data: {
            parcelId: sub.parcel.id,
            attemptNo: (last?.attemptNo ?? 0) + 1,
            staffAccountId: actor.accountId,
            outcome: 'delivered',
          },
        });
        await tx.parcel.update({
          where: { subOrderId: id },
          data: {
            receivedBy: body.receivedBy,
            proofType,
            withoutCodeReason,
            flaggedAt: proofType === 'override' ? now : null,
            // It has no use any more.
            codeEncrypted: null,
          },
        });
        // Reads the parcel as picked up, and locks the authorization row before the order row.
        // The sale is posted at delivery for every cash-on-delivery parcel, also with no cash due.
        if (codSale) await this.payments.collectCash(tx, id, actor.accountId);
        await tx.subOrder.update({
          where: { id },
          data: { status: 'delivered', deliveredAt: now },
        });
        // LP2: points for the items the buyer paid, once per parcel.
        await earnPointsForParcel(tx, id, now);
        await syncOrderStatus(tx, sub.orderId);
        await this.changed(tx, sub, actor, meta, {
          type: 'delivered',
          name: DomainEvent.SUBORDER_DELIVERED,
          payload: {},
          auditOnly: {
            status: 'delivered',
            receivedBy: body.receivedBy,
            proof: proofType,
            ...(withoutCodeReason === null ? {} : { withoutCodeReason }),
          },
        });
        return 'done';
      },
    );
    if (outcome === 'locked') {
      throw new AppError('CODE_LOCKED', 422, { detail: 'too many wrong codes' });
    }
    if (outcome === 'wrong') throw new AppError('CODE_INVALID', 422, { detail: 'wrong code' });
  }

  /** Event, outbox and audit of one change, in its transaction. */
  private async changed(
    tx: Prisma.TransactionClient,
    sub: LockedParcel,
    actor: Actor,
    meta: RequestMeta,
    change: {
      type: 'attempt_failed' | 'returning' | 'delivered';
      name: DomainEvent;
      payload: Prisma.InputJsonObject;
      auditOnly: Prisma.InputJsonObject;
    },
  ): Promise<void> {
    await tx.orderEvent.create({
      data: {
        orderId: sub.orderId,
        subOrderId: sub.id,
        type: change.type,
        payload: change.payload,
        actorType: 'staff',
        actorAccountId: actor.accountId,
      },
    });
    await tx.orderOutbox.create({
      data: {
        aggregateType: 'sub_order',
        aggregateId: sub.id,
        eventType: change.name,
        payload: {
          orderId: sub.orderId,
          subOrderId: sub.id,
          sellerId: sub.sellerId,
          ...change.payload,
        },
      },
    });
    await this.audit(tx, actor, meta, sub.id, `orders.suborder_${change.type}`, {
      ...change.payload,
      ...change.auditOnly,
    });
  }

  private async lockMine(
    tx: Prisma.TransactionClient,
    actor: Actor,
    id: string,
  ): Promise<LockedParcel> {
    const sub = await this.lock(tx, id);
    if (sub.parcel.assignedTo !== actor.accountId) throw notFound();
    return sub;
  }

  /** Same lock as every other change of a parcel. */
  private async lock(tx: Prisma.TransactionClient, id: string): Promise<LockedParcel> {
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${id}::uuid FOR UPDATE`,
    );
    const sub = await tx.subOrder.findUnique({
      where: { id },
      include: {
        parcel: true,
        order: { select: { paymentMethodType: true, accountId: true } },
      },
    });
    if (!sub?.parcel) throw notFound();
    return { ...sub, parcel: sub.parcel };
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
        sessionId: { in: rows.map((r) => stockSessionOf(r)) },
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
          if (r.sessionId !== stockSessionOf(row) || !offers.has(r.offerId)) continue;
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

function attemptAllowedAt(last: Date): Date {
  return new Date(last.getTime() + DELIVERY_ATTEMPT_GAP_HOURS * 3_600_000);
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
  const attempts = row.parcel?.attempts ?? [];
  const lastAttempt = attempts.at(-1);
  // Nobody visits the buyer any more.
  const goingBack = row.status === 'returning';
  return {
    id: row.id,
    replacementOfReturnNumber: row.replacementOf?.returnNumber ?? null,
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
    cashMinor:
      mine &&
      row.order.paymentMethodType === 'cod' &&
      row.replacementOfReturnId === null &&
      !goingBack &&
      cashDueMinor(row) > 0n
        ? Number(cashDueMinor(row))
        : null,
    walletPaidAll:
      row.order.paymentMethodType === 'cod' &&
      row.replacementOfReturnId === null &&
      cashDueMinor(row) === 0n,
    attempts: attempts.length,
    nextAttemptAt: lastAttempt ? attemptAllowedAt(lastAttempt.createdAt).toISOString() : null,
    receiver:
      mine && to && !goingBack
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

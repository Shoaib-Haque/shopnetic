import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import type { Actor } from '@shopnetic/auth';
import {
  DELIVERY_ATTEMPT_GAP_HOURS,
  DELIVERY_CODE_MAX_TRIES,
  addressViewSchema,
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
  type ParcelStatus,
} from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import {
  CAPTURE_MAX_TRIES,
  boxOfPart,
  cashDueMinor,
  earnPointsForParcel,
  moveBoxes,
  returnSpentPoints,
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
import { lockPartOfBox } from './sub-order-change.js';

const include = {
  subOrder: {
    include: {
      replacementOf: { select: { returnNumber: true } },
      order: { select: { orderNumber: true, shippingAddress: true, paymentMethodType: true } },
      _count: { select: { parcels: true } },
    },
  },
  lines: { select: { qty: true, stockId: true } },
  attempts: {
    where: { outcome: { not: 'delivered' } },
    orderBy: { attemptNo: 'asc' },
    select: { createdAt: true },
  },
} satisfies Prisma.ParcelInclude;

type BoxRow = Prisma.ParcelGetPayload<{ include: typeof include }>;

/** A box under the lock of its seller part. */
type LockedBox = Prisma.ParcelGetPayload<{
  include: {
    subOrder: {
      include: {
        order: { select: { paymentMethodType: true; accountId: true } };
        parcels: { select: { id: true; status: true } };
      };
    };
  };
}>;

/** What one staff member carries or is about to fetch. */
const MINE_STATUSES: ParcelStatus[] = ['packed', 'picked_up', 'returning'];

/**
 * Boxes that are packed, not taken, and payable: an old order without commission, a hold that has
 * run out or a card declined too often can never be picked up (owner decision 2026-11-25). A part
 * paid wholly with the wallet needs no hold (plan/47 RT4), and one that was charged when another
 * box left needs none any more (plan/50 SH-T15).
 */
const POOL = Prisma.sql`
  FROM "orders"."parcel" p
  JOIN "orders"."sub_order" s ON s."id" = p."sub_order_id"
  JOIN "orders"."order" o ON o."id" = s."order_id"
  LEFT JOIN "payment"."authorization" a ON a."sub_order_id" = s."id"
  LEFT JOIN "payment"."capture" c ON c."sub_order_id" = s."id"
  WHERE p."status" = 'packed'
    AND p."assigned_to" IS NULL
    AND p."parcel_code" IS NOT NULL
    AND (
      o."payment_method_type" = 'cod'
      -- plan/47 RT4: paid wholly with the wallet, so there is no card hold.
      OR (s."commission_minor" IS NOT NULL AND s."wallet_paid_minor" = s."total_minor")
      OR c."status" = 'succeeded'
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
    const mine: Prisma.ParcelWhereInput = {
      status: { in: MINE_STATUSES },
      assignedTo: actor.accountId,
    };
    const [ids, counts] = await Promise.all([
      query.view === 'mine'
        ? this.prisma.parcel.findMany({
            where: { ...mine, ...(query.cursor ? { id: { gt: query.cursor } } : {}) },
            select: { id: true },
            orderBy: { id: 'asc' },
            take: query.limit + 1,
          })
        : this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
            SELECT p."id" ${POOL}
            ${query.cursor ? Prisma.sql`AND p."id" > ${query.cursor}::uuid` : Prisma.empty}
            ORDER BY p."id" LIMIT ${query.limit + 1}`),
      this.counts(actor, mine),
    ]);
    const rows = await this.prisma.parcel.findMany({
      where: { id: { in: ids.map((r) => r.id) } },
      include,
      orderBy: { id: 'asc' },
    });
    const { page, nextCursor } = paginate(rows, query.limit);
    return { data: await this.views(actor, page), nextCursor: nextCursor ?? null, counts };
  }

  private async counts(actor: Actor, mine: Prisma.ParcelWhereInput): Promise<DeliveryCounts> {
    const [pool, own, cash] = await Promise.all([
      this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n ${POOL}`),
      this.prisma.parcel.count({ where: mine }),
      openCash(this.prisma, actor.accountId),
    ]);
    return { pickup: pool[0]?.n ?? 0, mine: own, cashMinor: cash.totalMinor };
  }

  /** My own box or one that can be taken; everything else is not there. */
  async get(actor: Actor, id: string): Promise<DeliveryParcel> {
    const box = await this.prisma.parcel.findUnique({ where: { id }, include });
    const own = box?.assignedTo === actor.accountId && MINE_STATUSES.includes(box.status);
    if (!box || (!own && !(await this.inPool(this.prisma, id)))) throw notFound();
    const [view] = await this.views(actor, [box]);
    if (!view) throw notFound();
    return view;
  }

  private async inPool(
    tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
    id: string,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT p."id" ${POOL} AND p."id" = ${id}::uuid`,
    );
    return rows.length > 0;
  }

  async take(actor: Actor, id: string, meta: RequestMeta): Promise<DeliveryParcel> {
    await this.prisma.$transaction(async (tx) => {
      const box = await this.lock(tx, id);
      const { assignedTo } = box;
      // The answer to the first request was lost.
      if (assignedTo === actor.accountId && MINE_STATUSES.includes(box.status)) return;
      if (assignedTo !== null) {
        throw AppError.conflict('PARCEL_TAKEN', 'another staff member has this parcel');
      }
      if (!(await this.inPool(tx, id))) throw notFound();
      await tx.parcel.update({
        where: { id },
        data: { assignedTo: actor.accountId, assignedAt: new Date() },
      });
      await this.audit(tx, actor, meta, box, 'orders.parcel_taken', {
        assignedTo: actor.accountId,
      });
    });
    return this.get(actor, id);
  }

  /** Gives a box back before pickup. */
  async release(actor: Actor, id: string, meta: RequestMeta): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const box = await this.lock(tx, id);
      if (box.assignedTo !== actor.accountId) throw notFound();
      if (box.status !== 'packed') {
        throw new AppError('INVALID_TRANSITION', 409, { detail: `the parcel is ${box.status}` });
      }
      const capture = await tx.paymentCapture.findUnique({
        where: { subOrderId: box.subOrderId },
      });
      // Another box of the part may be given back while this one's payment runs.
      const isPaying = capture?.parcelId === null || capture?.parcelId === id;
      if (capture?.status === 'pending' && isPaying) {
        throw AppError.conflict('PAYMENT_PENDING', 'the payment is being checked');
      }
      await tx.parcel.update({
        where: { id },
        data: { assignedTo: null, assignedAt: null },
      });
      await this.audit(tx, actor, meta, box, 'orders.parcel_released', { assignedTo: null });
    });
  }

  /** The answer says `checking` when the bank did not reply; the settle job then finishes it. */
  async pickup(actor: Actor, id: string, parcelCode: string): Promise<DeliveryParcel> {
    await this.payments.pickup(id, { staffAccountId: actor.accountId, parcelCode });
    return this.get(actor, id);
  }

  /**
   * Could not be delivered (OL-D9). The third failure, or a reason that is never tried again, sends
   * the parcel back and starts the refund in the same transaction. That refund is for the whole
   * seller part, so a part with another box is refused until SH3 refunds per box (plan/50 SH-T17).
   */
  async attemptFailed(
    actor: Actor,
    id: string,
    body: AttemptFailedRequest,
    meta: RequestMeta,
  ): Promise<DeliveryParcel> {
    const { reason, attemptNo } = body;
    const refund = await this.prisma.$transaction(async (tx): Promise<RefundCall | null> => {
      const box = await this.lockMine(tx, actor, id);
      const sub = box.subOrder;
      const last = await tx.deliveryAttempt.findFirst({
        where: { parcelId: id },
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
      if (box.status !== 'picked_up') {
        throw new AppError('INVALID_TRANSITION', 409, { detail: `the parcel is ${box.status}` });
      }
      if (attemptNo !== (last?.attemptNo ?? 0) + 1) {
        throw AppError.conflict('CONFLICT', 'the attempts were changed; reload and try again');
      }
      const back = goesBack(reason, attemptNo);
      if (back && sub.parcels.some((p) => p.id !== id && p.status !== 'cancelled')) {
        throw AppError.conflict(
          'BOX_RETURN_NOT_READY',
          'one of several boxes cannot be sent back yet',
        );
      }
      const tooSoon = last !== null && attemptAllowedAt(last.createdAt) > new Date();
      if (tooSoon && !goesBack(reason, 1)) {
        throw AppError.conflict('ATTEMPT_TOO_SOON', 'the last attempt was a short time ago');
      }
      await tx.deliveryAttempt.create({
        data: {
          parcelId: id,
          attemptNo,
          staffAccountId: actor.accountId,
          outcome: reason === 'refused' ? 'refused' : 'failed',
          reason,
          note: body.note || null,
        },
      });
      // Every visit gets its own tries.
      await tx.parcel.update({ where: { id }, data: { codeTries: 0 } });
      await this.changed(tx, box, actor, meta, {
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
          data: { subOrderId: sub.id, accountId: sub.order.accountId, reason },
        });
      }

      await moveBoxes(tx, { subOrderId: sub.id, id, from: ['picked_up'] }, 'returning');
      // Locks the authorization, so before the order.
      const call = await this.payments.beginRefund(
        tx,
        sub.id,
        reason === 'refused' ? 'buyer_refused' : 'full',
      );
      // CP-D49: the parcel's points go back to the buyer (card and cash on delivery).
      await returnSpentPoints(tx, sub.id);
      await syncOrderStatus(tx, sub.orderId);
      await this.changed(tx, box, actor, meta, {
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
        const box = await this.lockMine(tx, actor, id);
        const sub = box.subOrder;
        // The answer to the first request was lost.
        if (box.status === 'delivered') return 'done';
        if (box.status !== 'picked_up') {
          throw new AppError('INVALID_TRANSITION', 409, { detail: `the parcel is ${box.status}` });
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
          const { codeTries, codeEncrypted } = box;
          if (codeTries >= DELIVERY_CODE_MAX_TRIES) return 'locked';
          if (!this.codes.matches(id, codeEncrypted, body.code)) {
            const tries = codeTries + 1;
            // Kept although the request fails, so this transaction must not be rolled back.
            await tx.parcel.update({ where: { id }, data: { codeTries: tries } });
            if (tries < DELIVERY_CODE_MAX_TRIES) return 'wrong';
            await this.audit(tx, actor, meta, box, 'orders.delivery_code_locked', { tries });
            return 'locked';
          }
        }
        const now = new Date();
        const last = await tx.deliveryAttempt.findFirst({
          where: { parcelId: id },
          orderBy: { attemptNo: 'desc' },
          select: { attemptNo: true },
        });
        await tx.deliveryAttempt.create({
          data: {
            parcelId: id,
            attemptNo: (last?.attemptNo ?? 0) + 1,
            staffAccountId: actor.accountId,
            outcome: 'delivered',
          },
        });
        await tx.parcel.update({
          where: { id },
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
        // A cash part always has one box (plan/50 SH-P9).
        if (codSale) await this.payments.collectCash(tx, sub.id, actor.accountId);
        const { partStatus } = await moveBoxes(
          tx,
          { subOrderId: sub.id, id, from: ['picked_up'] },
          'delivered',
          now,
        );
        // LP2: points for the items the buyer paid, once per seller part: with its last box.
        if (partStatus === 'delivered') await earnPointsForParcel(tx, sub.id, now);
        await syncOrderStatus(tx, sub.orderId);
        await this.changed(tx, box, actor, meta, {
          type: 'delivered',
          name: DomainEvent.SUBORDER_DELIVERED,
          payload: {},
          auditOnly: {
            status: partStatus,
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
    box: LockedBox,
    actor: Actor,
    meta: RequestMeta,
    change: {
      type: 'attempt_failed' | 'returning' | 'delivered';
      name: DomainEvent;
      payload: Prisma.InputJsonObject;
      auditOnly: Prisma.InputJsonObject;
    },
  ): Promise<void> {
    const sub = box.subOrder;
    const payload = { ...change.payload, ...boxOfPart(box.boxNo, sub.parcels.length) };
    await tx.orderEvent.create({
      data: {
        orderId: sub.orderId,
        subOrderId: sub.id,
        type: change.type,
        payload,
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
          parcelId: box.id,
          ...payload,
        },
      },
    });
    await this.audit(tx, actor, meta, box, `orders.suborder_${change.type}`, {
      ...change.payload,
      ...change.auditOnly,
    });
  }

  private async lockMine(
    tx: Prisma.TransactionClient,
    actor: Actor,
    id: string,
  ): Promise<LockedBox> {
    const box = await this.lock(tx, id);
    if (box.assignedTo !== actor.accountId) throw notFound();
    return box;
  }

  /** Locks the seller part of the box, like every other change of it (plan/50 SH-T14). */
  private async lock(tx: Prisma.TransactionClient, id: string): Promise<LockedBox> {
    await lockPartOfBox(tx, id);
    const box = await tx.parcel.findUnique({
      where: { id },
      include: {
        subOrder: {
          include: {
            order: { select: { paymentMethodType: true, accountId: true } },
            parcels: { select: { id: true, status: true } },
          },
        },
      },
    });
    if (!box) throw notFound();
    return box;
  }

  private async audit(
    tx: Prisma.TransactionClient,
    actor: Actor,
    meta: RequestMeta,
    box: LockedBox,
    action: string,
    after: Prisma.InputJsonObject,
  ): Promise<void> {
    await tx.auditEvent.create({
      data: {
        actorAccountId: actor.accountId,
        action,
        targetType: 'sub_order',
        targetId: box.subOrderId,
        after: { ...after, ...boxOfPart(box.boxNo, box.subOrder.parcels.length) },
        ip: meta.ip ?? null,
        correlationId: meta.correlationId ?? null,
      },
    });
  }

  private async views(actor: Actor, rows: BoxRow[]): Promise<DeliveryParcel[]> {
    const [payments, places] = await Promise.all([
      parcelPayments(
        this.prisma,
        rows.map((r) => r.subOrderId),
      ),
      this.pickupPlaces(rows),
    ]);
    return rows.map((r) =>
      toView(actor, r, payments.get(r.subOrderId) ?? 'ok', places.get(r.id) ?? []),
    );
  }

  /** Where the box is: one place, or more for an order from before boxes. */
  private async pickupPlaces(rows: BoxRow[]): Promise<Map<string, DeliveryPlace[]>> {
    const stocks = await this.prisma.stock.findMany({
      where: { id: { in: rows.flatMap((r) => r.lines.flatMap((l) => l.stockId ?? [])) } },
      select: { id: true, warehouse: { select: { id: true, name: true, address: true } } },
    });
    const warehouseOf = new Map(stocks.map((s) => [s.id, s.warehouse]));
    return new Map(
      rows.map((row) => {
        const found = new Map<string, DeliveryPlace>();
        for (const { stockId } of row.lines) {
          const warehouse = stockId === null ? undefined : warehouseOf.get(stockId);
          if (!warehouse) continue;
          const parsed = warehouseAddressSchema.safeParse(warehouse.address);
          found.set(warehouse.id, {
            name: warehouse.name,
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
  box: BoxRow,
  payment: ParcelPayment,
  pickupPlaces: DeliveryPlace[],
): DeliveryParcel {
  const row = box.subOrder;
  const mine = box.assignedTo === actor.accountId;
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
  const lastAttempt = box.attempts.at(-1);
  // Nobody visits the buyer any more.
  const goingBack = box.status === 'returning';
  return {
    id: box.id,
    replacementOfReturnNumber: row.replacementOf?.returnNumber ?? null,
    orderNumber: row.order.orderNumber,
    // `waiting` never gets here: such a box is nobody's and not in the pool.
    status: box.status === 'waiting' ? 'confirmed' : box.status,
    boxNo: box.boxNo,
    boxCount: row._count.parcels,
    shopName: row.sellerNameSnapshot,
    itemCount: box.lines.reduce((n, l) => n + l.qty, 0),
    paymentMethodType: row.order.paymentMethodType,
    packedAt: box.packedAt?.toISOString() ?? null,
    pickupPlaces,
    toCity: to?.city ?? '',
    toState: to?.state ?? '',
    mine,
    assignedAt: mine ? (box.assignedAt?.toISOString() ?? null) : null,
    pickedUpAt: box.pickedUpAt?.toISOString() ?? null,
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
    attempts: box.attempts.length,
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
    parcelCode: mine && box.status !== 'packed' ? box.parcelCode : null,
  };
}

import { Prisma, type PrismaClient } from '@shopnetic/db';
import {
  BOX_LATE_CANCEL_DAYS,
  COD_UNPICKED_CANCEL_DAYS,
  DELIVERY_OVERDUE_DAYS,
  HOLD_EXPIRY_CANCEL_HOURS,
  HOLD_EXPIRY_REMIND_HOURS,
  OPEN_LABEL_STATUSES,
  WALLET_UNPICKED_CANCEL_DAYS,
  canCancelBox,
  cancelStatusOf,
  canTransition,
  type SystemCancelReason,
} from '@shopnetic/contracts';
import { DomainEvent, type MailSendJob } from '@shopnetic/events';
import {
  beginPartCancel,
  cancelBox,
  refreshDigitalOfferStatus,
  returnSoldKeys,
  returnCommittedStock,
  returnSpentPoints,
  reverseCouponRedemptionsIfFullCancel,
  reverseCampaignUsesForSubOrder,
  runRefund,
  runVoid,
  stockSessionOf,
  syncOrderStatus,
  STAFF_BOX,
  SYSTEM_ACTOR,
  NOT_HELD,
  closeHoldIfAllCancelled,
  type PaymentLogger,
  type PaymentProvider,
  type PaymentProviderRegistry,
} from '@shopnetic/payments';
import type { JobsOptions } from 'bullmq';
import { recalculateBuybox } from '../catalog-import/recalculate-buybox.js';
import type { NoticeLinks, NoticeReader } from './order-notices.js';

export const ORDER_DEADLINE_QUEUE_NAME = 'order-deadline-sweep';
export const ORDER_DEADLINE_SCHEDULER_ID = 'order-deadline-every-hour';
export const ORDER_OVERDUE_QUEUE_NAME = 'order-overdue-daily';
export const ORDER_OVERDUE_SCHEDULER_ID = 'order-overdue-daily-9am-utc';

const OPEN_PRE_PICKUP = ['pending', 'confirmed', 'packed'] as const;
/** Order numbers written out in one ship-by reminder; the rest is a count. */
const REMINDER_ORDERS_SHOWN = 10;
const UNPACKED = ['pending', 'confirmed'] as const;
/**
 * Work left for the seller with a pack day in this range. Every waiting box has its own day: one that
 * is sent later is due later (plan/50 SH-P6). A part from before boxes goes by its ship-by day.
 */
function toPack(day: Prisma.DateTimeFilter): Prisma.SubOrderWhereInput {
  return {
    OR: [
      { parcels: { some: { status: 'waiting', packBy: day } } },
      { status: { in: [...UNPACKED] }, parcels: { none: {} }, shipBy: day },
    ],
  };
}

export interface DeadlineSweepResult {
  markedLate: number;
  /** Messages, not parcels: one per seller and day kind. */
  shipByReminders: number;
  holdReminders: number;
  cancelledCard: number;
  cancelledCod: number;
  /** Boxes never packed after another one had left (plan/50 SH-P7). */
  cancelledBoxes: number;
  /**
   * Parts charged for a carrier label with nothing gone, whose last waiting box was 7 days late:
   * refunded whole, shipping included (plan/50 SH-T46).
   */
  refundedParts: number;
}

export interface DeadlineSweeperDeps {
  prisma: PrismaClient;
  provider: PaymentProvider;
  providers?: PaymentProviderRegistry;
  logger: PaymentLogger;
  startAt?: Date | null;
  now?: Date;
}

export interface MailQueueLike {
  add(name: string, data: MailSendJob, opts?: JobsOptions): Promise<unknown>;
}

export function parseStartAt(raw: string | undefined): Date | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Hourly sweeper (plan/42 section 8, OL-7b):
 * 1) Mark `lateAt` when the pack day of a box passed and it is still un-packed.
 * 2) Send seller ship-by reminders (day before & day of, UTC) once per pack day, one message per seller
 *    and run for everything that is due.
 * 3) Send 2-day hold-expiry reminder (seller if nothing is packed, admin if a box is) once.
 * 4) Auto-cancel card parcels 12h before hold expiry, and COD parcels and card parcels paid wholly
 *    with the wallet (no hold, so nothing runs out) 7d after placement. Never after
 *    the first box has left: the money is taken then (plan/50 SH-T19).
 * 5) Cancel and refund a box that still waits 7 days after its pack day, once another one has left.
 * Ignores orders placed before `startAt` or without saved commission.
 */
export async function sweepOrderDeadlines({
  prisma,
  provider,
  providers,
  logger,
  startAt = null,
  now = new Date(),
}: DeadlineSweeperDeps): Promise<DeadlineSweepResult> {
  const result: DeadlineSweepResult = {
    markedLate: 0,
    shipByReminders: 0,
    holdReminders: 0,
    cancelledCard: 0,
    cancelledCod: 0,
    cancelledBoxes: 0,
    refundedParts: 0,
  };
  const orderFilter: Prisma.OrderWhereInput = startAt ? { placedAt: { gte: startAt } } : {};
  // plan/55 FR-T8: the seller has nothing to do while the payment check runs.
  const startedFilter: Prisma.OrderWhereInput = { AND: [orderFilter, NOT_HELD] };

  // 1) Mark lateAt once shipBy has passed on pending/confirmed sub-orders.
  const lateUpdated = await prisma.subOrder.updateMany({
    where: {
      commissionMinor: { not: null },
      ...toPack({ lt: now }),
      lateAt: null,
      order: startedFilter,
    },
    data: { lateAt: now },
  });
  result.markedLate = lateUpdated.count;

  // 2) Seller ship-by reminders (day-of UTC and day-before UTC).
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const tomorrowStart = new Date(todayStart.getTime() + 86_400_000);
  const dayAfterStart = new Date(tomorrowStart.getTime() + 86_400_000);

  for (const { kind, day, field } of [
    {
      kind: 'tomorrow',
      day: { gte: tomorrowStart, lt: dayAfterStart },
      field: 'shipByRemindedDayBeforeAt',
    },
    {
      kind: 'today',
      day: { gte: todayStart, lt: tomorrowStart },
      field: 'shipByRemindedDayOfAt',
    },
  ] as const) {
    // Once a day: a box that is sent later gets its own reminder on its own day.
    const open: Prisma.SubOrderWhereInput = {
      AND: [toPack(day), { OR: [{ [field]: null }, { [field]: { lt: todayStart } }] }],
    };
    const candidates = await prisma.subOrder.findMany({
      where: { commissionMinor: { not: null }, ...open, order: startedFilter },
      select: {
        id: true,
        orderId: true,
        sellerId: true,
        shipBy: true,
        order: { select: { orderNumber: true } },
        parcels: {
          where: { status: 'waiting', packBy: day },
          select: { id: true, packBy: true },
          orderBy: { boxNo: 'asc' },
        },
        _count: { select: { parcels: true } },
      },
      orderBy: { id: 'asc' },
    });
    const bySeller = new Map<string, typeof candidates>();
    for (const row of candidates) {
      const own = bySeller.get(row.sellerId);
      if (own) own.push(row);
      else bySeller.set(row.sellerId, [row]);
    }
    for (const [sellerId, rows] of bySeller) {
      const sent = await prisma.$transaction(async (tx) => {
        const marked = await tx.subOrder.updateManyAndReturn({
          where: { id: { in: rows.map((r) => r.id) }, ...open },
          data: { [field]: now },
          select: { id: true },
        });
        const ids = new Set(marked.map((m) => m.id));
        const due = rows.filter((r) => ids.has(r.id));
        const [first] = due;
        if (!first) return false;
        const [box] = first.parcels;
        const isOwnDay = box?.packBy?.getTime() !== first.shipBy?.getTime();
        const aboutBox =
          due.length === 1 &&
          box &&
          first._count.parcels > 1 &&
          (first.parcels.length === 1 || isOwnDay)
            ? box.id
            : null;
        await tx.orderOutbox.create({
          data: {
            aggregateType: 'sub_order',
            aggregateId: first.id,
            eventType: DomainEvent.SUBORDER_SHIP_BY_REMINDER,
            payload: {
              orderId: first.orderId,
              subOrderId: first.id,
              sellerId,
              kind,
              ...(aboutBox === null ? {} : { parcelId: aboutBox }),
              // One message for all of them, however many are due (RV-138).
              ...(due.length === 1
                ? {}
                : {
                    dueCount: due.length,
                    orderNumbers: due
                      .slice(0, REMINDER_ORDERS_SHOWN)
                      .map((r) => r.order.orderNumber),
                  }),
            },
          },
        });
        return true;
      });
      if (sent) result.shipByReminders++;
    }
  }

  // 3) Card hold-expiry reminder (48h before authExpiresAt).
  const cancelCutoff = new Date(now.getTime() + HOLD_EXPIRY_CANCEL_HOURS * 3_600_000);
  const remindCutoff = new Date(now.getTime() + HOLD_EXPIRY_REMIND_HOURS * 3_600_000);
  const expiringAuths = await prisma.paymentAuthorization.findMany({
    where: {
      status: 'authorized',
      expiryRemindedAt: null,
      authExpiresAt: { gt: cancelCutoff, lte: remindCutoff },
    },
    select: { id: true, subOrderId: true, authExpiresAt: true },
  });
  if (expiringAuths.length > 0) {
    const subs = await prisma.subOrder.findMany({
      where: {
        id: { in: expiringAuths.map((a) => a.subOrderId) },
        commissionMinor: { not: null },
        status: { in: [...OPEN_PRE_PICKUP] },
        order: { paymentMethodType: 'card', ...startedFilter },
      },
      select: {
        id: true,
        orderId: true,
        sellerId: true,
        status: true,
        parcels: { select: { status: true } },
      },
    });
    const subOf = new Map(subs.map((s) => [s.id, s]));
    for (const auth of expiringAuths) {
      const sub = subOf.get(auth.subOrderId);
      if (!sub) continue;
      // One packed box is enough: its pickup takes the money for the whole part.
      const boxes = sub.parcels.map((b) => b.status);
      const target = cancelStatusOf(sub.status, boxes) === 'packed' ? 'admin' : 'seller';
      const sent = await prisma.$transaction(async (tx) => {
        const updated = await tx.paymentAuthorization.updateMany({
          where: { id: auth.id, status: 'authorized', expiryRemindedAt: null },
          data: { expiryRemindedAt: now },
        });
        if (updated.count === 0) return false;
        await tx.orderOutbox.create({
          data: {
            aggregateType: 'sub_order',
            aggregateId: sub.id,
            eventType: DomainEvent.PAYMENT_HOLD_EXPIRING,
            payload: {
              orderId: sub.orderId,
              subOrderId: sub.id,
              sellerId: sub.sellerId,
              target,
            },
          },
        });
        return true;
      });
      if (sent) result.holdReminders++;
    }
  }

  // 4a) Auto-cancel card parcels 12h before hold expiry or when Stripe already cancelled (`expired`).
  // A part paid wholly with the wallet has no hold: it goes by the days since placement.
  const walletCutoff = new Date(now.getTime() - WALLET_UNPICKED_CANCEL_DAYS * 86_400_000);
  const cardSubs = await prisma.$queryRaw<Array<{ id: string; wallet_only: boolean }>>`
    SELECT s.id, pa.id IS NULL AS wallet_only
    FROM orders.sub_order s
    JOIN orders."order" o ON o.id = s.order_id
    LEFT JOIN payment."authorization" pa ON pa.sub_order_id = s.id
    WHERE s.commission_minor IS NOT NULL
      AND s.status::text = ANY(${[...OPEN_PRE_PICKUP]}::text[])
      AND o.payment_method_type::text = 'card'
      AND (${startAt ?? null}::timestamptz IS NULL OR o.placed_at >= ${startAt ?? null}::timestamptz)
      AND (
        pa.status::text = 'expired'
        OR (pa.status::text = 'authorized' AND pa.auth_expires_at <= ${cancelCutoff})
        OR (
          pa.id IS NULL
          AND s.kind::text = 'physical'
          AND s.wallet_paid_minor > 0
          AND s.wallet_paid_minor = s.total_minor
          AND o.placed_at <= ${walletCutoff}
        )
      )
    ORDER BY s.id ASC
  `;
  for (const s of cardSubs) {
    if (
      await autoCancelSubOrder(
        { prisma, provider, ...(providers ? { providers } : {}), logger, now },
        s.id,
        s.wallet_only ? 'late' : 'hold_expired',
      )
    ) {
      result.cancelledCard++;
    }
  }

  // 4b) Auto-cancel COD parcels 7 days after placement.
  const codCutoff = new Date(now.getTime() - COD_UNPICKED_CANCEL_DAYS * 86_400_000);
  const codSubs = await prisma.subOrder.findMany({
    where: {
      commissionMinor: { not: null },
      status: { in: [...OPEN_PRE_PICKUP] },
      order: {
        paymentMethodType: 'cod',
        placedAt: { lte: codCutoff, ...(startAt ? { gte: startAt } : {}) },
      },
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  for (const s of codSubs) {
    if (
      await autoCancelSubOrder(
        { prisma, provider, ...(providers ? { providers } : {}), logger, now },
        s.id,
        'late',
      )
    ) {
      result.cancelledCod++;
    }
  }

  // 5) Cancel and refund a box that was never packed after another one had left.
  const boxCutoff = new Date(now.getTime() - BOX_LATE_CANCEL_DAYS * 86_400_000);
  const lateBoxes = await prisma.parcel.findMany({
    where: {
      status: 'waiting',
      packBy: { lte: boxCutoff },
      subOrder: { status: 'picked_up', commissionMinor: { not: null }, order: orderFilter },
    },
    select: { id: true, subOrderId: true },
    orderBy: { id: 'asc' },
  });
  // plan/50 SH-T48: a box with an open label (waiting for the card or being bought) stays.
  const labelled =
    lateBoxes.length === 0
      ? new Set<string>()
      : new Set(
          (
            await prisma.shippingLabel.findMany({
              where: {
                parcelId: { in: lateBoxes.map((b) => b.id) },
                status: { in: [...OPEN_LABEL_STATUSES] },
              },
              select: { parcelId: true },
            })
          ).flatMap((l) => (l.parcelId === null ? [] : [l.parcelId])),
        );
  for (const box of lateBoxes.filter((b) => !labelled.has(b.id))) {
    if (
      await autoCancelBox(
        { prisma, provider, ...(providers ? { providers } : {}), logger, now },
        box,
      )
    ) {
      result.cancelledBoxes++;
    }
  }

  // 5b) plan/50 SH-T46: the same 7 days for a waiting box of a part that was charged for a carrier
  // label although nothing has left. The last such box refunds the whole part. A box with an open
  // label is never cancelled by a job (SH-T48).
  const chargedBoxes = await prisma.$queryRaw<{ id: string; sub_order_id: string }[]>`
    SELECT p.id, p.sub_order_id
    FROM orders.parcel p
    JOIN orders.sub_order s ON s.id = p.sub_order_id
    JOIN orders."order" o ON o.id = s.order_id
    JOIN payment.capture c ON c.sub_order_id = s.id AND c.status::text = 'succeeded'
    WHERE p.status::text = 'waiting'
      AND p.pack_by <= ${boxCutoff}
      AND s.status::text = 'confirmed'
      AND s.commission_minor IS NOT NULL
      AND (${startAt ?? null}::timestamptz IS NULL OR o.placed_at >= ${startAt ?? null}::timestamptz)
      AND NOT EXISTS (
        SELECT 1 FROM shipping.label l
        WHERE l.parcel_id = p.id AND l.status::text IN ('pending', 'buying', 'bought')
      )
    ORDER BY p.id ASC
  `;
  for (const box of chargedBoxes) {
    const deps = { prisma, provider, ...(providers ? { providers } : {}), logger, now };
    const live = await prisma.parcel.count({
      where: { subOrderId: box.sub_order_id, status: { not: 'cancelled' } },
    });
    if (live > 1) {
      if (await autoCancelBox(deps, { id: box.id, subOrderId: box.sub_order_id }, true)) {
        result.cancelledBoxes++;
      }
    } else if (await autoCancelSubOrder(deps, box.sub_order_id, 'late', box.id)) {
      result.refundedParts++;
    }
  }

  if (Object.values(result).some((n: number) => n > 0)) {
    logger.info({ ...result }, 'order deadline sweeper finished');
  }
  return result;
}

export interface AutoCancelDeps {
  prisma: PrismaClient;
  provider: PaymentProvider;
  providers?: PaymentProviderRegistry;
  logger: PaymentLogger;
  now: Date;
}

/** Its items are refunded; the rest of the part goes on (plan/50 SH-P7, SH-T16). */
async function autoCancelBox(
  { prisma, provider, providers, logger, now }: AutoCancelDeps,
  box: { id: string; subOrderId: string },
  captured = false,
): Promise<boolean> {
  const { id: boxId, subOrderId } = box;
  try {
    const done = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${subOrderId}::uuid FOR UPDATE`,
      );
      const locked = await tx.parcel.findUniqueOrThrow({
        where: { id: boxId },
        select: { status: true, packBy: true, subOrder: { select: { status: true } } },
      });
      const left = locked.subOrder.status === 'picked_up';
      if (!canCancelBox(left, locked, 'system', now, captured)) return null;
      return cancelBox(tx, boxId, 'late', { type: 'system', accountId: null }, {}, now);
    });
    if (!done) return false;
    await recalculateBuyboxes(prisma, logger, subOrderId, done.variantIds);
    if (done.call) {
      try {
        await runRefund(
          { prisma, provider, ...(providers ? { providers } : {}), logger },
          done.call,
          SYSTEM_ACTOR,
        );
      } catch (err: unknown) {
        logger.warn(
          { subOrderId, boxId, err: err instanceof Error ? err.message : String(err) },
          'auto-cancel box refund left to payment settle sweeper',
        );
      }
    }
    return true;
  } catch (err: unknown) {
    logger.warn(
      { subOrderId, boxId, err: err instanceof Error ? err.message : String(err) },
      'auto-cancel of a late box skipped',
    );
    return false;
  }
}

async function recalculateBuyboxes(
  prisma: PrismaClient,
  logger: PaymentLogger,
  subOrderId: string,
  variantIds: readonly string[],
): Promise<void> {
  for (const variantId of variantIds) {
    try {
      // Only needs `$transaction` on `prisma`.
      await recalculateBuybox(prisma, variantId);
    } catch (err: unknown) {
      logger.warn(
        { subOrderId, variantId, err: err instanceof Error ? err.message : String(err) },
        'auto-cancel buybox recalculation failed',
      );
    }
  }
}

/**
 * `lastBox`: only when that box is the last live one and still 7 days late (plan/50 SH-T46). A
 * part with a bought label is never cancelled by a job (SH-T48).
 */
/**
 * The system cancel of a whole seller part (hold ran out, cash too late, a digital charge declined
 * by plan/51 DG-T12): money back, stock and keys back, codes, campaigns and points reversed.
 * `false`: the part could not or need not be cancelled (already moved on, a label was bought).
 */
export async function autoCancelSubOrder(
  deps: AutoCancelDeps,
  subOrderId: string,
  reason: SystemCancelReason,
  lastBox?: string,
): Promise<boolean> {
  const { prisma, provider, providers, logger, now } = deps;
  try {
    const committed = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${subOrderId}::uuid FOR UPDATE`,
      );
      const sub = await tx.subOrder.findUnique({
        where: { id: subOrderId },
        include: {
          order: { select: { checkoutSessionId: true } },
          lines: { select: { offerId: true, variantId: true } },
        },
      });
      if (!sub || !canTransition(sub.status, 'cancelled', 'system').allowed) {
        return null;
      }
      const labelled = await tx.shippingLabel.count({
        where: { subOrderId, kind: 'outbound', status: 'bought' },
      });
      if (labelled > 0) return null;
      if (lastBox !== undefined) {
        const live = await tx.parcel.findMany({
          where: { subOrderId, status: { not: 'cancelled' } },
          select: { id: true, status: true, packBy: true },
        });
        const [only] = live;
        if (live.length !== 1 || !only || only.id !== lastBox) return null;
        if (!canCancelBox(false, only, 'system', now, true)) return null;
      }
      // Checks a running capture or label (409) under the lock; a part that was charged is
      // refunded whole, otherwise the hold is released (plan/50 SH-T45).
      const call = await beginPartCancel(tx, sub.id, 'system');
      await tx.parcel.updateMany({
        where: { subOrderId: sub.id },
        data: { status: 'cancelled', cancelledAt: now },
      });
      await tx.subOrder.update({
        where: { id: sub.id },
        data: {
          status: 'cancelled',
          cancelledAt: now,
          cancelledBy: 'system',
          cancelReason: reason,
          cancelNote: null,
        },
      });
      const variantIds = await returnCommittedStock(
        tx,
        stockSessionOf(sub),
        sub.lines.map((l) => l.offerId),
      );
      // plan/51 DG-T12: keys sold to a part that never released go back to free.
      if (sub.kind === 'digital' && (await returnSoldKeys(tx, sub.id)) > 0) {
        for (const offerId of new Set(sub.lines.map((l) => l.offerId))) {
          await refreshDigitalOfferStatus(tx, offerId);
        }
        variantIds.push(...sub.lines.map((l) => l.variantId));
      }
      await reverseCouponRedemptionsIfFullCancel(tx, sub.orderId, now);
      await reverseCampaignUsesForSubOrder(tx, sub.id, now);
      // CP-D49: the parcel's points go back to the buyer.
      await returnSpentPoints(tx, sub.id);
      await syncOrderStatus(tx, sub.orderId);
      await closeHoldIfAllCancelled(tx, sub.orderId, null, now);
      await tx.orderEvent.create({
        data: {
          orderId: sub.orderId,
          subOrderId: sub.id,
          type: 'cancelled',
          payload: { reason },
          actorType: 'system',
          actorAccountId: null,
        },
      });
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'sub_order',
          aggregateId: sub.id,
          eventType: DomainEvent.SUBORDER_CANCELLED,
          payload: {
            orderId: sub.orderId,
            subOrderId: sub.id,
            sellerId: sub.sellerId,
            reason,
          },
        },
      });
      await tx.auditEvent.create({
        data: {
          actorAccountId: null,
          action: 'orders.suborder_cancelled',
          targetType: 'sub_order',
          targetId: sub.id,
          before: { status: sub.status },
          after: { status: 'cancelled', reason },
        },
      });
      return { call, variantIds };
    });

    if (!committed) return false;
    await recalculateBuyboxes(prisma, logger, subOrderId, committed.variantIds);
    if (committed.call) {
      const ctx = { prisma, provider, ...(providers ? { providers } : {}), logger };
      try {
        if (committed.call.kind === 'void') {
          await runVoid(ctx, committed.call.call, SYSTEM_ACTOR);
        } else {
          await runRefund(ctx, committed.call.call, SYSTEM_ACTOR);
        }
      } catch (err: unknown) {
        logger.warn(
          { subOrderId, err: err instanceof Error ? err.message : String(err) },
          'auto-cancel money left to payment settle sweeper',
        );
      }
    }
    return true;
  } catch (err: unknown) {
    logger.warn(
      { subOrderId, reason, err: err instanceof Error ? err.message : String(err) },
      'auto-cancel skipped',
    );
    return false;
  }
}

/**
 * Daily 9:00 UTC overdue delivery email to admins with `order:manage` (plan/42 section 8, OL-7b).
 * Sends nothing when 0 overdue parcels exist.
 */
export async function sendOverdueDailyMail({
  prisma,
  reader,
  mailQueue,
  links,
  logger,
  startAt = null,
  now = new Date(),
}: {
  prisma: PrismaClient;
  reader: Pick<NoticeReader, 'orderAdmins'>;
  mailQueue: MailQueueLike;
  links: Pick<NoticeLinks, 'adminDeliveries'>;
  logger: PaymentLogger;
  startAt?: Date | null;
  now?: Date;
}): Promise<{ overdueCount: number; emailsEnqueued: number }> {
  const cutoff = new Date(now.getTime() - DELIVERY_OVERDUE_DAYS * 86_400_000);
  const overdue = await prisma.parcel.findMany({
    where: {
      // plan/50 SH-T52: our delivery staff's boxes only; the carrier has its own tracking (SH5).
      ...STAFF_BOX,
      status: 'picked_up',
      pickedUpAt: { lte: cutoff },
      subOrder: {
        commissionMinor: { not: null },
        ...(startAt ? { order: { placedAt: { gte: startAt } } } : {}),
      },
    },
    select: {
      parcelCode: true,
      pickedUpAt: true,
      subOrder: { select: { sellerNameSnapshot: true, order: { select: { orderNumber: true } } } },
    },
    orderBy: { pickedUpAt: 'asc' },
    take: 100,
  });

  if (overdue.length === 0) {
    return { overdueCount: 0, emailsEnqueued: 0 };
  }

  const admins = await reader.orderAdmins();
  if (admins.length === 0) {
    return { overdueCount: overdue.length, emailsEnqueued: 0 };
  }

  const dateKey = now.toISOString().slice(0, 10);
  const lines = overdue.map((o) => {
    const code = o.parcelCode ? ` (${o.parcelCode})` : '';
    const picked = o.pickedUpAt ? o.pickedUpAt.toISOString().slice(0, 10) : 'unknown';
    return `- ${o.subOrder.order.orderNumber}${code} · ${o.subOrder.sellerNameSnapshot} · picked up ${picked}`;
  });
  const subject = `Daily overdue deliveries: ${overdue.length} parcel${overdue.length === 1 ? '' : 's'}`;
  const text = `The following parcels were picked up ${DELIVERY_OVERDUE_DAYS}+ days ago and are still not delivered:\n\n${lines.join('\n')}\n\nOpen Overdue deliveries: ${links.adminDeliveries()}?view=overdue&list=all\n`;

  for (const admin of admins) {
    await mailQueue.add(
      'send',
      { to: admin.email, subject, text, key: 'staff.overdue' },
      {
        jobId: `overdue_daily_${dateKey}_${admin.accountId}`,
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { age: 7 * 24 * 3600 },
        removeOnFail: { age: 30 * 24 * 3600 },
      },
    );
  }
  logger.info(
    { overdueCount: overdue.length, emailsEnqueued: admins.length },
    'daily overdue delivery emails enqueued',
  );
  return { overdueCount: overdue.length, emailsEnqueued: admins.length };
}

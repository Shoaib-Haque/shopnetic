import { Prisma, type PrismaClient } from '@shopnetic/db';
import {
  COD_UNPICKED_CANCEL_DAYS,
  DELIVERY_OVERDUE_DAYS,
  HOLD_EXPIRY_CANCEL_HOURS,
  HOLD_EXPIRY_REMIND_HOURS,
  cancelStatusOf,
  canTransition,
  type SystemCancelReason,
} from '@shopnetic/contracts';
import { DomainEvent, type MailSendJob } from '@shopnetic/events';
import {
  beginVoid,
  returnCommittedStock,
  returnSpentPoints,
  reverseCouponRedemptionsIfFullCancel,
  reverseCampaignUsesForSubOrder,
  runVoid,
  stockSessionOf,
  syncOrderStatus,
  SYSTEM_ACTOR,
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
const UNPACKED = ['pending', 'confirmed'] as const;
/** Work left for the seller: nothing packed yet, or one box gone and another waiting (plan/50 SH2). */
const STILL_TO_PACK = {
  OR: [
    { status: { in: [...UNPACKED] } },
    { status: 'picked_up', parcels: { some: { status: 'waiting' } } },
  ],
} satisfies Prisma.SubOrderWhereInput;

export interface DeadlineSweepResult {
  markedLate: number;
  shipByReminders: number;
  holdReminders: number;
  cancelledCard: number;
  cancelledCod: number;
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
 * 1) Mark `lateAt` when ship-by passed and a box is still un-packed.
 * 2) Send seller ship-by reminders (day before & day of, UTC) once.
 * 3) Send 2-day hold-expiry reminder (seller if nothing is packed, admin if a box is) once.
 * 4) Auto-cancel card parcels 12h before hold expiry and COD parcels 7d after placement. Never after
 *    the first box has left: the money is taken then (plan/50 SH-T19).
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
  };
  const orderFilter: Prisma.OrderWhereInput = startAt ? { placedAt: { gte: startAt } } : {};

  // 1) Mark lateAt once shipBy has passed on pending/confirmed sub-orders.
  const lateUpdated = await prisma.subOrder.updateMany({
    where: {
      commissionMinor: { not: null },
      ...STILL_TO_PACK,
      lateAt: null,
      shipBy: { lt: now },
      order: orderFilter,
    },
    data: { lateAt: now },
  });
  result.markedLate = lateUpdated.count;

  // 2) Seller ship-by reminders (day-of UTC and day-before UTC).
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const tomorrowStart = new Date(todayStart.getTime() + 86_400_000);
  const dayAfterStart = new Date(tomorrowStart.getTime() + 86_400_000);

  const dayBeforeCandidates = await prisma.subOrder.findMany({
    where: {
      commissionMinor: { not: null },
      ...STILL_TO_PACK,
      shipByRemindedDayBeforeAt: null,
      shipBy: { gte: tomorrowStart, lt: dayAfterStart },
      order: orderFilter,
    },
    select: { id: true, orderId: true, sellerId: true },
  });
  for (const row of dayBeforeCandidates) {
    const sent = await prisma.$transaction(async (tx) => {
      const updated = await tx.subOrder.updateMany({
        where: {
          id: row.id,
          ...STILL_TO_PACK,
          shipByRemindedDayBeforeAt: null,
        },
        data: { shipByRemindedDayBeforeAt: now },
      });
      if (updated.count === 0) return false;
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'sub_order',
          aggregateId: row.id,
          eventType: DomainEvent.SUBORDER_SHIP_BY_REMINDER,
          payload: {
            orderId: row.orderId,
            subOrderId: row.id,
            sellerId: row.sellerId,
            kind: 'tomorrow',
          },
        },
      });
      return true;
    });
    if (sent) result.shipByReminders++;
  }

  const dayOfCandidates = await prisma.subOrder.findMany({
    where: {
      commissionMinor: { not: null },
      ...STILL_TO_PACK,
      shipByRemindedDayOfAt: null,
      shipBy: { gte: todayStart, lt: tomorrowStart },
      order: orderFilter,
    },
    select: { id: true, orderId: true, sellerId: true },
  });
  for (const row of dayOfCandidates) {
    const sent = await prisma.$transaction(async (tx) => {
      const updated = await tx.subOrder.updateMany({
        where: {
          id: row.id,
          ...STILL_TO_PACK,
          shipByRemindedDayOfAt: null,
        },
        data: { shipByRemindedDayOfAt: now },
      });
      if (updated.count === 0) return false;
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'sub_order',
          aggregateId: row.id,
          eventType: DomainEvent.SUBORDER_SHIP_BY_REMINDER,
          payload: {
            orderId: row.orderId,
            subOrderId: row.id,
            sellerId: row.sellerId,
            kind: 'today',
          },
        },
      });
      return true;
    });
    if (sent) result.shipByReminders++;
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
        order: { paymentMethodType: 'card', ...orderFilter },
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
  const cardSubs = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT s.id
    FROM orders.sub_order s
    JOIN orders."order" o ON o.id = s.order_id
    JOIN payment."authorization" pa ON pa.sub_order_id = s.id
    WHERE s.commission_minor IS NOT NULL
      AND s.status::text = ANY(${[...OPEN_PRE_PICKUP]}::text[])
      AND o.payment_method_type::text = 'card'
      AND (${startAt ?? null}::timestamptz IS NULL OR o.placed_at >= ${startAt ?? null}::timestamptz)
      AND (
        pa.status::text = 'expired'
        OR (pa.status::text = 'authorized' AND pa.auth_expires_at <= ${cancelCutoff})
      )
    ORDER BY s.id ASC
  `;
  for (const s of cardSubs) {
    if (
      await autoCancelSubOrder(
        { prisma, provider, ...(providers ? { providers } : {}), logger, now },
        s.id,
        'hold_expired',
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

  if (
    result.markedLate > 0 ||
    result.shipByReminders > 0 ||
    result.holdReminders > 0 ||
    result.cancelledCard > 0 ||
    result.cancelledCod > 0
  ) {
    logger.info({ ...result }, 'order deadline sweeper finished');
  }
  return result;
}

async function autoCancelSubOrder(
  deps: {
    prisma: PrismaClient;
    provider: PaymentProvider;
    providers?: PaymentProviderRegistry;
    logger: PaymentLogger;
    now: Date;
  },
  subOrderId: string,
  reason: SystemCancelReason,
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
          lines: { select: { offerId: true } },
        },
      });
      if (!sub || !canTransition(sub.status, 'cancelled', 'system').allowed) {
        return null;
      }
      // Checks running capture (409 PAYMENT_PENDING) and marks void_pending under lock.
      const voidCall = await beginVoid(tx, sub.id);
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
      await reverseCouponRedemptionsIfFullCancel(tx, sub.orderId, now);
      await reverseCampaignUsesForSubOrder(tx, sub.id, now);
      // CP-D49: the parcel's points go back to the buyer.
      await returnSpentPoints(tx, sub.id);
      await syncOrderStatus(tx, sub.orderId);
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
      return { voidCall, variantIds };
    });

    if (!committed) return false;
    // `recalculateBuybox` only needs `$transaction` on `prisma`.
    for (const variantId of committed.variantIds) {
      try {
        await recalculateBuybox(prisma, variantId);
      } catch (err: unknown) {
        logger.warn(
          { subOrderId, variantId, err: err instanceof Error ? err.message : String(err) },
          'auto-cancel buybox recalculation failed',
        );
      }
    }
    if (committed.voidCall) {
      try {
        await runVoid(
          { prisma, provider, ...(providers ? { providers } : {}), logger },
          committed.voidCall,
          SYSTEM_ACTOR,
        );
      } catch (err: unknown) {
        logger.warn(
          { subOrderId, err: err instanceof Error ? err.message : String(err) },
          'auto-cancel void left to payment settle sweeper',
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
      { to: admin.email, subject, text },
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

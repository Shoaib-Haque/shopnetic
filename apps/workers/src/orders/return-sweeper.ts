import { Prisma, type PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import {
  beginReturnRefund,
  PaymentError,
  returnCommittedStock,
  runRefund,
  type PaymentContext,
  type PaymentLogger,
  type RefundCall,
} from '@shopnetic/payments';

export const RETURN_SWEEPER_QUEUE_NAME = 'return-sweeper';
export const RETURN_SWEEPER_SCHEDULER_ID = 'return-sweeper-every-15m';

const REMINDER_LEAD_MS = 24 * 3_600_000;

export interface ReturnSweepResult {
  reminders: number;
  autoAccepted: number;
}

export interface ReturnSweeperDeps {
  prisma: PrismaClient;
  logger: PaymentLogger;
  /** plan/47 RT3: pays the card refund of an auto-accepted return right away (else the settle job). */
  payments?: PaymentContext;
  now?: Date;
}

/**
 * 15-minute sweeper (plan/47 RT-T16, RT-D5):
 * 1) 24h before `seller_deadline_at`, send `seller.return_inspect_reminder` once.
 * 2) Once `seller_deadline_at <= now` on `received` returns, auto-accept all lines as `resellable`
 *    and put stock back with `returnCommittedStock`.
 */
export async function sweepReturns({
  prisma,
  logger,
  payments,
  now = new Date(),
}: ReturnSweeperDeps): Promise<ReturnSweepResult> {
  const result: ReturnSweepResult = { reminders: 0, autoAccepted: 0 };

  // 1) 24-hour seller reminder (sent once per return)
  const reminderCutoff = new Date(now.getTime() + REMINDER_LEAD_MS);
  const dueReminders = await prisma.returnRequest.findMany({
    where: {
      status: 'received',
      sellerReminderSentAt: null,
      sellerDeadlineAt: { gt: now, lte: reminderCutoff },
    },
    select: {
      id: true,
      orderId: true,
      subOrderId: true,
      returnNumber: true,
      sellerDeadlineAt: true,
    },
    take: 100,
  });

  for (const r of dueReminders) {
    const sent = await prisma.$transaction(async (tx) => {
      const updated = await tx.returnRequest.updateMany({
        where: { id: r.id, status: 'received', sellerReminderSentAt: null },
        data: { sellerReminderSentAt: now },
      });
      if (updated.count === 0) return false;

      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: r.id,
          eventType: DomainEvent.RETURN_INSPECT_REMINDER,
          payload: {
            orderId: r.orderId,
            subOrderId: r.subOrderId,
            returnId: r.id,
            returnNumber: r.returnNumber,
            sellerDeadlineAt: r.sellerDeadlineAt?.toISOString() ?? null,
          },
        },
      });
      return true;
    });
    if (sent) result.reminders += 1;
  }

  // 2) Auto-accept expired `received` returns
  const expired = await prisma.returnRequest.findMany({
    where: {
      status: 'received',
      sellerDeadlineAt: { lte: now },
    },
    select: { id: true },
    take: 100,
  });

  for (const candidate of expired) {
    let refundCall: RefundCall | null = null;
    const accepted = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "orders"."return_request" WHERE "id" = ${candidate.id}::uuid FOR UPDATE`,
      );
      const ret = await tx.returnRequest.findUnique({
        where: { id: candidate.id },
        include: {
          order: { select: { checkoutSessionId: true } },
          lines: { include: { orderLine: { select: { offerId: true } } } },
        },
      });
      if (
        !ret ||
        ret.status !== 'received' ||
        !ret.sellerDeadlineAt ||
        ret.sellerDeadlineAt > now
      ) {
        return false;
      }

      const qtyByOffer = new Map<string, number>();
      for (const l of ret.lines) {
        await tx.returnLine.update({
          where: { id: l.id },
          data: {
            inspection: 'resellable',
            inspectionNote: null,
            inspectionPhotos: [],
          },
        });
        qtyByOffer.set(l.orderLine.offerId, (qtyByOffer.get(l.orderLine.offerId) ?? 0) + l.qty);
      }

      if (qtyByOffer.size > 0) {
        await returnCommittedStock(
          tx,
          ret.order.checkoutSessionId,
          [...qtyByOffer.keys()],
          qtyByOffer,
        );
      }

      await tx.returnRequest.update({
        where: { id: ret.id },
        data: {
          status: 'accepted',
          decidedAt: now,
        },
      });

      await tx.returnEvent.create({
        data: {
          returnId: ret.id,
          type: 'return.auto_accepted',
          payload: { reason: 'seller_deadline_elapsed' },
          actorType: 'system',
        },
      });

      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: ret.id,
          eventType: DomainEvent.RETURN_INSPECTED,
          payload: {
            orderId: ret.orderId,
            subOrderId: ret.subOrderId,
            returnId: ret.id,
            returnNumber: ret.returnNumber,
            outcome: 'accepted',
            autoAccepted: true,
          },
        },
      });

      // plan/47 RT-T8: the card refund is written with the acceptance (COD waits for RT4).
      try {
        refundCall = await beginReturnRefund(tx, ret.id);
      } catch (err: unknown) {
        if (!(err instanceof PaymentError)) throw err;
        logger.error(
          { returnId: ret.id, code: err.code, err: err.message },
          'return accepted but its refund could not be prepared; needs an admin',
        );
      }
      return true;
    });

    if (accepted) result.autoAccepted += 1;
    if (refundCall && payments) {
      try {
        await runRefund(payments, refundCall);
      } catch (err: unknown) {
        logger.warn(
          { returnId: candidate.id, err: err instanceof Error ? err.message : String(err) },
          'return refund left to the settle job',
        );
      }
    }
  }

  if (result.reminders > 0 || result.autoAccepted > 0) {
    logger.info(
      { reminders: result.reminders, autoAccepted: result.autoAccepted },
      'return sweeper completed',
    );
  }
  return result;
}

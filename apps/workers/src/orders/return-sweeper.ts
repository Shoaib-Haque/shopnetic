import { Prisma, type PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import {
  beginReturnRefund,
  PaymentError,
  returnCommittedStock,
  runRefund,
  settleAcceptedReturn,
  startSendBack,
  stockSessionOf,
  type PaymentContext,
  type PaymentLogger,
  type RefundCall,
  cancelUnsentReturns,
  remindSendBackNoScan,
  remindUnsentReturnLabels,
} from '@shopnetic/payments';

export const RETURN_SWEEPER_QUEUE_NAME = 'return-sweeper';
export const RETURN_SWEEPER_SCHEDULER_ID = 'return-sweeper-every-15m';

const REMINDER_LEAD_MS = 24 * 3_600_000;

export interface ReturnSweepResult {
  reminders: number;
  autoAccepted: number;
  /** plan/47 RT4: accepted returns with no refund yet (COD ones left by RT3) that were refunded. */
  caughtUp: number;
  /** plan/47 RT5: rejected items not escalated in 7 days, now going back to the buyer. */
  sentBack: number;
  /** plan/50 SH-T80: day-10 reminders of unused return labels. */
  labelReminders: number;
  /** plan/50 SH-D9: carrier returns cancelled on day 14 as "not sent". */
  notSent: number;
  /** plan/50 SH-T80: send-back labels without a scan for 7 days (seller reminded). */
  sendBackNoScan: number;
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
 * 3) plan/47 RT4: accepted returns that have no refund yet (COD returns accepted before the wallet
 *    existed, or a refund that could not be prepared) are refunded now; COD goes to the wallet.
 * 4) plan/47 RT5 (RT-D12, RT-P10): rejected items the buyer did not escalate within 7 days go back
 *    to the buyer: the return becomes a send-back task in the delivery pool.
 * 5) plan/50 SH-T80, SH-D9: carrier returns whose label is unused: buyer reminder on day 10,
 *    cancelled as "not sent" on day 14; send-back labels without a scan for 7 days remind the seller.
 */
export async function sweepReturns({
  prisma,
  logger,
  payments,
  now = new Date(),
}: ReturnSweeperDeps): Promise<ReturnSweepResult> {
  const result: ReturnSweepResult = {
    reminders: 0,
    autoAccepted: 0,
    caughtUp: 0,
    sentBack: 0,
    labelReminders: 0,
    notSent: 0,
    sendBackNoScan: 0,
  };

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
          subOrder: { select: { replacementOfReturnId: true } },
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
          stockSessionOf({
            replacementOfReturnId: ret.subOrder.replacementOfReturnId,
            order: ret.order,
          }),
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
            resolution: ret.resolution,
            autoAccepted: true,
          },
        },
      });

      // plan/47 RT-T8, RT5: the replacement parcel or the refund, with the acceptance (COD: to the
      // wallet at once, RT4).
      try {
        const next = await settleAcceptedReturn(tx, ret.id, now);
        refundCall = next.kind === 'refund' ? next.call : null;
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

  // 3) Catch-up: accepted with no refund row.
  const unpaid = await prisma.returnRequest.findMany({
    where: { status: 'accepted', refundId: null },
    select: { id: true },
    orderBy: { decidedAt: 'asc' },
    take: 50,
  });
  for (const candidate of unpaid) {
    let call: RefundCall | null = null;
    try {
      call = await prisma.$transaction((tx) => beginReturnRefund(tx, candidate.id));
    } catch (err: unknown) {
      if (!(err instanceof PaymentError)) throw err;
      logger.warn(
        { returnId: candidate.id, code: err.code, err: err.message },
        'accepted return still has no refund; needs an admin',
      );
      continue;
    }
    const after = await prisma.returnRequest.findUnique({
      where: { id: candidate.id },
      select: { refundId: true },
    });
    if (after?.refundId) result.caughtUp += 1;
    if (call && payments) {
      try {
        await runRefund(payments, call);
      } catch (err: unknown) {
        logger.warn(
          { returnId: candidate.id, err: err instanceof Error ? err.message : String(err) },
          'return refund left to the settle job',
        );
      }
    }
  }

  // 4) Send back rejected items the buyer did not escalate in time.
  const notEscalated = await prisma.returnRequest.findMany({
    where: {
      status: { in: ['rejected', 'refunded', 'replacement_sent'] },
      disputeId: null,
      escalationDeadlineAt: { lte: now },
    },
    select: { id: true },
    orderBy: { escalationDeadlineAt: 'asc' },
    take: 100,
  });
  for (const candidate of notEscalated) {
    const moved = await prisma.$transaction(async (tx) => {
      // Locked before the check: an escalation at the same moment waits or wins.
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "orders"."return_request" WHERE "id" = ${candidate.id}::uuid FOR UPDATE`,
      );
      const ret = await tx.returnRequest.findUnique({
        where: { id: candidate.id },
        select: { status: true, disputeId: true, escalationDeadlineAt: true },
      });
      // Escalated or moved on since the list was read.
      if (
        !ret ||
        ret.disputeId ||
        ret.status === 'under_review' ||
        !ret.escalationDeadlineAt ||
        ret.escalationDeadlineAt > now
      ) {
        return false;
      }
      return startSendBack(tx, candidate.id, 'not_escalated', { type: 'system', accountId: null });
    });
    if (moved) result.sentBack += 1;
  }

  // 5) Carrier returns (plan/50 SH-T80, SH-D9).
  result.notSent = await cancelUnsentReturns(prisma, now);
  result.labelReminders = await remindUnsentReturnLabels(prisma, now);
  result.sendBackNoScan = await remindSendBackNoScan(prisma, now);

  if (Object.values(result).some((n) => n > 0)) {
    logger.info({ ...result }, 'return sweeper completed');
  }
  return result;
}

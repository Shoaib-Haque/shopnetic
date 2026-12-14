import { Prisma, type PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import {
  PaymentError,
  beginRefund,
  runRefund,
  type PaymentContext,
  type PaymentLogger,
} from '@shopnetic/payments';

export const DISPUTE_SLA_QUEUE_NAME = 'dispute-sla';
export const DISPUTE_SLA_SCHEDULER_ID = 'dispute-sla-every-hour';

export interface DisputeSlaResult {
  autoRefunded: number;
  /** The refund cannot be paid (nothing captured, cash on delivery, already released). */
  escalated: number;
  skipped: number;
}

export interface DisputeSlaDeps {
  prisma: PrismaClient;
  payment: PaymentContext;
  logger: PaymentLogger;
  now?: Date;
}

/**
 * Hourly A-to-Z dispute 72h seller SLA sweeper (plan/35 section 2.4 & 4):
 * Auto-resolves `seller_response_pending` cases past `sellerDeadlineAt` in favor of the buyer
 * with a full refund.
 */
export async function sweepDisputeSla({
  prisma,
  payment,
  logger,
  now = new Date(),
}: DisputeSlaDeps): Promise<DisputeSlaResult> {
  const overdue = await prisma.disputeCase.findMany({
    where: {
      status: 'seller_response_pending',
      sellerDeadlineAt: { lte: now },
      // plan/47 RT5: an escalated return was answered by the seller's inspection; staff decide.
      claimReason: { not: 'return_rejected' },
    },
    select: { id: true },
    orderBy: { sellerDeadlineAt: 'asc' },
    take: 100,
  });

  let autoRefunded = 0;
  let escalated = 0;
  let skipped = 0;

  for (const row of overdue) {
    try {
      const outcome = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "review"."dispute_case" WHERE "id" = ${row.id}::uuid FOR UPDATE`,
        );
        const d = await tx.disputeCase.findUnique({ where: { id: row.id } });
        if (
          !d ||
          d.status !== 'seller_response_pending' ||
          d.claimReason === 'return_rejected' ||
          d.sellerDeadlineAt > now
        ) {
          return null;
        }
        // beginRefund pays nothing for cash on delivery and returns null, which would close the
        // case as refunded with no money moved.
        const order = await tx.order.findUnique({
          where: { id: d.orderId },
          select: { paymentMethodType: true },
        });
        if (order?.paymentMethodType !== 'card') {
          await escalateLocked(tx, d);
          return { escalated: true as const };
        }

        const refundCall = await beginRefund(tx, d.subOrderId, 'full');
        const summary = 'Auto-resolved: seller did not respond within the 72-hour SLA.';

        await tx.disputeMessage.create({
          data: {
            disputeId: d.id,
            senderAccountId: d.buyerAccountId,
            senderRole: 'staff',
            body: summary,
          },
        });
        await tx.disputeCase.update({
          where: { id: d.id },
          data: {
            status: 'resolved_refund',
            resolutionSummary: summary,
          },
        });
        await tx.reviewOutbox.create({
          data: {
            aggregateType: 'dispute_case',
            aggregateId: d.id,
            eventType: DomainEvent.DISPUTE_RESOLVED,
            payload: {
              disputeId: d.id,
              caseNumber: d.caseNumber,
              subOrderId: d.subOrderId,
              decision: 'resolved_refund',
              reason: 'sla_breach',
            },
          },
        });

        return { disputeId: d.id, refundCall };
      });

      if (!outcome) {
        skipped++;
        continue;
      }
      if ('escalated' in outcome) {
        escalated++;
        continue;
      }

      if (outcome.refundCall) {
        await runRefund(payment, outcome.refundCall, {
          type: 'system',
          accountId: null,
        }).catch((err: unknown) => {
          logger.warn(
            { disputeId: outcome.disputeId, err: err instanceof Error ? err.message : String(err) },
            'dispute SLA refund run deferred to settle job',
          );
        });
      }
      autoRefunded++;
    } catch (err: unknown) {
      // A running payment operation clears up; try again next hour. Any other payment refusal
      // never will, so an admin decides instead of retrying forever (plan/35 section 4).
      if (err instanceof PaymentError && err.code !== 'PAYMENT_PENDING') {
        try {
          if (await escalate(prisma, row.id, now)) {
            escalated++;
            continue;
          }
        } catch (escalateErr: unknown) {
          logger.warn(
            {
              disputeId: row.id,
              err: escalateErr instanceof Error ? escalateErr.message : String(escalateErr),
            },
            'dispute SLA escalation failed',
          );
        }
      }
      skipped++;
      logger.warn(
        { disputeId: row.id, err: err instanceof Error ? err.message : String(err) },
        'dispute SLA sweep failed for case',
      );
    }
  }

  if (escalated > 0) {
    logger.info({ escalated }, 'dispute SLA cases sent to admins: refund not possible');
  }
  return { autoRefunded, escalated, skipped };
}

/** Moves an overdue case whose refund cannot be paid to `under_review` for an admin. */
async function escalate(prisma: PrismaClient, disputeId: string, now: Date): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "review"."dispute_case" WHERE "id" = ${disputeId}::uuid FOR UPDATE`,
    );
    const d = await tx.disputeCase.findUnique({ where: { id: disputeId } });
    if (!d || d.status !== 'seller_response_pending' || d.sellerDeadlineAt > now) return false;
    await escalateLocked(tx, d);
    return true;
  });
}

async function escalateLocked(
  tx: Prisma.TransactionClient,
  d: { id: string; status: string; buyerAccountId: string },
): Promise<void> {
  await tx.disputeMessage.create({
    data: {
      disputeId: d.id,
      senderAccountId: d.buyerAccountId,
      senderRole: 'staff',
      body: 'The seller did not respond within 72 hours, but no automatic card refund is possible for this parcel. An admin will decide.',
    },
  });
  await tx.disputeCase.update({ where: { id: d.id }, data: { status: 'under_review' } });
  await tx.auditEvent.create({
    data: {
      actorAccountId: null,
      action: 'dispute.sla_escalated',
      targetType: 'dispute_case',
      targetId: d.id,
      before: { status: d.status },
      after: { status: 'under_review' },
    },
  });
}

import { Prisma, type PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import {
  beginRefund,
  runRefund,
  type PaymentContext,
  type PaymentLogger,
} from '@shopnetic/payments';

export const DISPUTE_SLA_QUEUE_NAME = 'dispute-sla';
export const DISPUTE_SLA_SCHEDULER_ID = 'dispute-sla-every-hour';

export interface DisputeSlaResult {
  autoRefunded: number;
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
    },
    select: { id: true },
    orderBy: { sellerDeadlineAt: 'asc' },
    take: 100,
  });

  let autoRefunded = 0;
  let skipped = 0;

  for (const row of overdue) {
    try {
      const outcome = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "review"."dispute_case" WHERE "id" = ${row.id}::uuid FOR UPDATE`,
        );
        const d = await tx.disputeCase.findUnique({ where: { id: row.id } });
        if (!d || d.status !== 'seller_response_pending' || d.sellerDeadlineAt > now) {
          return null;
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
      skipped++;
      logger.warn(
        { disputeId: row.id, err: err instanceof Error ? err.message : String(err) },
        'dispute SLA sweep failed for case',
      );
    }
  }

  return { autoRefunded, skipped };
}

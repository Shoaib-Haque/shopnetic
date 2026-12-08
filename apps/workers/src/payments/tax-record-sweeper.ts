import type { PrismaClient } from '@shopnetic/db';
import {
  TAX_NOT_RECORDED,
  TAX_RECORD_GRACE_MS,
  findTaxRecordCandidates,
  raiseTaxIssue,
  recordParcelTax,
  type TaxRecordContext,
  type TaxRecordResult,
} from '@shopnetic/payments';

/** plan/33 TX-T15: one job per parcel that has tax to record in Stripe. */
export const TAX_RECORD_QUEUE_NAME = 'tax-record';
export const TAX_RECORD_SWEEP_QUEUE_NAME = 'tax-record-sweep';
export const TAX_RECORD_SWEEP_SCHEDULER_ID = 'tax-record-sweep-every-1m';
export const TAX_RECORD_SWEEP_MS = 60_000;
export const TAX_RECORD_ATTEMPTS = 5;
/** First retry after 30 s, then 1, 2, 4 min. */
export const TAX_RECORD_BACKOFF_MS = 30_000;
/** A failed job keeps its id this long, so the sweep does not queue the parcel again sooner. */
export const TAX_RECORD_FAILED_KEEP_S = 60 * 60;

export interface TaxRecordJob {
  subOrderId: string;
}

export interface TaxRecordQueue {
  add(
    name: string,
    data: TaxRecordJob,
    opts: {
      jobId: string;
      attempts: number;
      backoff: { type: 'exponential'; delay: number };
      removeOnComplete: boolean;
      removeOnFail: { age: number };
    },
  ): Promise<unknown>;
}

export interface TaxRecordSweepLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/** BullMQ job ids must not contain ':'. One id per parcel: a parcel is never queued twice. */
export function taxRecordJobId(subOrderId: string): string {
  return `tax-record-${subOrderId}`;
}

/**
 * Every minute: queue a `tax-record` job for each parcel with a sale or reversal due, and raise
 * `tax_not_recorded` for those due longer than 1 h (TX-T15). A parcel whose job failed 5 times is
 * queued again an hour later, when its failed job is gone.
 */
export async function sweepTaxRecords(params: {
  prisma: PrismaClient;
  queue: TaxRecordQueue;
  logger: TaxRecordSweepLogger;
  now?: Date;
}): Promise<{ queued: number; flagged: number }> {
  const { prisma, queue, logger } = params;
  const now = params.now ?? new Date();
  const candidates = await findTaxRecordCandidates(prisma, 200);
  let flagged = 0;
  for (const c of candidates) {
    await queue.add(
      'record',
      { subOrderId: c.subOrderId },
      {
        jobId: taxRecordJobId(c.subOrderId),
        attempts: TAX_RECORD_ATTEMPTS,
        backoff: { type: 'exponential', delay: TAX_RECORD_BACKOFF_MS },
        removeOnComplete: true,
        removeOnFail: { age: TAX_RECORD_FAILED_KEEP_S },
      },
    );
    if (now.getTime() - c.dueSince.getTime() < TAX_RECORD_GRACE_MS) continue;
    const parcel = await prisma.subOrder.findUnique({
      where: { id: c.subOrderId },
      select: { taxMinor: true },
    });
    if (!parcel) continue;
    // No provider ref: this issue does not stop the retries (a refusal by Stripe does).
    const raised = await raiseTaxIssue(prisma, {
      kind: 'tax_not_recorded',
      subOrderId: c.subOrderId,
      providerRef: null,
      expectedMinor: parcel.taxMinor,
      note: `${TAX_NOT_RECORDED}: due since ${c.dueSince.toISOString()}, still not in Stripe`,
      now,
    });
    if (raised) {
      flagged += 1;
      logger.warn({ subOrderId: c.subOrderId }, 'tax not recorded after 1 h; issue raised');
    }
  }
  if (candidates.length > 0) {
    logger.info({ queued: candidates.length, flagged }, 'tax record sweep');
  }
  return { queued: candidates.length, flagged };
}

/** The `tax-record` job: throws to let BullMQ retry (network, Stripe 5xx, bad key). */
export function processTaxRecordJob(ctx: TaxRecordContext) {
  return async (job: { data: TaxRecordJob }): Promise<TaxRecordResult> =>
    recordParcelTax(ctx, job.data.subOrderId);
}

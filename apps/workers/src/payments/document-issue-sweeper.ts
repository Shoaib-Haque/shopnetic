import { UnrecoverableError } from 'bullmq';
import type { PrismaClient } from '@shopnetic/db';
import {
  DOCUMENT_ISSUE_GRACE_MS,
  DOCUMENT_NOT_ISSUED,
  DocumentAmountMismatchError,
  findDocumentCandidates,
  issueDocument,
  raiseDocumentIssue,
  type DocumentIssueContext,
  type DocumentTarget,
  type IssueDocumentResult,
} from '@shopnetic/payments';

/** plan/46 INV-T7: one job per paid parcel (invoice) or succeeded refund (credit note). */
export const DOCUMENT_ISSUE_QUEUE_NAME = 'document-issue';
export const DOCUMENT_ISSUE_SWEEP_QUEUE_NAME = 'document-issue-sweep';
export const DOCUMENT_ISSUE_SWEEP_SCHEDULER_ID = 'document-issue-sweep-every-1m';
export const DOCUMENT_ISSUE_SWEEP_MS = 60_000;
export const DOCUMENT_ISSUE_ATTEMPTS = 5;
/** First retry after 30 s, then 1, 2, 4 min. */
export const DOCUMENT_ISSUE_BACKOFF_MS = 30_000;
/**
 * A document whose job failed all tries is queued again this long after. BullMQ only clears aged
 * failed jobs when another job in the queue finishes, so the sweep removes the old one itself
 * (a job id that still exists makes `add` a no-op).
 */
export const DOCUMENT_ISSUE_FAILED_KEEP_S = 60 * 60;

/**
 * The minute sweep looks at what was paid or refunded in these days. Three times a night it looks
 * at everything, for the rare older one: a document whose tries failed for a week, or an old
 * payment that was only recorded now.
 */
export const DOCUMENT_ISSUE_WINDOW_MS = 7 * 86_400_000;
const FULL_CHECK_HOUR_UTC = 3;

export function documentSweepSince(now: Date): Date | null {
  const isFullCheck = now.getUTCHours() === FULL_CHECK_HOUR_UTC && now.getUTCMinutes() % 20 === 0;
  return isFullCheck ? null : new Date(now.getTime() - DOCUMENT_ISSUE_WINDOW_MS);
}

export type DocumentIssueJob = DocumentTarget;

export interface DocumentIssueQueuedJob {
  attemptsMade: number;
  finishedOn?: number | undefined;
  isFailed(): Promise<boolean>;
  remove(): Promise<void>;
}

export interface DocumentIssueQueue {
  getJob(jobId: string): Promise<DocumentIssueQueuedJob | undefined>;
  add(
    name: string,
    data: DocumentIssueJob,
    opts: {
      jobId: string;
      attempts: number;
      backoff: { type: 'exponential'; delay: number };
      removeOnComplete: boolean;
      removeOnFail: { age: number };
    },
  ): Promise<unknown>;
}

export interface DocumentIssueSweepLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/** BullMQ job ids must not contain ':'. `doc-invoice-<subOrderId>` / `doc-credit_note-<refundId>`. */
export function documentIssueJobId(target: DocumentTarget): string {
  return target.kind === 'invoice'
    ? `doc-invoice-${target.subOrderId}`
    : `doc-credit_note-${target.refundId}`;
}

/**
 * Every minute (last 7 days, everything at night): queue a `document-issue` job for each paid
 * parcel without an invoice PDF and each
 * succeeded refund without a credit note PDF (oldest due first, INV-T17). Raises
 * `document_not_issued` only when due longer than 1 h AND the job has already run at least once
 * (`attemptsMade >= 1`, INV-T9) — a candidate queued for the first time (e.g. pre-release backlog)
 * or waiting with 0 attempts never raises. A job that failed 5 times is queued again an hour later:
 * the sweep removes the old failed job, then adds a fresh one.
 */
export async function sweepDocumentIssues(params: {
  prisma: PrismaClient;
  queue: DocumentIssueQueue;
  logger: DocumentIssueSweepLogger;
  now?: Date;
}): Promise<{ queued: number; flagged: number }> {
  const { prisma, queue, logger } = params;
  const now = params.now ?? new Date();
  const candidates = await findDocumentCandidates(prisma, 200, documentSweepSince(now));
  let queued = 0;
  let flagged = 0;

  for (const c of candidates) {
    const ref = c.kind === 'invoice' ? c.subOrderId : c.refundId;
    const dueSince: unknown = c.dueSince;
    if (!(dueSince instanceof Date) || Number.isNaN(dueSince.getTime())) {
      logger.warn(
        { kind: c.kind, ourRef: ref },
        'document candidate missing valid dueSince; skipping row',
      );
      continue;
    }

    const target: DocumentTarget =
      c.kind === 'invoice'
        ? { kind: 'invoice', subOrderId: c.subOrderId }
        : { kind: 'credit_note', refundId: c.refundId };
    const jobId = documentIssueJobId(target);
    const previous = await queue.getJob(jobId);
    const hasRun = previous !== undefined && previous.attemptsMade >= 1;
    if (
      previous &&
      (await previous.isFailed()) &&
      now.getTime() - (previous.finishedOn ?? 0) >= DOCUMENT_ISSUE_FAILED_KEEP_S * 1000
    ) {
      await previous.remove();
    }
    await queue.add('issue', target, {
      jobId,
      attempts: DOCUMENT_ISSUE_ATTEMPTS,
      backoff: { type: 'exponential', delay: DOCUMENT_ISSUE_BACKOFF_MS },
      removeOnComplete: true,
      removeOnFail: { age: DOCUMENT_ISSUE_FAILED_KEEP_S },
    });
    queued += 1;

    if (now.getTime() - dueSince.getTime() < DOCUMENT_ISSUE_GRACE_MS || !hasRun) continue;

    let ourRef: string;
    let expectedMinor: bigint | null = null;
    if (c.kind === 'invoice') {
      ourRef = c.subOrderId;
      const parcel = await prisma.subOrder.findUnique({
        where: { id: c.subOrderId },
        select: { totalMinor: true },
      });
      if (!parcel) continue;
      expectedMinor = parcel.totalMinor;
    } else {
      ourRef = c.refundId;
      const refund = await prisma.paymentRefund.findUnique({
        where: { id: c.refundId },
        select: { amountMinor: true },
      });
      if (!refund) continue;
      expectedMinor = -refund.amountMinor;
    }

    const raised = await raiseDocumentIssue(prisma, {
      ourRef,
      expectedMinor,
      actualMinor: null,
      note: `${DOCUMENT_NOT_ISSUED}: ${c.kind === 'invoice' ? 'invoice' : 'credit note'} due since ${dueSince.toISOString()}, still has no stored PDF`,
      now,
    });
    if (raised) {
      flagged += 1;
      logger.warn(
        { kind: c.kind, ourRef },
        'document not issued after 1 h; reconciliation issue raised',
      );
    }
  }

  if (queued > 0) {
    logger.info({ queued, flagged }, 'document issue sweep');
  }
  return { queued, flagged };
}

/**
 * The `document-issue` job processor. `DocumentAmountMismatchError` is non-retryable
 * (`UnrecoverableError`) and raises `document_not_issued` immediately.
 */
export function processDocumentIssueJob(ctx: DocumentIssueContext) {
  return async (job: { data: DocumentIssueJob }): Promise<IssueDocumentResult> => {
    try {
      return await issueDocument(ctx, job.data);
    } catch (err) {
      if (err instanceof DocumentAmountMismatchError) {
        throw new UnrecoverableError(err.message);
      }
      throw err;
    }
  };
}

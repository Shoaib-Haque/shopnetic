import type { PrismaClient } from '@shopnetic/db';
import type { StripeEventJob } from '@shopnetic/events';
import type { JobsOptions } from 'bullmq';

export const STRIPE_EVENTS_REDRIVE_QUEUE_NAME = 'stripe-events-redrive';
export const STRIPE_EVENTS_REDRIVE_SCHEDULER_ID = 'stripe-events-redrive-every-5m';

export const STRIPE_EVENTS_REDRIVE_AGE_MS = 5 * 60 * 1000;
export const STRIPE_EVENTS_REDRIVE_BATCH_SIZE = 50;
export const MAX_STRIPE_EVENT_REDRIVE_ATTEMPTS = 10;

export interface StripeEventsRedriveLogger {
  info(obj: Record<string, unknown> | string, msg?: string): void;
  warn(obj: Record<string, unknown> | string, msg?: string): void;
}

export interface StripeEventsQueueLike {
  add(name: string, data: StripeEventJob, opts?: JobsOptions): Promise<unknown>;
  getJob?(
    jobId: string,
  ): Promise<{ isFailed(): Promise<boolean>; remove(): Promise<void> } | undefined>;
}

export interface SweepStripeEventsRedriveParams {
  prisma: Pick<PrismaClient, 'providerEvent'>;
  stripeEventsQueue: StripeEventsQueueLike;
  logger?: StripeEventsRedriveLogger;
  now?: Date;
}

export interface SweepStripeEventsRedriveResult {
  scanned: number;
  enqueued: number;
  skippedMaxAttempts: number;
}

/**
 * plan/44 H2 (S3-fix): re-enqueues `payment.provider_event` rows that remain unprocessed
 * (`processed_at IS NULL` and `received_at <= now - 5m`) after queue-add failures or
 * exhausted BullMQ retries, capping at `MAX_STRIPE_EVENT_REDRIVE_ATTEMPTS`.
 */
export async function sweepStripeEventsRedrive(
  params: SweepStripeEventsRedriveParams,
): Promise<SweepStripeEventsRedriveResult> {
  const { prisma, stripeEventsQueue, logger, now = new Date() } = params;
  const cutoff = new Date(now.getTime() - STRIPE_EVENTS_REDRIVE_AGE_MS);

  const rows = await prisma.providerEvent.findMany({
    where: {
      processedAt: null,
      receivedAt: { lte: cutoff },
      attempts: { lt: MAX_STRIPE_EVENT_REDRIVE_ATTEMPTS },
    },
    orderBy: { receivedAt: 'asc' },
    take: STRIPE_EVENTS_REDRIVE_BATCH_SIZE,
    select: { id: true, eventRef: true, type: true, attempts: true },
  });

  const skippedMaxAttempts =
    typeof prisma.providerEvent.count === 'function'
      ? await prisma.providerEvent.count({
          where: {
            processedAt: null,
            receivedAt: { lte: cutoff },
            attempts: { gte: MAX_STRIPE_EVENT_REDRIVE_ATTEMPTS },
          },
        })
      : 0;

  if (skippedMaxAttempts > 0) {
    logger?.warn(
      { skippedMaxAttempts, maxAttempts: MAX_STRIPE_EVENT_REDRIVE_ATTEMPTS },
      'stripe events exceeded max redrive attempts; skipping',
    );
  }

  let enqueued = 0;

  for (const row of rows) {
    if (stripeEventsQueue.getJob) {
      const existing = await stripeEventsQueue.getJob(row.eventRef).catch(() => undefined);
      if (existing && (await existing.isFailed().catch(() => false))) {
        await existing.remove().catch(() => {});
      }
    }

    await stripeEventsQueue.add(
      'process',
      { providerEventId: row.id, eventRef: row.eventRef },
      {
        jobId: row.eventRef,
        attempts: 5,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: { count: 500 },
        removeOnFail: { count: 5000 },
      },
    );
    enqueued++;
  }

  if (enqueued > 0 || skippedMaxAttempts > 0) {
    logger?.info(
      { scanned: rows.length, enqueued, skippedMaxAttempts },
      'stripe events redrive finished',
    );
  }

  return { scanned: rows.length, enqueued, skippedMaxAttempts };
}

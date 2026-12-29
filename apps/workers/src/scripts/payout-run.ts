import { pathToFileURL } from 'node:url';
import { getPrismaClient } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import {
  assertTestStripeKey,
  createStripeClient,
  payoutWeekOf,
  StripePaymentProvider,
} from '@shopnetic/payments';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { QueueName, type NotificationDispatchJob } from '@shopnetic/events';
import { runWeeklyPayouts } from '../payouts/payout-run.js';
import { SEND_JOB_DEFAULTS } from '../mail/send-failure.js';

const log = createLogger({ service: 'payout-run-cli' });

export interface PayoutCliArgs {
  week: Date;
  retryOnly: boolean;
}

/**
 * `--week=YYYY-MM-DD` (a Monday, not after this week; default this week) and `--retry-failed`
 * (only that week's open rows, PO-T16). Anything else is refused.
 */
export function parsePayoutCliArgs(argv: string[], now: Date = new Date()): PayoutCliArgs {
  let weekArg: string | undefined;
  let retryOnly = false;
  for (const arg of argv) {
    if (arg.startsWith('--week=')) weekArg = arg.slice('--week='.length);
    else if (arg === '--retry-failed') retryOnly = true;
    else throw new Error(`Unknown argument "${arg}". Use --week=YYYY-MM-DD and --retry-failed.`);
  }
  const thisWeek = payoutWeekOf(now);
  if (weekArg === undefined) return { week: thisWeek, retryOnly };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekArg)) {
    throw new Error(`Invalid week "${weekArg}" (expected YYYY-MM-DD, a Monday).`);
  }
  const week = new Date(`${weekArg}T00:00:00.000Z`);
  if (Number.isNaN(week.getTime()) || week.getUTCDay() !== 1) {
    throw new Error(`Week ${weekArg} is not a Monday.`);
  }
  if (week.getTime() > thisWeek.getTime()) {
    throw new Error(`Week ${weekArg} has not started yet.`);
  }
  return { week, retryOnly };
}

async function main(): Promise<void> {
  const args = parsePayoutCliArgs(process.argv.slice(2));
  const secretKey = process.env['STRIPE_SECRET_KEY'] ?? '';
  assertTestStripeKey(secretKey);

  const prisma = getPrismaClient();
  const redisUrl = process.env['REDIS_URL'];
  const pubRedis = redisUrl ? new Redis(redisUrl) : undefined;
  // Queue.close() leaves a connection it was given open; it is quit below so the CLI exits.
  const queueRedis = redisUrl ? new Redis(redisUrl, { maxRetriesPerRequest: null }) : undefined;
  const dispatchQueue = queueRedis
    ? new Queue<NotificationDispatchJob>(QueueName.NOTIFICATION_DISPATCH, {
        connection: queueRedis,
        defaultJobOptions: SEND_JOB_DEFAULTS,
      })
    : undefined;
  const gateway = new StripePaymentProvider(createStripeClient(secretKey));

  try {
    const res = await runWeeklyPayouts({
      prisma,
      gateway,
      logger: log,
      sellerWebUrl: process.env['SELLER_WEB_URL'] ?? 'http://localhost:3001',
      week: args.week,
      retryOnly: args.retryOnly,
      ...(pubRedis ? { pubRedis } : {}),
      ...(dispatchQueue
        ? {
            dispatch: (job: NotificationDispatchJob) =>
              dispatchQueue.add('dispatch', job, {
                jobId: job.eventId.replace(/:/g, '_'),
                removeOnComplete: 500,
              }),
          }
        : {}),
    });
    process.stdout.write(
      `${JSON.stringify({
        week: res.week,
        status: res.status,
        sent: res.sent.map((s) => ({
          sellerId: s.sellerId,
          amountMinor: Number(s.amountMinor),
          transferRef: s.transferRef,
        })),
        failed: res.failed.map((f) => ({
          sellerId: f.sellerId,
          amountMinor: Number(f.amountMinor),
          failureCode: f.failureCode,
        })),
        skipped: res.skipped.map((s) => ({
          sellerId: s.sellerId,
          payableMinor: Number(s.payableMinor),
          reasons: s.reasons,
        })),
      })}\n`,
    );
  } finally {
    await prisma.$disconnect();
    await dispatchQueue?.close().catch(() => {});
    await queueRedis?.quit().catch(() => {});
    await pubRedis?.quit().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${msg}\n`);
    log.error({ err: msg }, 'payout:run failed');
    process.exit(1);
  });
}

import { pathToFileURL } from 'node:url';
import { getPrismaClient } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import {
  assertTestStripeKey,
  createStripeClient,
  StripePaymentProvider,
} from '@shopnetic/payments';
import { Redis } from 'ioredis';
import { previousUtcDay, runStripeReconcile, todayUtcDay } from '../payments/stripe-reconcile.js';

const log = createLogger({ service: 'stripe-reconcile-cli' });

function parseDayArg(argv: string[]): string | undefined {
  for (const arg of argv) {
    if (arg.startsWith('--day=')) {
      return arg.slice('--day='.length);
    }
  }
  return undefined;
}

export function resolveCliReconcileDay(argv: string[], now: Date = new Date()): string {
  const day = parseDayArg(argv) ?? previousUtcDay(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new Error(`Invalid reconciliation day "${day}" (expected YYYY-MM-DD)`);
  }
  if (day >= todayUtcDay(now)) {
    throw new Error(`Day ${day} is not over yet (UTC); pick a past day.`);
  }
  return day;
}

async function main(): Promise<void> {
  const day = resolveCliReconcileDay(process.argv.slice(2));
  const secretKey = process.env['STRIPE_SECRET_KEY'] ?? '';
  assertTestStripeKey(secretKey);

  const prisma = getPrismaClient();
  const redisUrl = process.env['REDIS_URL'];
  const pubRedis = redisUrl ? new Redis(redisUrl) : undefined;

  const client = createStripeClient(secretKey);
  const stripeProvider = new StripePaymentProvider(client);

  try {
    const res = await runStripeReconcile({
      prisma,
      stripeProvider,
      day,
      ...(pubRedis ? { pubRedis } : {}),
      logger: log,
    });
    process.stdout.write(`${JSON.stringify(res)}\n`);
  } finally {
    await prisma.$disconnect();
    if (pubRedis) {
      await pubRedis.quit().catch(() => {});
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${msg}\n`);
    log.error({ err: msg }, 'stripe:reconcile failed');
    process.exit(1);
  });
}

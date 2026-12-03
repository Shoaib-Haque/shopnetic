import { getPrismaClient } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import {
  assertTestStripeKey,
  createStripeClient,
  StripePaymentProvider,
} from '@shopnetic/payments';
import { Redis } from 'ioredis';
import { previousUtcDay, runStripeReconcile } from '../payments/stripe-reconcile.js';

const log = createLogger({ service: 'stripe-reconcile-cli' });

function parseDayArg(argv: string[]): string | undefined {
  for (const arg of argv) {
    if (arg.startsWith('--day=')) {
      return arg.slice('--day='.length);
    }
  }
  return undefined;
}

async function main(): Promise<void> {
  const secretKey = process.env['STRIPE_SECRET_KEY'] ?? '';
  assertTestStripeKey(secretKey);

  const day = parseDayArg(process.argv.slice(2)) ?? previousUtcDay();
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

void main().catch((err: unknown) => {
  log.error({ err: err instanceof Error ? err.message : String(err) }, 'stripe:reconcile failed');
  process.exit(1);
});

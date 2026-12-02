import { createLogger } from '@shopnetic/observability';
import { createPaymentProvider } from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { loadApiEnv } from '../config/env.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { StockService } from '../inventory/stock.service.js';
import { cancelOldOrders } from '../orders/old-orders.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * One-time script, run by the owner (plan/42 OL-D22, owner decision 2026-11-26): cancels the open
 * parcels of orders placed before the order lifecycle. No emails. Delivered or cancelled parcels
 * stay as they are.
 *
 *   pnpm --filter @shopnetic/api old-orders           # lists them, changes nothing
 *   pnpm --filter @shopnetic/api old-orders --apply   # cancels them
 */
const log = createLogger({ service: 'old-orders' });

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const env = loadApiEnv();
  const prisma = new PrismaService();
  try {
    const registry = createPaymentProvider(env.PAYMENT_PROVIDER, {
      ...(env.STRIPE_SECRET_KEY ? { stripeSecretKey: env.STRIPE_SECRET_KEY } : {}),
      nodeEnv: env.NODE_ENV,
    });
    const payments = new PaymentOperationsService(prisma, registry.defaultProvider(), registry);
    const stock = new StockService(prisma, new AuditService(prisma), new BuyboxService(prisma));
    const result = await cancelOldOrders({ prisma, payments, stock }, { apply });
    for (const p of result.found)
      log.info({ order: p.orderNumber, status: p.status }, 'old parcel');
    for (const s of result.skipped) log.warn(s, 'not cancelled');
    log.info(
      {
        found: result.found.length,
        cancelled: result.cancelled.length,
        skipped: result.skipped.length,
      },
      apply ? 'old parcels cancelled' : 'dry run: nothing changed; run again with --apply',
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err: unknown) => {
  log.error({ err: err instanceof Error ? err.message : String(err) }, 'old-orders failed');
  process.exitCode = 1;
});

import type { Prisma } from '@shopnetic/db';
import { StripePaymentProvider, type PaymentProviderRegistry } from '@shopnetic/payments';

export const STRIPE_CUSTOMER_CLEANUP_QUEUE_NAME = 'stripe-customer-cleanup';
export const STRIPE_CUSTOMER_CLEANUP_SCHEDULER_ID = 'stripe-customer-cleanup-every-15m';

const CLEANUP_BATCH_SIZE = 50;
export const MAX_CLEANUP_ATTEMPTS = 10;

export interface StripeCustomerCleanupLogger {
  info(obj: Record<string, unknown> | string, msg?: string): void;
  warn(obj: Record<string, unknown> | string, msg?: string): void;
  error(obj: Record<string, unknown> | string, msg?: string): void;
}

export interface StripeCustomerCleanupPrisma {
  stripeCustomerCleanup: Pick<Prisma.StripeCustomerCleanupDelegate, 'findMany' | 'update'>;
}

export interface SweepStripeCustomerCleanupParams {
  prisma: StripeCustomerCleanupPrisma;
  paymentProviders?: PaymentProviderRegistry;
  logger?: StripeCustomerCleanupLogger;
  now?: Date;
}

export interface SweepStripeCustomerCleanupResult {
  processed: number;
  deleted: number;
  failed: number;
}

/**
 * plan/44 SP-T16 & S2-L2: deletes Stripe Customers queued by buyer anonymize (`clearBuyerData`),
 * batch 50 ordered by last_attempt_at ASC NULLS FIRST then created_at ASC, skipping rows past
 * MAX_CLEANUP_ATTEMPTS so stuck rows never starve newer ones. Treating 404 / resource_missing as done.
 * No-op when Stripe is not configured (fake provider).
 */
export async function sweepStripeCustomerCleanup(
  params: SweepStripeCustomerCleanupParams,
): Promise<SweepStripeCustomerCleanupResult> {
  const { prisma, paymentProviders, logger, now = new Date() } = params;
  const stripeProvider = paymentProviders?.stripe;
  if (!(stripeProvider instanceof StripePaymentProvider)) {
    return { processed: 0, deleted: 0, failed: 0 };
  }

  const rows = await prisma.stripeCustomerCleanup.findMany({
    where: { doneAt: null, attempts: { lt: MAX_CLEANUP_ATTEMPTS } },
    orderBy: [{ lastAttemptAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    take: CLEANUP_BATCH_SIZE,
  });

  let deleted = 0;
  let failed = 0;

  for (const row of rows) {
    try {
      await stripeProvider.deleteCustomer(row.customerRef);
      await prisma.stripeCustomerCleanup.update({
        where: { id: row.id },
        data: { doneAt: now },
      });
      deleted++;
    } catch (err: unknown) {
      failed++;
      const nextAttempts = (row.attempts ?? 0) + 1;
      await prisma.stripeCustomerCleanup
        .update({
          where: { id: row.id },
          data: { attempts: nextAttempts, lastAttemptAt: now },
        })
        .catch(() => {});
      if (nextAttempts >= MAX_CLEANUP_ATTEMPTS) {
        logger?.warn(
          { cleanupId: row.id, customerRef: row.customerRef, attempts: nextAttempts },
          'stripe customer cleanup max attempts reached; skipping future runs',
        );
      } else {
        logger?.warn(
          {
            cleanupId: row.id,
            customerRef: row.customerRef,
            attempts: nextAttempts,
            err: err instanceof Error ? err.message : String(err),
          },
          'stripe customer cleanup failed; will retry',
        );
      }
    }
  }

  if (rows.length > 0) {
    logger?.info(
      { processed: rows.length, deleted, failed },
      'stripe customer cleanup sweep completed',
    );
  }

  return { processed: rows.length, deleted, failed };
}

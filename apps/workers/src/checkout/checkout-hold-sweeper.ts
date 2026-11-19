import type { Prisma } from '@shopnetic/db';

export const CHECKOUT_HOLD_QUEUE_NAME = 'checkout-hold-sweep';
export const CHECKOUT_HOLD_SCHEDULER_ID = 'checkout-hold-every-minute';

export interface CheckoutHoldLogger {
  info(obj: Record<string, unknown> | string, msg?: string): void;
  warn(obj: Record<string, unknown> | string, msg?: string): void;
  error(obj: Record<string, unknown> | string, msg?: string): void;
}

export interface CheckoutHoldPrismaClient {
  stockReservation: Pick<Prisma.StockReservationDelegate, 'findMany' | 'update'>;
  checkoutSession: Pick<Prisma.CheckoutSessionDelegate, 'updateMany'>;
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): Promise<number>;
}

export interface SweepCheckoutHoldsParams {
  prisma: CheckoutHoldPrismaClient;
  logger?: CheckoutHoldLogger;
  now?: Date;
}

export interface SweepCheckoutHoldsResult {
  releasedReservations: number;
  expiredSessions: number;
}

/**
 * Sweeps and releases expired stock reservations and expires stale checkout sessions.
 * Runs every minute via BullMQ job scheduler.
 */
export async function sweepCheckoutHolds({
  prisma,
  logger,
  now = new Date(),
}: SweepCheckoutHoldsParams): Promise<SweepCheckoutHoldsResult> {
  // 1) Find expired held stock reservations
  const expiredReservations = await prisma.stockReservation.findMany({
    where: {
      status: 'held',
      expiresAt: { lt: now },
    },
  });

  let releasedCount = 0;
  for (const r of expiredReservations) {
    await prisma.$executeRaw`
      UPDATE "inventory"."stock"
      SET "reserved" = GREATEST(0, "reserved" - ${r.qty})
      WHERE "id" = ${r.stockId}::uuid
    `;

    await prisma.stockReservation.update({
      where: { id: r.id },
      data: { status: 'released' },
    });
    releasedCount++;
  }

  // 2) Find and expire open sessions past expiresAt
  const expiredSessionsResult = await prisma.checkoutSession.updateMany({
    where: {
      status: 'open',
      expiresAt: { lt: now },
    },
    data: {
      status: 'expired',
    },
  });

  if (releasedCount > 0 || expiredSessionsResult.count > 0) {
    logger?.info(
      {
        releasedReservations: releasedCount,
        expiredSessions: expiredSessionsResult.count,
      },
      'checkout hold sweeper released expired stock reservations and expired stale sessions',
    );
  }

  return {
    releasedReservations: releasedCount,
    expiredSessions: expiredSessionsResult.count,
  };
}

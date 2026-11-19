import type { Prisma } from '@shopnetic/db';

export const CHECKOUT_HOLD_QUEUE_NAME = 'checkout-hold-sweep';
export const CHECKOUT_HOLD_SCHEDULER_ID = 'checkout-hold-every-minute';

export interface CheckoutHoldLogger {
  info(obj: Record<string, unknown> | string, msg?: string): void;
  warn(obj: Record<string, unknown> | string, msg?: string): void;
  error(obj: Record<string, unknown> | string, msg?: string): void;
}

export interface CheckoutHoldPrismaClient {
  stockReservation: Pick<Prisma.StockReservationDelegate, 'findMany'>;
  checkoutSession: Pick<Prisma.CheckoutSessionDelegate, 'updateMany'>;
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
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
    // Atomically update only if status is still 'held', returning the affected row
    const flippedRows = await prisma.$queryRaw<{ id: string; stock_id: string; qty: number }[]>`
      UPDATE "inventory"."stock_reservation"
      SET "status" = 'released', "updated_at" = ${now}
      WHERE "id" = ${r.id}::uuid
        AND "status" = 'held'
      RETURNING "id", "stock_id", "qty";
    `;

    if (flippedRows.length > 0 && flippedRows[0]) {
      const row = flippedRows[0];
      await prisma.$executeRaw`
        UPDATE "inventory"."stock"
        SET "reserved" = GREATEST(0, "reserved" - ${row.qty}),
            "updated_at" = ${now}
        WHERE "id" = ${row.stock_id}::uuid;
      `;
      releasedCount++;
    }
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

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
  couponClaim?: Pick<Prisma.CouponClaimDelegate, 'deleteMany'>;
  inventoryOutbox?: Pick<Prisma.InventoryOutboxDelegate, 'create'>;
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
  $executeRaw?(query: TemplateStringsArray, ...values: unknown[]): Promise<number>;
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
    // Atomically release reservation and decrement stock reserved in a single CTE statement (D4)
    const flippedRows = await prisma.$queryRaw<{ id: string }[]>`
      WITH flipped AS (
        UPDATE "inventory"."stock_reservation"
        SET "status" = 'released', "updated_at" = ${now}
        WHERE "id" = ${r.id}::uuid
          AND "status" = 'held'
        RETURNING "stock_id", "qty"
      )
      UPDATE "inventory"."stock" s
      SET "reserved" = GREATEST(0, s."reserved" - f."qty"),
          "updated_at" = ${now}
      FROM flipped f
      WHERE s."id" = f."stock_id"
      RETURNING s."id";
    `;

    if (flippedRows.length > 0) {
      releasedCount++;
      await prisma.inventoryOutbox?.create({
        data: {
          aggregateType: 'stock',
          aggregateId: r.stockId,
          eventType: 'stock.updated',
          payload: {
            stockId: r.stockId,
            offerId: r.offerId,
            reason: 'checkout_hold_released',
          },
        },
      });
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

  // 3) Release expired coupon claims (T10)
  await prisma.couponClaim?.deleteMany({
    where: { expiresAt: { lt: now } },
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

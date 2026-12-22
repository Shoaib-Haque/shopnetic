import type { Prisma } from '@shopnetic/db';
import {
  releaseExpiredKeys,
  type PaymentProviderName,
  type PaymentProviderRegistry,
} from '@shopnetic/payments';

export const CHECKOUT_HOLD_QUEUE_NAME = 'checkout-hold-sweep';
export const CHECKOUT_HOLD_SCHEDULER_ID = 'checkout-hold-every-minute';

export interface CheckoutHoldLogger {
  info(obj: Record<string, unknown> | string, msg?: string): void;
  warn(obj: Record<string, unknown> | string, msg?: string): void;
  error(obj: Record<string, unknown> | string, msg?: string): void;
}

export interface CheckoutHoldPrismaClient {
  stockReservation: Pick<Prisma.StockReservationDelegate, 'findMany'>;
  checkoutSession: Pick<Prisma.CheckoutSessionDelegate, 'updateMany'> &
    Partial<Pick<Prisma.CheckoutSessionDelegate, 'findMany'>>;
  checkoutAuthorization?: Pick<Prisma.CheckoutAuthorizationDelegate, 'findMany' | 'updateMany'>;
  couponClaim?: Pick<Prisma.CouponClaimDelegate, 'deleteMany'>;
  campaignClaim?: Pick<Prisma.CampaignClaimDelegate, 'deleteMany'>;
  inventoryOutbox?: Pick<Prisma.InventoryOutboxDelegate, 'create'>;
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
  $executeRaw?(query: TemplateStringsArray, ...values: unknown[]): Promise<number>;
}

export interface SweepCheckoutHoldsParams {
  prisma: CheckoutHoldPrismaClient;
  paymentProviders?: PaymentProviderRegistry;
  logger?: CheckoutHoldLogger;
  now?: Date;
}

export interface SweepCheckoutHoldsResult {
  releasedReservations: number;
  expiredSessions: number;
  cancelledHolds: number;
}

/**
 * Sweeps and releases expired stock reservations and expires stale checkout sessions.
 * Runs every minute via BullMQ job scheduler.
 */
export async function sweepCheckoutHolds({
  prisma,
  paymentProviders,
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

  // 1b) plan/51 DG-T8: licence keys whose hold ran out go back to the free keys.
  if (prisma.$executeRaw) {
    const freedKeys = await releaseExpiredKeys(
      { $executeRaw: prisma.$executeRaw.bind(prisma) },
      now,
    );
    if (freedKeys > 0) logger?.info({ freedKeys }, 'Released expired licence key holds');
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

  // 3) Release expired coupon & campaign claims (T10, CM-T22)
  await prisma.couponClaim?.deleteMany({
    where: { expiresAt: { lt: now } },
  });
  await prisma.campaignClaim?.deleteMany({
    where: { expiresAt: { lt: now } },
  });

  // 4) Cancel abandoned/expired checkout payment holds and orphan holds on placed sessions (SP-T11, M3)
  let cancelledHolds = 0;
  if (prisma.checkoutAuthorization && paymentProviders) {
    const staleAuths = await prisma.$queryRaw<
      {
        id: string;
        session_id: string;
        provider: PaymentProviderName;
        provider_ref: string;
        status: 'pending' | 'requires_action' | 'authorized';
        session_status: 'expired' | 'abandoned' | 'placed';
        is_order_auth: boolean;
      }[]
    >`
      SELECT
        ca."id",
        ca."session_id",
        ca."provider",
        ca."provider_ref",
        ca."status",
        cs."status" AS "session_status",
        (
          cs."order_id" IS NOT NULL AND EXISTS (
            SELECT 1
            FROM "orders"."sub_order" so
            JOIN "payment"."authorization" pa ON pa."sub_order_id" = so."id"
            WHERE so."order_id" = cs."order_id"
              AND pa."provider_ref" = ca."provider_ref"
          )
        ) AS "is_order_auth"
      FROM "payment"."checkout_authorization" ca
      JOIN "orders"."checkout_session" cs ON cs."id" = ca."session_id"
      WHERE ca."status" IN ('pending', 'requires_action', 'authorized')
        AND cs."status" IN ('expired', 'abandoned', 'placed')
      ORDER BY ca."updated_at" ASC
      LIMIT 50;
    `;
    for (const auth of staleAuths) {
      if (auth.session_status === 'placed' && auth.is_order_auth) {
        await prisma.checkoutAuthorization.updateMany({
          where: { id: auth.id, status: auth.status },
          data: { status: 'used' },
        });
        continue;
      }
      try {
        await paymentProviders.for(auth.provider).void({
          providerRef: auth.provider_ref,
          idempotencyKey: `checkout_void:${auth.id}`,
        });
        await prisma.checkoutAuthorization.updateMany({
          where: { id: auth.id, status: auth.status },
          data: { status: 'cancelled' },
        });
        cancelledHolds++;
      } catch (err: unknown) {
        logger?.warn(
          {
            checkoutAuthId: auth.id,
            sessionId: auth.session_id,
            err: err instanceof Error ? err.message : String(err),
          },
          'abandoned checkout hold void failed, will retry next sweep',
        );
      }
    }
  }

  if (releasedCount > 0 || expiredSessionsResult.count > 0 || cancelledHolds > 0) {
    logger?.info(
      {
        releasedReservations: releasedCount,
        expiredSessions: expiredSessionsResult.count,
        cancelledHolds,
      },
      'checkout hold sweeper released expired stock reservations and expired stale sessions',
    );
  }

  return {
    releasedReservations: releasedCount,
    expiredSessions: expiredSessionsResult.count,
    cancelledHolds,
  };
}

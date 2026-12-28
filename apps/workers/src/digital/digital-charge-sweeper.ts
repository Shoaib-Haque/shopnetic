import type { PrismaClient } from '@shopnetic/db';
import {
  chargeDigitalPart,
  SYSTEM_ACTOR,
  type PaymentLogger,
  type PaymentProvider,
  type PaymentProviderRegistry,
} from '@shopnetic/payments';
import { autoCancelSubOrder } from '../orders/order-deadline-sweeper.js';

export const DIGITAL_CHARGE_QUEUE_NAME = 'digital-charge';
export const DIGITAL_CHARGE_SCHEDULER_ID = 'digital-charge-every-minute';
/** The API charges a digital part right after placement; the job only takes what it left over. */
export const DIGITAL_CHARGE_GRACE_MS = 2 * 60_000;
/** Parts per run and step, oldest placement first. */
const BATCH = 100;

export interface DigitalChargeResult {
  charged: number;
  cancelled: number;
}

/**
 * plan/51 DG-T10, DG-T12, every minute:
 * - a digital part whose charge was declined is cancelled (`capture_failed`): the hold goes back,
 *   its keys are free again, codes, points and wallet are returned, and the buyer is told;
 * - a digital part that was never charged (the API stopped after placement) is charged now, and
 *   cancelled the same way when the bank declines.
 * A charge that got no answer is left to the settle job, which releases the part when it succeeds.
 */
export async function sweepDigitalCharges(deps: {
  prisma: PrismaClient;
  provider: PaymentProvider;
  providers?: PaymentProviderRegistry;
  logger: PaymentLogger;
  now?: Date;
}): Promise<DigitalChargeResult> {
  const now = deps.now ?? new Date();
  const { prisma, logger } = deps;
  const ctx = {
    prisma,
    provider: deps.provider,
    ...(deps.providers ? { providers: deps.providers } : {}),
    logger,
  };
  const cancelDeps = { ...ctx, now };
  const result: DigitalChargeResult = { charged: 0, cancelled: 0 };

  const declined = await prisma.$queryRaw<{ id: string }[]>`
    SELECT s.id FROM orders.sub_order s
    JOIN orders."order" o ON o.id = s.order_id
    JOIN payment.capture c ON c.sub_order_id = s.id
    WHERE s.kind = 'digital' AND s.status IN ('pending', 'confirmed') AND c.status = 'failed'
    ORDER BY o.placed_at, s.id LIMIT ${BATCH}`;
  for (const { id } of declined) {
    if (await autoCancelSubOrder(cancelDeps, id, 'capture_failed')) result.cancelled++;
  }

  const cutoff = new Date(now.getTime() - DIGITAL_CHARGE_GRACE_MS);
  const open = await prisma.$queryRaw<{ id: string }[]>`
    SELECT s.id FROM orders.sub_order s
    JOIN orders."order" o ON o.id = s.order_id
    WHERE s.kind = 'digital' AND s.status IN ('pending', 'confirmed')
      -- plan/55: not while the payment check runs; the grace counts from its end.
      AND (o.held_at IS NULL OR o.hold_released_at IS NOT NULL)
      AND COALESCE(o.hold_released_at, o.placed_at) <= ${cutoff}
      AND NOT EXISTS (SELECT 1 FROM payment.capture c WHERE c.sub_order_id = s.id)
    ORDER BY o.placed_at, s.id LIMIT ${BATCH}`;
  for (const { id } of open) {
    try {
      const outcome = await chargeDigitalPart(ctx, id, SYSTEM_ACTOR);
      if (outcome.status === 'succeeded') result.charged++;
      if (
        outcome.status === 'failed' &&
        (await autoCancelSubOrder(cancelDeps, id, 'capture_failed'))
      ) {
        result.cancelled++;
      }
    } catch (err: unknown) {
      logger.warn(
        { subOrderId: id, err: err instanceof Error ? err.message : String(err) },
        'digital charge left for the next run',
      );
    }
  }
  if (result.charged + result.cancelled > 0) logger.info({ ...result }, 'digital charges swept');
  return result;
}

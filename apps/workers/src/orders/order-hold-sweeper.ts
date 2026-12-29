import type { Prisma } from '@shopnetic/db';
import { FRAUD_HOLD_REMIND_HOURS } from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import { autoCancelSubOrder, type AutoCancelDeps } from './order-deadline-sweeper.js';

export interface HoldSweepResult {
  reminded: number;
  expired: number;
  cancelledParts: number;
}

/**
 * plan/55 FR-D2, hourly and before the card hold rule of the deadline sweeper, so the reason stays
 * right: staff are reminded once of an order that waits for a day; after its deadline it is cancelled
 * and everything goes back. The check is closed first: from then on staff cannot approve it. A part
 * that could not be cancelled (a payment was running) is tried again on the next run.
 */
export async function sweepOrderHolds(deps: AutoCancelDeps): Promise<HoldSweepResult> {
  const { prisma, logger, now } = deps;
  const result: HoldSweepResult = { reminded: 0, expired: 0, cancelledParts: 0 };
  /** One order that fails is logged and tried again next run; the others go on. */
  const alone = async (orderId: string, step: string, run: () => Promise<boolean>) => {
    try {
      return await run();
    } catch (err) {
      logger.error({ err, orderId, step }, 'order hold sweep failed for one order');
      return false;
    }
  };

  // A day from the hold, not from the order: a bank warning can start it later (FR-T30).
  const waiting = await prisma.$queryRaw<{ orderId: string }[]>`
    SELECT c.order_id AS "orderId" FROM fraud.order_check c
    JOIN orders."order" o ON o.id = c.order_id
    WHERE c.state = 'held' AND c.reminded_at IS NULL AND c.deadline_at > ${now}
      AND o.held_at <= ${new Date(now.getTime() - FRAUD_HOLD_REMIND_HOURS * 3_600_000)}`;
  for (const { orderId } of waiting) {
    const sent = await alone(orderId, 'remind', () =>
      prisma.$transaction(async (tx) => {
        const { count } = await tx.fraudOrderCheck.updateMany({
          where: { orderId, state: 'held', remindedAt: null },
          data: { remindedAt: now },
        });
        if (count === 0) return false;
        await writeOrderEvent(tx, orderId, DomainEvent.ORDER_HOLD_REMINDER);
        return true;
      }),
    );
    if (sent) result.reminded++;
  }

  const due = await prisma.fraudOrderCheck.findMany({
    where: { state: 'held', deadlineAt: { lte: now } },
    select: { orderId: true },
  });
  for (const { orderId } of due) {
    const closed = await alone(orderId, 'expire', () =>
      prisma.$transaction(async (tx) => {
        const { count } = await tx.fraudOrderCheck.updateMany({
          where: { orderId, state: 'held' },
          data: { state: 'expired', decidedAt: now },
        });
        if (count === 0) return false;
        await tx.orderEvent.create({
          data: { orderId, type: 'payment_check_expired', payload: {}, actorType: 'system' },
        });
        await tx.auditEvent.create({
          data: {
            actorAccountId: null,
            action: 'fraud.order_expired',
            targetType: 'order',
            targetId: orderId,
            before: { state: 'held' },
            after: { state: 'expired' },
          },
        });
        return true;
      }),
    );
    if (closed) result.expired++;
  }

  const open = await prisma.$queryRaw<{ id: string }[]>`
    SELECT s.id FROM fraud.order_check c
    JOIN orders."order" o ON o.id = c.order_id
    JOIN orders.sub_order s ON s.order_id = o.id
    WHERE c.state = 'expired' AND o.hold_released_at IS NULL
      AND s.status::text IN ('pending', 'confirmed', 'packed')
    ORDER BY s.id`;
  for (const { id } of open) {
    if (await autoCancelSubOrder(deps, id, 'fraud_check')) result.cancelledParts++;
  }

  if (result.reminded + result.expired + result.cancelledParts > 0) {
    logger.info({ ...result }, 'order holds swept');
  }
  return result;
}

async function writeOrderEvent(
  tx: Prisma.TransactionClient,
  orderId: string,
  eventType: DomainEvent,
): Promise<void> {
  const { orderNumber } = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { orderNumber: true },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'order',
      aggregateId: orderId,
      eventType,
      payload: { orderId, orderNumber },
    },
  });
}

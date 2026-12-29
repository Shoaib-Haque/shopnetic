import type { Prisma, PrismaClient } from '@shopnetic/db';
import { fraudSignSchema, type FraudSign } from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import { holdDeadline } from '@shopnetic/payments';

export interface EarlyWarning {
  ref: string;
  chargeRef: string | null;
  paymentRef: string | null;
  fraudType: string;
}

/** `noted`: too late to stop, or holds are off; staff only get the bell. */
export type EarlyWarningResult = 'unmatched' | 'repeated' | 'closed' | 'held' | 'noted';

/**
 * plan/55 FR-T17, FR-T30: the bank reported a payment as fraud. Recorded once per warning. The whole
 * order waits for staff when holds are on and nothing of it was charged or left the shop; else
 * staff get a bell only and decide about a refund themselves.
 */
export async function applyEarlyWarning(
  prisma: PrismaClient,
  warning: EarlyWarning,
  now: Date,
): Promise<EarlyWarningResult> {
  const subOrderId = await findPart(prisma, warning);
  if (subOrderId === null) return 'unmatched';
  return prisma.$transaction(async (tx) => {
    const { orderId } = await tx.subOrder.findUniqueOrThrow({
      where: { id: subOrderId },
      select: { orderId: true },
    });
    // Same order as every charge and cancel: the parts first, the order, the check last.
    await tx.$queryRaw`
      SELECT id FROM orders.sub_order WHERE order_id = ${orderId}::uuid ORDER BY id FOR UPDATE`;
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        accountId: true,
        orderNumber: true,
        subOrders: { select: { id: true, status: true } },
      },
    });
    const { count } = await tx.fraudEarlyWarning.createMany({
      data: {
        warningRef: warning.ref,
        orderId,
        subOrderId,
        accountId: order.accountId,
        fraudType: warning.fraudType.slice(0, 64),
        createdAt: now,
      },
      skipDuplicates: true,
    });
    if (count === 0) return 'repeated';
    // Nothing left to stop or to refund; the row still counts as `past_fraud`.
    if (order.subOrders.every((p) => p.status === 'cancelled')) return 'closed';

    const check = await tx.fraudOrderCheck.findUnique({ where: { orderId } });
    const partIds = order.subOrders.map((p) => p.id);
    const charges = await tx.paymentCapture.count({ where: { subOrderId: { in: partIds } } });
    const isOpen = order.subOrders.every((p) =>
      ['pending', 'confirmed', 'packed', 'cancelled'].includes(p.status),
    );
    const holds = await tx.fraudSetting.findUnique({ where: { key: 'holds' } });
    const isHeld =
      check !== null &&
      (check.state === 'held' || ((holds?.enabled ?? false) && charges === 0 && isOpen));

    if (check) {
      await tx.fraudOrderCheck.update({
        where: { orderId },
        data: {
          signs: withWarning(check.signs).map((s) => ({ ...s })),
          wouldHold: true,
          ...(check.state === 'clear' ? { state: 'noted' as const } : {}),
        },
      });
      if (isHeld && check.state !== 'held') {
        await startHold(tx, { orderId, partIds, warningRef: warning.ref }, now);
      }
    }
    await tx.orderOutbox.create({
      data: {
        aggregateType: 'order',
        aggregateId: orderId,
        eventType: DomainEvent.ORDER_FRAUD_WARNING,
        payload: { orderId, orderNumber: order.orderNumber },
      },
    });
    return isHeld ? 'held' : 'noted';
  });
}

/** Before the charge only the payment is known here, after it the charge as well. */
async function findPart(
  prisma: PrismaClient,
  { paymentRef, chargeRef }: EarlyWarning,
): Promise<string | null> {
  if (paymentRef !== null) {
    const hold = await prisma.paymentAuthorization.findFirst({
      where: { providerRef: paymentRef },
      select: { subOrderId: true },
    });
    if (hold) return hold.subOrderId;
  }
  if (chargeRef === null) return null;
  const charge = await prisma.paymentCapture.findFirst({
    where: { chargeRef },
    select: { subOrderId: true },
  });
  return charge?.subOrderId ?? null;
}

function withWarning(raw: Prisma.JsonValue): FraudSign[] {
  const parsed = fraudSignSchema.array().safeParse(raw);
  const signs = parsed.success ? parsed.data : [];
  return signs.some((s) => s.code === 'bank_warning')
    ? signs
    : [{ code: 'bank_warning', value: null, limit: null }, ...signs];
}

/** Also for an order staff approved before: this is news they did not have. */
async function startHold(
  tx: Prisma.TransactionClient,
  { orderId, partIds, warningRef }: { orderId: string; partIds: string[]; warningRef: string },
  now: Date,
): Promise<void> {
  const firstEnd = await tx.paymentAuthorization.aggregate({
    where: { subOrderId: { in: partIds }, status: 'authorized' },
    _min: { authExpiresAt: true },
  });
  await tx.order.update({
    where: { id: orderId },
    data: { heldAt: now, holdReleasedAt: null },
  });
  await tx.fraudOrderCheck.update({
    where: { orderId },
    data: {
      state: 'held',
      deadlineAt: holdDeadline(now, firstEnd._min.authExpiresAt),
      remindedAt: null,
      decidedAt: null,
      decidedBy: null,
      note: null,
    },
  });
  await tx.orderEvent.create({
    data: {
      orderId,
      type: 'payment_check_started',
      // The sellers already know this order (`isLateHold`).
      payload: { late: true },
      actorType: 'system',
    },
  });
  await tx.auditEvent.create({
    data: {
      actorAccountId: null,
      action: 'fraud.order_held',
      targetType: 'order',
      targetId: orderId,
      after: { state: 'held', warningRef },
    },
  });
}

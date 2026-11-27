import { Prisma } from '@shopnetic/db';
import type { LedgerTx } from '../ledger/ledger.js';

/**
 * T14 (plan/34 CP-D8): When every sub-order of the order is cancelled before pickup,
 * mark each active coupon redemption reversed_at and decrement redemption_count / spent_minor
 * in the same transaction as the last cancel. Otherwise the use stays.
 * Locks the parent order row so concurrent cancels of the last two parcels serialize (M5).
 */
export async function reverseCouponRedemptionsIfFullCancel(
  tx: LedgerTx,
  orderId: string,
  now: Date = new Date(),
): Promise<number> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "orders"."order" WHERE "id" = ${orderId}::uuid FOR UPDATE`,
  );

  const subOrders = await tx.subOrder.findMany({
    where: { orderId },
    select: { status: true, pickedUpAt: true },
  });

  const allCancelledBeforePickup =
    subOrders.length > 0 &&
    subOrders.every((s) => s.status === 'cancelled' && s.pickedUpAt === null);

  if (!allCancelledBeforePickup) return 0;

  const redemptions = await tx.couponRedemption.findMany({
    where: { orderId, reversedAt: null },
  });

  for (const redemption of redemptions) {
    await tx.couponRedemption.update({
      where: { id: redemption.id },
      data: { reversedAt: now },
    });
    await tx.$executeRaw`
      UPDATE "promotion"."coupon"
      SET "redemption_count" = GREATEST(0, "redemption_count" - 1),
          "spent_minor"      = GREATEST(0, "spent_minor" - ${redemption.discountMinor}),
          "updated_at"       = ${now}
      WHERE "id" = ${redemption.couponId}::uuid
    `;
  }

  return redemptions.length;
}

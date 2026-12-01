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

  // ST9 (plan/34 C3): Reverse active spend_tier_use rows, restore spent_minor, and reopen
  // an ended-by-budget tier if a step fits again and it is still inside its dates.
  const tierUses = await tx.spendTierUse.findMany({
    where: { orderId, reversedAt: null },
  });
  const tierTotals = new Map<string, bigint>();
  for (const use of tierUses) {
    await tx.spendTierUse.update({
      where: { id: use.id },
      data: { reversedAt: now },
    });
    tierTotals.set(use.tierId, (tierTotals.get(use.tierId) ?? 0n) + use.discountMinor);
  }
  const sortedTierTotals = [...tierTotals.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const [tierId, totalDiscount] of sortedTierTotals) {
    await tx.$executeRaw`
      UPDATE "promotion"."spend_tier"
      SET "spent_minor" = GREATEST(0, "spent_minor" - ${totalDiscount}),
          "status" = CASE
            WHEN "status" = 'ended'
              AND "ends_at" > ${now}
              AND "budget_minor" IS NOT NULL
              AND EXISTS (
                SELECT 1 FROM "promotion"."spend_tier_step" s
                WHERE s."tier_id" = "promotion"."spend_tier"."id"
                  AND s."save_minor" <= ("budget_minor" - GREATEST(0, "spent_minor" - ${totalDiscount}))
              )
            THEN 'active'::"promotion"."CouponStatus"
            ELSE "status"
          END,
          "updated_at" = ${now}
      WHERE "id" = ${tierId}::uuid
    `;
  }

  // BG9 (plan/34 C4): Reverse active bogo_deal_use rows, restore spent_minor, and reopen an
  // ended-by-budget deal when one set fits again (budget left >= the reversed use's saving per
  // set, the same measure placement uses to end it) and it is still inside its dates.
  const dealUses = await tx.bogoDealUse.findMany({
    where: { orderId, reversedAt: null },
  });
  const dealTotals = new Map<string, { discount: bigint; perSet: bigint }>();
  for (const use of dealUses) {
    await tx.bogoDealUse.update({
      where: { id: use.id },
      data: { reversedAt: now },
    });
    const perSet = use.discountMinor / BigInt(Math.max(1, use.sets));
    const cur = dealTotals.get(use.dealId);
    dealTotals.set(use.dealId, {
      discount: (cur?.discount ?? 0n) + use.discountMinor,
      perSet: cur && cur.perSet < perSet ? cur.perSet : perSet,
    });
  }
  const sortedDealTotals = [...dealTotals.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const [dealId, { discount, perSet }] of sortedDealTotals) {
    await tx.$executeRaw`
      UPDATE "promotion"."bogo_deal"
      SET "spent_minor" = GREATEST(0, "spent_minor" - ${discount}),
          "status" = CASE
            WHEN "status" = 'ended'
              AND "ends_at" > ${now}
              AND "budget_minor" IS NOT NULL
              AND ("budget_minor" - GREATEST(0, "spent_minor" - ${discount})) >= ${perSet}
            THEN 'active'::"promotion"."CouponStatus"
            ELSE "status"
          END,
          "updated_at" = ${now}
      WHERE "id" = ${dealId}::uuid
    `;
  }

  return redemptions.length + tierUses.length + dealUses.length;
}

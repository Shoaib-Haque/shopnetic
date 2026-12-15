import { Prisma } from '@shopnetic/db';
import type { LedgerTx } from '../ledger/ledger.js';
import { recomputeCampaignBudgetState } from './campaign-budget.js';
import { emitCampaignPriceChanged } from './campaign-price-changed.js';

/**
 * CM-T26 (plan/49): Per-parcel campaign reversal when a parcel is cancelled before pickup.
 * - Marks active `campaign_use` rows `reversed_at = now` once.
 * - Returns platform part `P` to `platform_campaign.spent_minor` (even after campaign ended).
 * - Returns `qty` to `campaign_entry.sold_qty` ONLY while the campaign is still live; a
 *   `sold_out` entry then goes back to `approved` (`live_to = null`).
 * - Recomputes budget state so stopped entries can go on again if a unit fits.
 */
export async function reverseCampaignUsesForSubOrder(
  tx: LedgerTx,
  subOrderId: string,
  now: Date = new Date(),
): Promise<number> {
  // Most parcels have no campaign line; they take no locks here.
  if (!(await tx.campaignUse.findFirst({ where: { subOrderId }, select: { id: true } }))) return 0;

  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${subOrderId}::uuid FOR UPDATE`,
  );
  const subOrder = await tx.subOrder.findUnique({
    where: { id: subOrderId },
    select: { status: true, pickedUpAt: true },
  });
  if (!subOrder || subOrder.status !== 'cancelled' || subOrder.pickedUpAt !== null) {
    return 0;
  }

  const uses = await tx.campaignUse.findMany({
    where: { subOrderId, reversedAt: null },
    orderBy: [{ campaignId: 'asc' }, { entryId: 'asc' }],
  });
  if (uses.length === 0) return 0;

  const campaignIds = [...new Set(uses.map((u) => u.campaignId))].sort();
  const entryIds = [...new Set(uses.map((u) => u.entryId))].sort();

  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "promotion"."platform_campaign" WHERE "id" = ANY(${campaignIds}::uuid[]) ORDER BY "id" FOR UPDATE`,
  );
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "promotion"."campaign_entry" WHERE "id" = ANY(${entryIds}::uuid[]) ORDER BY "id" FOR UPDATE`,
  );

  const campaigns = new Map(
    (
      await tx.platformCampaign.findMany({
        where: { id: { in: campaignIds } },
        select: { id: true, status: true, endsAt: true },
      })
    ).map((c) => [c.id, c]),
  );

  const entries = new Map(
    (
      await tx.campaignEntry.findMany({
        where: { id: { in: entryIds } },
        select: { id: true, status: true, dealQty: true, soldQty: true },
      })
    ).map((e) => [e.id, e]),
  );

  const campaignPlatformReturn = new Map<string, bigint>();
  const entryQtyReturn = new Map<string, number>();

  for (const u of uses) {
    await tx.campaignUse.update({
      where: { id: u.id },
      data: { reversedAt: now },
    });
    if (u.platformPartMinor > 0n) {
      campaignPlatformReturn.set(
        u.campaignId,
        (campaignPlatformReturn.get(u.campaignId) ?? 0n) + u.platformPartMinor,
      );
    }
    const c = campaigns.get(u.campaignId);
    if (c && c.status === 'live' && c.endsAt > now) {
      entryQtyReturn.set(u.entryId, (entryQtyReturn.get(u.entryId) ?? 0) + u.qty);
    }
  }

  for (const [campaignId, amount] of campaignPlatformReturn.entries()) {
    await tx.$executeRaw`
      UPDATE "promotion"."platform_campaign"
      SET "spent_minor" = GREATEST(0, "spent_minor" - ${amount})
      WHERE "id" = ${campaignId}::uuid
    `;
  }

  for (const [entryId, qty] of entryQtyReturn.entries()) {
    const entry = entries.get(entryId);
    if (!entry) continue;
    const nextSold = Math.max(0, entry.soldQty - qty);
    const reopenSoldOut =
      entry.status === 'sold_out' && entry.dealQty !== null && nextSold < entry.dealQty;
    await tx.campaignEntry.update({
      where: { id: entryId },
      data: {
        soldQty: nextSold,
        ...(reopenSoldOut ? { status: 'approved', liveTo: null } : {}),
      },
    });
    if (reopenSoldOut) await emitCampaignPriceChanged(tx, [entryId]);
  }

  for (const campaignId of campaignIds) {
    await recomputeCampaignBudgetState(tx, campaignId, now);
  }

  return uses.length;
}

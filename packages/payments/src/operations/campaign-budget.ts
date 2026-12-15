import { Prisma } from '@shopnetic/db';
import { effectivePriceMinor } from '@shopnetic/contracts';
import type { LedgerTx } from '../ledger/ledger.js';
import { emitCampaignPriceChanged } from './campaign-price-changed.js';

/**
 * Recomputes `budget_used_up_at` and stops/reopens live entries without "continue on my own"
 * (plan/49 CM-T25). Called after placement, cancellation, and admin budget updates.
 */
export async function recomputeCampaignBudgetState(
  tx: LedgerTx,
  campaignId: string,
  now: Date = new Date(),
): Promise<{ usedUp: boolean }> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "promotion"."platform_campaign" WHERE "id" = ${campaignId}::uuid FOR UPDATE`,
  );
  const campaign = await tx.platformCampaign.findUnique({
    where: { id: campaignId },
    select: {
      id: true,
      status: true,
      endsAt: true,
      platformShareBps: true,
      budgetMinor: true,
      spentMinor: true,
      budgetUsedUpAt: true,
      allowSellerContinue: true,
    },
  });
  if (!campaign) return { usedUp: false };

  if (campaign.platformShareBps === 0 || campaign.budgetMinor === null) {
    if (campaign.budgetUsedUpAt !== null) {
      await setUsedUpAt(tx, campaign.id, null);
    }
    return { usedUp: false };
  }

  const budgetLeft =
    campaign.budgetMinor > campaign.spentMinor ? campaign.budgetMinor - campaign.spentMinor : 0n;

  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "promotion"."campaign_entry" WHERE "campaign_id" = ${campaignId}::uuid ORDER BY "id" FOR UPDATE`,
  );

  const entries = await tx.campaignEntry.findMany({
    where: { campaignId, status: 'approved' },
    select: {
      id: true,
      campaignPriceMinor: true,
      fundingBaseMinor: true,
      dealQty: true,
      soldQty: true,
      sellerContinue: true,
      liveFrom: true,
      liveTo: true,
      offer: {
        select: {
          priceMinor: true,
          salePriceMinor: true,
          saleStartsAt: true,
          saleEndsAt: true,
        },
      },
    },
  });

  let smallestOneUnitP: bigint | null = null;
  for (const e of entries) {
    if (e.dealQty !== null && e.soldQty >= e.dealQty) continue;
    const own = effectivePriceMinor(e.offer, now);
    const base = e.fundingBaseMinor !== null && e.fundingBaseMinor < own ? e.fundingBaseMinor : own;
    const oneUnitP =
      base > e.campaignPriceMinor
        ? ((base - e.campaignPriceMinor) * BigInt(campaign.platformShareBps)) / 10000n
        : 0n;
    if (oneUnitP > 0n && (smallestOneUnitP === null || oneUnitP < smallestOneUnitP)) {
      smallestOneUnitP = oneUnitP;
    }
  }

  const usedUp = smallestOneUnitP !== null ? budgetLeft < smallestOneUnitP : budgetLeft <= 0n;

  if (usedUp) {
    if (campaign.budgetUsedUpAt === null) {
      await setUsedUpAt(tx, campaign.id, now);
    }
    if (campaign.status === 'live') {
      const stopIds = entries
        .filter(
          (e) =>
            !(campaign.allowSellerContinue && e.sellerContinue) &&
            e.liveFrom !== null &&
            e.liveTo === null,
        )
        .map((e) => e.id);
      if (stopIds.length > 0) {
        await tx.campaignEntry.updateMany({
          where: { id: { in: stopIds } },
          data: { liveTo: now },
        });
        await emitCampaignPriceChanged(tx, stopIds);
      }
    }
    return { usedUp: true };
  }

  if (campaign.budgetUsedUpAt !== null) {
    await setUsedUpAt(tx, campaign.id, null);
  }
  if (campaign.status === 'live' && campaign.endsAt > now) {
    const reopenIds = entries
      .filter(
        (e) =>
          e.liveFrom !== null && e.liveTo !== null && (e.dealQty === null || e.soldQty < e.dealQty),
      )
      .map((e) => e.id);
    if (reopenIds.length > 0) {
      await tx.campaignEntry.updateMany({
        where: { id: { in: reopenIds } },
        data: { liveTo: null },
      });
      await emitCampaignPriceChanged(tx, reopenIds);
    }
  }
  return { usedUp: false };
}

/** Raw on purpose: an order must not move `updated_at`, or every admin edit during a sale is stale. */
async function setUsedUpAt(tx: LedgerTx, campaignId: string, at: Date | null): Promise<void> {
  await tx.$executeRaw`
    UPDATE "promotion"."platform_campaign" SET "budget_used_up_at" = ${at}
    WHERE "id" = ${campaignId}::uuid
  `;
}

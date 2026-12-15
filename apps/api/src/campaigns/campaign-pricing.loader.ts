import type { Prisma, PrismaClient } from '@shopnetic/db';
import {
  localizedTextSchema,
  resolveCampaignPricing,
  type CampaignPricingEntryInput,
  type ResolvedCampaignPricing,
} from '@shopnetic/contracts';

export interface LoadedCampaignOfferFacts {
  entry: CampaignPricingEntryInput;
  soldQty: number;
  heldOtherQty: number;
  unitsLeft: number | null;
  budgetMinor: bigint | null;
  spentMinor: bigint;
  heldOtherBudgetMinor: bigint;
  budgetLeftMinor: bigint | null;
  buyerBoughtAndHeldCount: number;
}

type LoaderDb = Pick<
  PrismaClient | Prisma.TransactionClient,
  'campaignEntry' | 'campaignClaim' | 'campaignUse'
>;

/**
 * Loads live campaign entry facts, unexpired other-session holds, and buyer use counts
 * for a batch of offer IDs in one pass (plan/49 CM-T18, T22, T23, T24, T25).
 */
export async function loadCampaignPricingFacts(
  db: LoaderDb,
  offerIds: readonly string[],
  options: {
    buyerAccountId?: string | null;
    excludeSessionId?: string | null;
    now?: Date;
  } = {},
): Promise<Map<string, LoadedCampaignOfferFacts>> {
  const result = new Map<string, LoadedCampaignOfferFacts>();
  if (offerIds.length === 0) return result;

  const now = options.now ?? new Date();
  const uniqueOfferIds = [...new Set(offerIds)];

  const entries = await db.campaignEntry.findMany({
    where: {
      offerId: { in: uniqueOfferIds },
      status: 'approved',
      liveFrom: { not: null },
      liveTo: null,
      endsAt: { gt: now },
      campaign: { status: 'live' },
    },
    select: {
      id: true,
      campaignId: true,
      offerId: true,
      campaignPriceMinor: true,
      fundingBaseMinor: true,
      dealQty: true,
      soldQty: true,
      perBuyerLimit: true,
      sellerContinue: true,
      liveFrom: true,
      liveTo: true,
      endsAt: true,
      campaign: {
        select: {
          slug: true,
          name: true,
          platformShareBps: true,
          budgetMinor: true,
          spentMinor: true,
          allowSellerContinue: true,
        },
      },
      offer: {
        select: {
          priceMinor: true,
        },
      },
    },
  });

  if (entries.length === 0) return result;

  const entryIds = entries.map((e) => e.id);
  const campaignIds = [...new Set(entries.map((e) => e.campaignId))];

  const [entryClaims, campaignClaims, buyerUses] = await Promise.all([
    db.campaignClaim.groupBy({
      by: ['entryId'],
      where: {
        entryId: { in: entryIds },
        expiresAt: { gt: now },
        ...(options.excludeSessionId ? { sessionId: { not: options.excludeSessionId } } : {}),
      },
      _sum: { qty: true },
    }),
    db.campaignClaim.groupBy({
      by: ['campaignId'],
      where: {
        campaignId: { in: campaignIds },
        expiresAt: { gt: now },
        ...(options.excludeSessionId ? { sessionId: { not: options.excludeSessionId } } : {}),
      },
      _sum: { platformPartMinor: true },
    }),
    options.buyerAccountId
      ? db.campaignUse.groupBy({
          by: ['entryId'],
          where: {
            entryId: { in: entryIds },
            accountId: options.buyerAccountId,
            reversedAt: null,
          },
          _sum: { qty: true },
        })
      : Promise.resolve([]),
  ]);

  const buyerClaims = options.buyerAccountId
    ? await db.campaignClaim.groupBy({
        by: ['entryId'],
        where: {
          entryId: { in: entryIds },
          accountId: options.buyerAccountId,
          expiresAt: { gt: now },
          ...(options.excludeSessionId ? { sessionId: { not: options.excludeSessionId } } : {}),
        },
        _sum: { qty: true },
      })
    : [];

  const heldQtyByEntry = new Map(entryClaims.map((c) => [c.entryId, c._sum.qty ?? 0]));
  const heldBudgetByCampaign = new Map(
    campaignClaims.map((c) => [c.campaignId, c._sum.platformPartMinor ?? 0n]),
  );
  const boughtByEntry = new Map(buyerUses.map((u) => [u.entryId, u._sum.qty ?? 0]));
  const heldByBuyerEntry = new Map(buyerClaims.map((c) => [c.entryId, c._sum.qty ?? 0]));

  for (const e of entries) {
    const parsedName = localizedTextSchema.safeParse(e.campaign.name);
    const campaignName = (parsedName.success ? parsedName.data.en : undefined) ?? e.campaign.slug;
    const heldOtherQty = heldQtyByEntry.get(e.id) ?? 0;
    const unitsLeft = e.dealQty !== null ? Math.max(0, e.dealQty - e.soldQty - heldOtherQty) : null;

    const heldOtherBudgetMinor = heldBudgetByCampaign.get(e.campaignId) ?? 0n;
    const budgetLeftMinor =
      e.campaign.platformShareBps > 0 && e.campaign.budgetMinor !== null
        ? e.campaign.budgetMinor > e.campaign.spentMinor + heldOtherBudgetMinor
          ? e.campaign.budgetMinor - e.campaign.spentMinor - heldOtherBudgetMinor
          : 0n
        : null;

    const buyerBoughtAndHeldCount =
      (boughtByEntry.get(e.id) ?? 0) + (heldByBuyerEntry.get(e.id) ?? 0);

    result.set(e.offerId, {
      entry: {
        entryId: e.id,
        campaignId: e.campaignId,
        campaignName,
        campaignPriceMinor: e.campaignPriceMinor,
        fundingBaseMinor: e.fundingBaseMinor ?? e.offer.priceMinor,
        platformShareBps: e.campaign.platformShareBps,
        dealQty: e.dealQty,
        perBuyerLimit: e.perBuyerLimit,
        sellerContinue: e.sellerContinue,
        allowSellerContinue: e.campaign.allowSellerContinue,
        liveFrom: e.liveFrom,
        liveTo: e.liveTo,
        endsAt: e.endsAt,
      },
      soldQty: e.soldQty,
      heldOtherQty,
      unitsLeft,
      budgetMinor: e.campaign.budgetMinor,
      spentMinor: e.campaign.spentMinor,
      heldOtherBudgetMinor,
      budgetLeftMinor,
      buyerBoughtAndHeldCount,
    });
  }

  return result;
}

export interface CampaignLineInput {
  id: string;
  offerId: string;
  qty: number;
  ownPriceMinor: bigint;
  volumePriceMinor: bigint | null;
}

/**
 * Prices the lines of one cart or order together: lines of the same campaign share one budget, so
 * each line sees what the lines before it already took (CM-T25).
 */
export function resolveCampaignLines(
  lines: readonly CampaignLineInput[],
  facts: ReadonlyMap<string, LoadedCampaignOfferFacts>,
  now: Date,
): Map<string, ResolvedCampaignPricing> {
  const taken = new Map<string, bigint>();
  const result = new Map<string, ResolvedCampaignPricing>();
  for (const line of lines) {
    const fact = facts.get(line.offerId);
    const campaignId = fact?.entry.campaignId ?? '';
    const used = taken.get(campaignId) ?? 0n;
    const left = fact?.budgetLeftMinor ?? null;
    const resolved = resolveCampaignPricing({
      ownPriceMinor: line.ownPriceMinor,
      volumePriceMinor: line.volumePriceMinor,
      qty: line.qty,
      entry: fact?.entry ?? null,
      unitsLeft: fact?.unitsLeft ?? null,
      budgetLeftMinor: left === null ? null : left > used ? left - used : 0n,
      buyerBoughtAndHeldCount: fact?.buyerBoughtAndHeldCount ?? 0,
      now,
    });
    if (resolved.platformPartMinor > 0n) taken.set(campaignId, used + resolved.platformPartMinor);
    result.set(line.id, resolved);
  }
  return result;
}

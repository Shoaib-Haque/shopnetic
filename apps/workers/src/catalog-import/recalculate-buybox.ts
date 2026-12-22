import { digitalAvailable } from '@shopnetic/payments';
import { loadListedCampaignPrices, type Prisma, type PrismaClient } from '@shopnetic/db';
import { resolveBuybox } from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';

const log = createLogger({ service: 'recalculate-buybox' });

export interface BuyboxRecalculateTx
  extends Pick<Prisma.TransactionClient, 'campaignEntry' | 'campaignClaim' | 'campaignUse'> {
  $executeRaw: Prisma.TransactionClient['$executeRaw'];
  variant: {
    findUnique: Prisma.TransactionClient['variant']['findUnique'];
    findMany: Prisma.TransactionClient['variant']['findMany'];
  };
  offer: {
    findMany: Prisma.TransactionClient['offer']['findMany'];
  };
  licenseKey: Pick<Prisma.TransactionClient['licenseKey'], 'groupBy'>;
  seller: {
    findMany: Prisma.TransactionClient['seller']['findMany'];
    findUnique: Prisma.TransactionClient['seller']['findUnique'];
  };
  buybox: {
    upsert: Prisma.TransactionClient['buybox']['upsert'];
  };
}

export interface BuyboxRecalculateDb {
  $transaction: PrismaClient['$transaction'];
}

export async function recalculateBuybox(
  prisma: BuyboxRecalculateDb,
  variantId: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // Serialize concurrent recalculations for this variant via transaction-scoped advisory lock
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`buybox:${variantId}`}))`;

    const variant = await tx.variant.findUnique({
      where: { id: variantId },
      include: { product: true },
    });

    const rawOffers = await tx.offer.findMany({
      where: {
        variantId,
        status: 'active',
        deletedAt: null,
      },
      include: {
        stocks: true,
      },
    });

    const sellerIds = [...new Set(rawOffers.map((o) => o.sellerId))];
    const approvedSellers =
      sellerIds.length > 0
        ? await tx.seller.findMany({
            where: {
              id: { in: sellerIds },
              status: 'approved',
              deletedAt: null,
            },
            select: { id: true },
          })
        : [];
    const approvedSellerIds = new Set(approvedSellers.map((s) => s.id));

    const now = new Date();
    // Stored price: units in open checkouts are not counted, nothing refreshes it when they expire.
    const campaignPrices = await loadListedCampaignPrices(
      tx,
      { offerIds: rawOffers.map((o) => o.id) },
      { now, countHeld: false },
    );

    // plan/51 DG-T8: free keys or "always" for a digital offer, which has no stock rows.
    const digitalUnits =
      variant?.product && variant.product.kind !== 'physical'
        ? await digitalAvailable(
            tx,
            rawOffers.map((o) => o.id),
          )
        : undefined;

    const resolved = resolveBuybox({
      offers: rawOffers,
      approvedSellerIds,
      productCurrency: variant?.product?.currency,
      campaignPrices,
      now,
      digitalUnits,
    });

    let winningSellerName: string | null = null;
    if (resolved.winner) {
      const seller = await tx.seller.findUnique({
        where: { id: resolved.winner.offer.sellerId },
        include: { shop: true },
      });
      winningSellerName = seller?.shop?.displayName ?? seller?.legalName ?? null;
    }

    await tx.buybox.upsert({
      where: { variantId },
      update: {
        winningOfferId: resolved.winningOfferId,
        winningSellerId: resolved.winningSellerId,
        winningSellerName,
        winningPriceMinor: resolved.winningPriceMinor,
        winningCurrency: resolved.winningCurrency,
        sellerCount: resolved.sellerCount,
        minPriceMinor: resolved.minPriceMinor,
        maxPriceMinor: resolved.maxPriceMinor,
        computedAt: new Date(),
      },
      create: {
        variantId,
        winningOfferId: resolved.winningOfferId,
        winningSellerId: resolved.winningSellerId,
        winningSellerName,
        winningPriceMinor: resolved.winningPriceMinor,
        winningCurrency: resolved.winningCurrency,
        sellerCount: resolved.sellerCount,
        minPriceMinor: resolved.minPriceMinor,
        maxPriceMinor: resolved.maxPriceMinor,
        computedAt: new Date(),
      },
    });

    log.debug(
      { variantId, winningOfferId: resolved.winner?.offer.id, winnerSellerName: winningSellerName },
      'recalculated buybox for variant',
    );
  });
}

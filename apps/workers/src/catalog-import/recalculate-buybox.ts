import { createLogger } from '@shopnetic/observability';

const log = createLogger({ service: 'recalculate-buybox' });

export interface BuyboxRecalculateTx {
  $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
  variant: {
    findUnique: (args: { where: { id: string }; include: { product: true } }) => Promise<{
      id: string;
      product: { currency?: string | null } | null;
    } | null>;
  };
  offer: {
    findMany: (args: {
      where: {
        variantId: string;
        status: string;
        deletedAt: null;
      };
      include: {
        stocks: true;
      };
    }) => Promise<
      Array<{
        id: string;
        sellerId: string;
        variantId: string;
        priceMinor: bigint;
        salePriceMinor: bigint | null;
        saleStartsAt?: Date | null;
        saleEndsAt?: Date | null;
        currency: string;
        handlingDays: number;
        createdAt: Date;
        stocks: Array<{
          onHand: number;
          reserved: number;
          backorder?: boolean;
        }>;
      }>
    >;
  };
  seller: {
    findMany: (args: {
      where: {
        id: { in: string[] };
        status: string;
        deletedAt: null;
      };
      select: { id: true };
    }) => Promise<Array<{ id: string }>>;
    findUnique: (args: { where: { id: string }; include: { shop: true } }) => Promise<{
      id: string;
      legalName: string;
      shop: { displayName: string } | null;
    } | null>;
  };
  buybox: {
    upsert: (args: {
      where: { variantId: string };
      update: Record<string, unknown>;
      create: Record<string, unknown>;
    }) => Promise<unknown>;
  };
}

export interface BuyboxRecalculateDb {
  $transaction<T>(fn: (tx: BuyboxRecalculateTx) => Promise<T>): Promise<T>;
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
    const offers = rawOffers.filter((o) => approvedSellerIds.has(o.sellerId));

    const now = new Date();
    const getEffectivePrice = (o: (typeof offers)[0]): bigint => {
      if (o.salePriceMinor != null) {
        const started = !o.saleStartsAt || o.saleStartsAt <= now;
        const notEnded = !o.saleEndsAt || o.saleEndsAt >= now;
        if (started && notEnded) {
          return o.salePriceMinor;
        }
      }
      return o.priceMinor;
    };

    const withAvailability = offers.map((o) => {
      const totalAvailable = o.stocks.reduce(
        (sum, s) => sum + Math.max(0, s.onHand - s.reserved),
        0,
      );
      const allowsBackorder = o.stocks.some((s) => s.backorder);
      return {
        offer: o,
        effectivePrice: getEffectivePrice(o),
        totalAvailable,
        allowsBackorder,
      };
    });

    const qualifyingOffers = withAvailability.filter(
      (item) => item.totalAvailable > 0 || item.allowsBackorder,
    );

    const productCurrency = variant?.product?.currency ?? 'USD';
    const activeCurrencies = qualifyingOffers.map((q) => q.offer.currency);
    const hasProductCurrencyOffers = activeCurrencies.includes(productCurrency);

    let targetCurrency: string | null = null;
    if (qualifyingOffers.length > 0) {
      if (hasProductCurrencyOffers) {
        targetCurrency = productCurrency;
      } else {
        const currencyCounts = new Map<string, number>();
        for (const curr of activeCurrencies) {
          currencyCounts.set(curr, (currencyCounts.get(curr) ?? 0) + 1);
        }
        let maxCount = 0;
        for (const [curr, count] of currencyCounts.entries()) {
          if (count > maxCount) {
            maxCount = count;
            targetCurrency = curr;
          }
        }
      }
    }

    const sameCurrencyQualifying = targetCurrency
      ? qualifyingOffers.filter((item) => item.offer.currency === targetCurrency)
      : [];

    const sorted = [...sameCurrencyQualifying].sort((a, b) => {
      if (a.effectivePrice < b.effectivePrice) return -1;
      if (a.effectivePrice > b.effectivePrice) return 1;
      if (a.totalAvailable > b.totalAvailable) return -1;
      if (a.totalAvailable < b.totalAvailable) return 1;
      if (a.offer.handlingDays < b.offer.handlingDays) return -1;
      if (a.offer.handlingDays > b.offer.handlingDays) return 1;
      return a.offer.createdAt.getTime() - b.offer.createdAt.getTime();
    });

    const winner = sorted[0];

    const sameCurrencyOffers = targetCurrency
      ? offers.filter((o) => o.currency === targetCurrency)
      : offers;
    const allPrices = sameCurrencyOffers.map(getEffectivePrice);
    const minPriceMinor = allPrices.length > 0 ? allPrices.reduce((m, p) => (p < m ? p : m)) : null;
    const maxPriceMinor = allPrices.length > 0 ? allPrices.reduce((m, p) => (p > m ? p : m)) : null;
    const sellerCount = new Set(offers.map((o) => o.sellerId)).size;

    let winningSellerName: string | null = null;
    if (winner) {
      const seller = await tx.seller.findUnique({
        where: { id: winner.offer.sellerId },
        include: { shop: true },
      });
      winningSellerName = seller?.shop?.displayName ?? seller?.legalName ?? null;
    }

    await tx.buybox.upsert({
      where: { variantId },
      update: {
        winningOfferId: winner ? winner.offer.id : null,
        winningSellerId: winner ? winner.offer.sellerId : null,
        winningSellerName,
        winningPriceMinor: winner ? winner.effectivePrice : null,
        winningCurrency: winner ? winner.offer.currency : null,
        sellerCount,
        minPriceMinor,
        maxPriceMinor,
        computedAt: new Date(),
      },
      create: {
        variantId,
        winningOfferId: winner ? winner.offer.id : null,
        winningSellerId: winner ? winner.offer.sellerId : null,
        winningSellerName,
        winningPriceMinor: winner ? winner.effectivePrice : null,
        winningCurrency: winner ? winner.offer.currency : null,
        sellerCount,
        minPriceMinor,
        maxPriceMinor,
        computedAt: new Date(),
      },
    });

    log.debug(
      { variantId, winningOfferId: winner?.offer.id, winnerSellerName: winningSellerName },
      'recalculated buybox for variant',
    );
  });
}

import { Injectable } from '@nestjs/common';
import { currencySchema, type Buybox, type SellerBuyboxStanding } from '@shopnetic/contracts';
import type { Prisma } from '@shopnetic/db';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppError } from '../common/app-error.js';

@Injectable()
export class BuyboxService {
  constructor(private readonly prisma: PrismaService) {}

  async get(variantId: string): Promise<Buybox | null> {
    const row = await this.prisma.buybox.findUnique({
      where: { variantId },
    });
    if (!row) return null;

    return {
      variantId: row.variantId,
      winningOfferId: row.winningOfferId,
      winningSellerId: row.winningSellerId,
      winningSellerName: row.winningSellerName,
      winningPriceMinor: row.winningPriceMinor != null ? row.winningPriceMinor.toString() : null,
      winningCurrency: row.winningCurrency ? currencySchema.parse(row.winningCurrency) : null,
      sellerCount: row.sellerCount,
      minPriceMinor: row.minPriceMinor != null ? row.minPriceMinor.toString() : null,
      maxPriceMinor: row.maxPriceMinor != null ? row.maxPriceMinor.toString() : null,
      computedAt: row.computedAt.toISOString(),
    };
  }

  async recalculate(variantId: string, tx?: Prisma.TransactionClient): Promise<Buybox> {
    if (!tx) {
      return this.prisma.$transaction((innerTx) => this.recalculate(variantId, innerTx));
    }
    const client = tx;

    // Serialize concurrent recalculations for this variant via transaction-scoped advisory lock
    await client.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`buybox:${variantId}`}))`;

    const variant = await client.variant.findUnique({
      where: { id: variantId },
      include: { product: true },
    });

    const rawOffers = await client.offer.findMany({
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
        ? await client.seller.findMany({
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

    // Buy-Box currency scoping & normalization:
    // Raw prices in different currencies (e.g. 500 JPY vs 500 USD cents) cannot be compared
    // directly as identical minor units without FX rates. Competition is scoped to the product's
    // catalog reference currency (defaulting to 'USD'). If no qualifying offers exist in the
    // reference currency, fallback to the currency with the most qualifying active offers.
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

    // Candidates: in-stock or backorder-tolerant active offers in targetCurrency qualify for the buybox.
    // If no active offer qualifies, there is no winning offer.
    const sorted = [...sameCurrencyQualifying].sort((a, b) => {
      if (a.effectivePrice < b.effectivePrice) return -1;
      if (a.effectivePrice > b.effectivePrice) return 1;
      // Secondary: higher total available
      if (a.totalAvailable > b.totalAvailable) return -1;
      if (a.totalAvailable < b.totalAvailable) return 1;
      // Tertiary: lower handling days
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
      const seller = await client.seller.findUnique({
        where: { id: winner.offer.sellerId },
        include: { shop: true },
      });
      winningSellerName = seller?.shop?.displayName ?? seller?.legalName ?? null;
    }

    const updated = await client.buybox.upsert({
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

    return {
      variantId: updated.variantId,
      winningOfferId: updated.winningOfferId,
      winningSellerId: updated.winningSellerId,
      winningSellerName: updated.winningSellerName,
      winningPriceMinor:
        updated.winningPriceMinor != null ? updated.winningPriceMinor.toString() : null,
      winningCurrency: updated.winningCurrency
        ? currencySchema.parse(updated.winningCurrency)
        : null,
      sellerCount: updated.sellerCount,
      minPriceMinor: updated.minPriceMinor != null ? updated.minPriceMinor.toString() : null,
      maxPriceMinor: updated.maxPriceMinor != null ? updated.maxPriceMinor.toString() : null,
      computedAt: updated.computedAt.toISOString(),
    };
  }

  async getSellerOfferStanding(offerId: string, sellerId: string): Promise<SellerBuyboxStanding> {
    const offer = await this.prisma.offer.findUnique({
      where: { id: offerId },
      include: { stocks: true },
    });
    if (!offer || offer.deletedAt || offer.sellerId !== sellerId) {
      throw new AppError('OFFER_NOT_FOUND', 404, { detail: `offer ${offerId} not found` });
    }

    let buybox = await this.get(offer.variantId);
    if (!buybox) {
      buybox = await this.recalculate(offer.variantId);
    }

    if (buybox?.winningOfferId === offer.id) {
      return { isWinning: true, blockedBy: null };
    }

    // Check if seller's offer is out of stock or not active
    const totalAvailable = offer.stocks.reduce(
      (sum, s) => sum + Math.max(0, s.onHand - s.reserved),
      0,
    );
    const allowsBackorder = offer.stocks.some((s) => s.backorder);

    if (offer.status === 'out_of_stock' || (!allowsBackorder && totalAvailable <= 0)) {
      return { isWinning: false, blockedBy: 'stock' };
    }
    if (offer.status !== 'active') {
      return { isWinning: false, blockedBy: null };
    }

    if (!buybox || !buybox.winningOfferId) {
      return { isWinning: false, blockedBy: null };
    }

    const winningOffer = await this.prisma.offer.findUnique({
      where: { id: buybox.winningOfferId },
    });
    if (!winningOffer) {
      return { isWinning: false, blockedBy: null };
    }

    const now = new Date();
    const getEffectivePrice = (o: {
      priceMinor: bigint;
      salePriceMinor: bigint | null;
      saleStartsAt: Date | null;
      saleEndsAt: Date | null;
    }): bigint => {
      if (o.salePriceMinor != null) {
        const started = !o.saleStartsAt || o.saleStartsAt <= now;
        const notEnded = !o.saleEndsAt || o.saleEndsAt >= now;
        if (started && notEnded) {
          return o.salePriceMinor;
        }
      }
      return o.priceMinor;
    };

    const myPrice = getEffectivePrice(offer);
    const winningPrice = getEffectivePrice(winningOffer);

    const winningStocks = await this.prisma.stock.findMany({
      where: { offerId: winningOffer.id },
    });
    const winningAvailable = winningStocks.reduce(
      (sum, s) => sum + Math.max(0, s.onHand - s.reserved),
      0,
    );

    if (myPrice > winningPrice) {
      return { isWinning: false, blockedBy: 'price' };
    }

    if (totalAvailable < winningAvailable) {
      return { isWinning: false, blockedBy: 'stock' };
    }

    if (offer.handlingDays > winningOffer.handlingDays) {
      return { isWinning: false, blockedBy: 'handlingTime' };
    }

    return { isWinning: false, blockedBy: 'stock' };
  }
}

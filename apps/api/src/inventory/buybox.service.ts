import { Injectable } from '@nestjs/common';
import {
  activeSalePriceMinor,
  currencySchema,
  resolveBuybox,
  type Buybox,
  type SellerBuyboxStanding,
} from '@shopnetic/contracts';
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

    const resolved = resolveBuybox({
      offers: rawOffers,
      approvedSellerIds,
      productCurrency: variant?.product?.currency,
      now: new Date(),
    });

    let winningSellerName: string | null = null;
    if (resolved.winner) {
      const seller = await client.seller.findUnique({
        where: { id: resolved.winner.offer.sellerId },
        include: { shop: true },
      });
      winningSellerName = seller?.shop?.displayName ?? seller?.legalName ?? null;
    }

    const updated = await client.buybox.upsert({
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
      return { isWinning: false, blockedBy: 'offerNotActive', offerStatus: offer.status };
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
      return activeSalePriceMinor(o, now) ?? o.priceMinor;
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

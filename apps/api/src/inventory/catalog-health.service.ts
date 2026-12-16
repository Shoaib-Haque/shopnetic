import { Injectable, Logger } from '@nestjs/common';
import type {
  AdminCatalogHealthQuery,
  AdminCatalogHealthResponse,
  CatalogHealthSummary,
  SellerCatalogHealthItem,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppError } from '../common/app-error.js';

@Injectable()
export class CatalogHealthService {
  private readonly logger = new Logger(CatalogHealthService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getSellerHealth(sellerId: string): Promise<CatalogHealthSummary> {
    const seller = await this.prisma.seller.findUnique({
      where: { id: sellerId },
      include: { shop: true },
    });

    if (!seller || seller.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, {
        detail: `Seller ${sellerId} not found or deleted`,
      });
    }

    const accountAgeDays = Math.max(
      0,
      Math.floor((Date.now() - seller.createdAt.getTime()) / (1000 * 60 * 60 * 24)),
    );

    const offers = await this.prisma.offer.findMany({
      where: { sellerId, deletedAt: null },
      include: { stocks: true },
    });

    const variantIds = Array.from(new Set(offers.map((o) => o.variantId)));
    const variants =
      variantIds.length > 0
        ? await this.prisma.variant.findMany({
            where: { id: { in: variantIds } },
            include: { product: true },
          })
        : [];
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    const productIds = Array.from(
      new Set(variants.map((v) => v.product?.id).filter(Boolean) as string[]),
    );
    const mediaAssets =
      productIds.length > 0
        ? await this.prisma.mediaAsset.findMany({
            where: { ownerType: 'product', ownerId: { in: productIds } },
            select: { ownerId: true },
          })
        : [];
    const productsWithMedia = new Set(mediaAssets.map((m) => m.ownerId));

    let activeCount = 0;
    let pausedCount = 0;
    let outOfStockCount = 0;
    let underReviewCount = 0;
    let suppressedCount = 0;

    let totalOnHand = 0;
    let totalReserved = 0;
    let totalAvailable = 0;
    let lowStockCount = 0;
    let offersOutOfStock = 0;

    let missingMediaCount = 0;
    let missingDescriptionCount = 0;
    let missingWeightCount = 0;

    const eligibleOffers: Array<{ id: string; variantId: string }> = [];

    for (const offer of offers) {
      if (offer.status === 'active') activeCount++;
      else if (offer.status === 'paused') pausedCount++;
      else if (offer.status === 'out_of_stock') outOfStockCount++;
      else if (offer.status === 'under_review') underReviewCount++;
      else if (offer.status === 'suppressed') suppressedCount++;

      let offerOnHand = 0;
      let offerReserved = 0;
      let offerAvailable = 0;

      for (const stock of offer.stocks) {
        offerOnHand += stock.onHand;
        offerReserved += stock.reserved;
        const avail = Math.max(0, stock.onHand - stock.reserved - stock.safetyStock);
        offerAvailable += avail;
      }

      totalOnHand += offerOnHand;
      totalReserved += offerReserved;
      totalAvailable += offerAvailable;

      if (offerAvailable === 0) {
        offersOutOfStock++;
      } else if (offerAvailable <= 5) {
        lowStockCount++;
      }

      if (offer.status === 'active' && offerAvailable > 0) {
        eligibleOffers.push({ id: offer.id, variantId: offer.variantId });
      }

      // Check completeness on base product
      const variant = variantMap.get(offer.variantId);
      // plan/50 SH-T8: shipped at the default weight. Not part of the score.
      if (variant && !variant.weightG) missingWeightCount++;
      const product = variant?.product;
      if (product) {
        if (!productsWithMedia.has(product.id)) {
          missingMediaCount++;
        }
        const desc = product.descriptionI18n as Record<string, string> | null;
        if (!desc || Object.keys(desc).length === 0) {
          missingDescriptionCount++;
        }
      }
    }

    // Calculate Buybox Win Rate (own standing only, zero competitor info)
    let winningCount = 0;
    const totalEligible = eligibleOffers.length;

    if (totalEligible > 0) {
      const eligibleVariantIds = Array.from(new Set(eligibleOffers.map((o) => o.variantId)));
      const buyboxes = await this.prisma.buybox.findMany({
        where: { variantId: { in: eligibleVariantIds } },
        select: { variantId: true, winningOfferId: true },
      });

      const eligibleOfferIds = new Set(eligibleOffers.map((o) => o.id));
      for (const b of buyboxes) {
        if (b.winningOfferId && eligibleOfferIds.has(b.winningOfferId)) {
          winningCount++;
        }
      }
    }

    const winRatePct = totalEligible > 0 ? Math.round((winningCount / totalEligible) * 100) : 0;

    const totalOffers = offers.length;
    const completenessScorePct =
      totalOffers > 0
        ? Math.max(
            0,
            Math.round(
              ((totalOffers * 2 - (missingMediaCount + missingDescriptionCount)) /
                (totalOffers * 2)) *
                100,
            ),
          )
        : 100;

    return {
      offerCounts: {
        active: activeCount,
        paused: pausedCount,
        outOfStock: outOfStockCount,
        underReview: underReviewCount,
        suppressed: suppressedCount,
        total: totalOffers,
      },
      buybox: {
        totalEligible,
        winningCount,
        winRatePct,
      },
      stock: {
        totalOnHand,
        totalReserved,
        totalAvailable,
        lowStockCount,
        outOfStockCount: offersOutOfStock,
      },
      listingCompleteness: {
        totalOffers,
        missingMediaCount,
        missingDescriptionCount,
        missingWeightCount,
        completenessScorePct,
      },
      accountSignals: {
        accountAgeDays,
        status: seller.status,
        kycStatus: seller.kycStatus,
      },
    };
  }

  async getPlatformHealth(): Promise<CatalogHealthSummary> {
    const sellers = await this.prisma.seller.findMany({
      where: { deletedAt: null },
      select: { createdAt: true, status: true, kycStatus: true },
    });

    const totalSellers = sellers.length;
    let totalAgeDays = 0;
    for (const s of sellers) {
      totalAgeDays += Math.max(
        0,
        Math.floor((Date.now() - s.createdAt.getTime()) / (1000 * 60 * 60 * 24)),
      );
    }
    const avgAccountAgeDays = totalSellers > 0 ? Math.round(totalAgeDays / totalSellers) : 0;

    const offers = await this.prisma.offer.findMany({
      where: { deletedAt: null },
      include: { stocks: true },
    });

    const variantIds = Array.from(new Set(offers.map((o) => o.variantId)));
    const variants =
      variantIds.length > 0
        ? await this.prisma.variant.findMany({
            where: { id: { in: variantIds } },
            include: { product: true },
          })
        : [];
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    const productIds = Array.from(
      new Set(variants.map((v) => v.product?.id).filter(Boolean) as string[]),
    );
    const mediaAssets =
      productIds.length > 0
        ? await this.prisma.mediaAsset.findMany({
            where: { ownerType: 'product', ownerId: { in: productIds } },
            select: { ownerId: true },
          })
        : [];
    const productsWithMedia = new Set(mediaAssets.map((m) => m.ownerId));

    let activeCount = 0;
    let pausedCount = 0;
    let outOfStockCount = 0;
    let underReviewCount = 0;
    let suppressedCount = 0;

    let totalOnHand = 0;
    let totalReserved = 0;
    let totalAvailable = 0;
    let lowStockCount = 0;
    let offersOutOfStock = 0;

    let missingMediaCount = 0;
    let missingDescriptionCount = 0;
    let missingWeightCount = 0;

    const eligibleOffers: Array<{ id: string; variantId: string }> = [];

    for (const offer of offers) {
      if (offer.status === 'active') activeCount++;
      else if (offer.status === 'paused') pausedCount++;
      else if (offer.status === 'out_of_stock') outOfStockCount++;
      else if (offer.status === 'under_review') underReviewCount++;
      else if (offer.status === 'suppressed') suppressedCount++;

      let offerOnHand = 0;
      let offerReserved = 0;
      let offerAvailable = 0;

      for (const stock of offer.stocks) {
        offerOnHand += stock.onHand;
        offerReserved += stock.reserved;
        const avail = Math.max(0, stock.onHand - stock.reserved - stock.safetyStock);
        offerAvailable += avail;
      }

      totalOnHand += offerOnHand;
      totalReserved += offerReserved;
      totalAvailable += offerAvailable;

      if (offerAvailable === 0) {
        offersOutOfStock++;
      } else if (offerAvailable <= 5) {
        lowStockCount++;
      }

      if (offer.status === 'active' && offerAvailable > 0) {
        eligibleOffers.push({ id: offer.id, variantId: offer.variantId });
      }

      const variant = variantMap.get(offer.variantId);
      // plan/50 SH-T8: shipped at the default weight. Not part of the score.
      if (variant && !variant.weightG) missingWeightCount++;
      const product = variant?.product;
      if (product) {
        if (!productsWithMedia.has(product.id)) {
          missingMediaCount++;
        }
        const desc = product.descriptionI18n as Record<string, string> | null;
        if (!desc || Object.keys(desc).length === 0) {
          missingDescriptionCount++;
        }
      }
    }

    const buyboxes = await this.prisma.buybox.findMany({
      where: { winningOfferId: { not: null } },
      select: { variantId: true },
    });
    const winningCount = buyboxes.length;
    const totalEligible = eligibleOffers.length;
    const winRatePct = totalEligible > 0 ? Math.round((winningCount / totalEligible) * 100) : 0;

    const totalOffers = offers.length;
    const completenessScorePct =
      totalOffers > 0
        ? Math.max(
            0,
            Math.round(
              ((totalOffers * 2 - (missingMediaCount + missingDescriptionCount)) /
                (totalOffers * 2)) *
                100,
            ),
          )
        : 100;

    return {
      offerCounts: {
        active: activeCount,
        paused: pausedCount,
        outOfStock: outOfStockCount,
        underReview: underReviewCount,
        suppressed: suppressedCount,
        total: totalOffers,
      },
      buybox: {
        totalEligible,
        winningCount,
        winRatePct,
      },
      stock: {
        totalOnHand,
        totalReserved,
        totalAvailable,
        lowStockCount,
        outOfStockCount: offersOutOfStock,
      },
      listingCompleteness: {
        totalOffers,
        missingMediaCount,
        missingDescriptionCount,
        missingWeightCount,
        completenessScorePct,
      },
      accountSignals: {
        accountAgeDays: avgAccountAgeDays,
        status: 'platform',
        kycStatus: 'platform',
      },
    };
  }

  async getAdminHealth(query: AdminCatalogHealthQuery): Promise<AdminCatalogHealthResponse> {
    const platform = await this.getPlatformHealth();

    if (query.sellerId) {
      const seller = await this.prisma.seller.findUnique({
        where: { id: query.sellerId },
        include: { shop: true },
      });
      if (!seller) {
        throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'Seller not found' });
      }

      const health = await this.getSellerHealth(seller.id);
      return {
        platform,
        sellers: [
          {
            sellerId: seller.id,
            legalName: seller.legalName,
            shopName: seller.shop?.displayName || null,
            health,
          },
        ],
        totalSellers: 1,
      };
    }

    const take = query.limit ?? 20;
    const sellers = await this.prisma.seller.findMany({
      where: { deletedAt: null },
      include: { shop: true },
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: { createdAt: 'desc' },
    });

    const hasMore = sellers.length > take;
    const sliced = hasMore ? sellers.slice(0, take) : sellers;
    const nextCursor = hasMore ? sliced[sliced.length - 1]?.id : undefined;

    const sellerItems: SellerCatalogHealthItem[] = [];
    for (const s of sliced) {
      const health = await this.getSellerHealth(s.id);
      sellerItems.push({
        sellerId: s.id,
        legalName: s.legalName,
        shopName: s.shop?.displayName || null,
        health,
      });
    }

    const totalCount = await this.prisma.seller.count({ where: { deletedAt: null } });

    return {
      platform,
      sellers: sellerItems,
      totalSellers: totalCount,
      ...(nextCursor ? { nextCursor } : {}),
    };
  }
}

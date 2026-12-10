import { Injectable } from '@nestjs/common';
import {
  REPORT_CSV_COLUMNS,
  type AdminCategoriesReport,
  type AdminCategoryRow,
  type AdminListReportQuery,
  type AdminMoneyPoint,
  type AdminMoneyReport,
  type AdminOperationsReport,
  type AdminOpsPoint,
  type AdminProductRow,
  type AdminProductsReport,
  type AdminSalesPoint,
  type AdminSalesReport,
  type AdminSalesReportQuery,
  type AdminSellerRow,
  type AdminSellersReport,
  type ReportGranularity,
  type ReportMeta,
  type ReportRangeQuery,
  type ReportTile,
} from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { enumerateUtcDays, formatUtcDay, parseUtcDay } from '@shopnetic/payments';

function dayDate(iso: string): Date {
  return parseUtcDay(iso).dayDate;
}

function usd(minor: string): string {
  return formatMinorUsd(BigInt(minor));
}
import { z } from 'zod';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  bucketKeyForDay,
  csvEscape,
  deltaBps,
  enumerateBuckets,
  formatMinorUsd,
  lastYearRange,
  previousRange,
} from './report-buckets.js';

const USD = 'USD';

const moneyCursorSchema = z.object({
  amountMinor: z.string().regex(/^-?\d+$/),
  units: z.number().int().nonnegative(),
  id: z.string().uuid(),
});

interface SellerSqlRow {
  seller_id: string;
  shop_name: string;
  paid_parcels: bigint;
  units: bigint;
  gross_sales_minor: bigint;
  seller_discount_minor: bigint;
  refunds_minor: bigint;
  net_sales_minor: bigint;
  commission_minor: bigint;
}

interface CategorySqlRow {
  category_id: string;
  name_en: string | null;
  has_children: boolean;
  units: bigint;
  item_sales_minor: bigint;
  refunded_units: bigint;
  refunded_item_minor: bigint;
}

interface AdminProductSqlRow {
  seller_id: string;
  shop_name: string;
  product_id: string;
  variant_id: string;
  category_id: string | null;
  title_en: string | null;
  sku_code: string | null;
  units: bigint;
  item_sales_minor: bigint;
  refunded_units: bigint;
  refunded_item_minor: bigint;
}

interface FilteredSalesSqlRow {
  day: Date;
  paid_parcels: bigint;
  units: bigint;
  item_sales_minor: bigint;
  refunded_units: bigint;
  refunded_item_minor: bigint;
}

interface SalesBucketAcc {
  bucket: string;
  orders: number;
  placedOrders: number;
  paidParcels: number;
  units: number;
  placedParcels: number;
  itemSalesMinor: bigint;
  shippingChargedMinor: bigint;
  grossSalesMinor: bigint;
  sellerDiscountMinor: bigint;
  platformDiscountMinor: bigint;
  taxCollectedMinor: bigint;
  buyerPaidMinor: bigint;
  commissionMinor: bigint;
  refundsCount: number;
  refundsMinor: bigint;
  refundedWithoutTaxMinor: bigint;
  refundedTaxMinor: bigint;
  refundedUnits: number;
  netSalesMinor: bigint;
  cardFeesMinor: bigint;
  chargebackOpenedCount: number;
  chargebackOpenedMinor: bigint;
  chargebackFeeMinor: bigint;
  chargebackLostCount: number;
  chargebackLostMinor: bigint;
  payoutsSentMinor: bigint;
  platformNetMinor: bigint;
  cancelledBuyer: number;
  cancelledSeller: number;
  cancelledAdmin: number;
  cancelledSystem: number;
}

interface SalesTotals {
  grossSalesMinor: bigint;
  netSalesMinor: bigint;
  orders: bigint;
  paidParcels: bigint;
  units: bigint;
  refundsMinor: bigint;
  commissionMinor: bigint;
  platformNetMinor: bigint;
}

interface OpsBucketAcc {
  bucket: string;
  sellersApplied: number;
  sellersApproved: number;
  sellerApprovalHours: number;
  kycReviewed: number;
  kycReviewHours: number;
  disputesOpened: number;
  disputesResolved: number;
  disputeResolveHours: number;
  fraudReportsOpened: number;
  fraudReportsResolved: number;
  reviewsHidden: number;
  parcelsFlaggedLate: number;
}

interface OpsTotals {
  sellersApplied: bigint;
  sellersApproved: bigint;
  kycReviewed: bigint;
  disputesOpened: bigint;
  disputesResolved: bigint;
  fraudReportsOpened: bigint;
  reviewsHidden: bigint;
  parcelsFlaggedLate: bigint;
}

interface MoneyBucketAcc {
  bucket: string;
  commissionMinor: bigint;
  platformDiscountMinor: bigint;
  cardFeesMinor: bigint;
  chargebackLossesMinor: bigint;
  chargebackFeesMinor: bigint;
  taxCollectedMinor: bigint;
  taxRefundedMinor: bigint;
  payoutsSentMinor: bigint;
  platformNetMinor: bigint;
}

interface MoneyTotals {
  commissionMinor: bigint;
  platformDiscountMinor: bigint;
  cardFeesMinor: bigint;
  chargebackLossesMinor: bigint;
  chargebackFeesMinor: bigint;
  taxCollectedMinor: bigint;
  taxRefundedMinor: bigint;
  payoutsSentMinor: bigint;
  platformNetMinor: bigint;
}

function encodeMoneyCursor(amountMinor: string, units: number, id: string): string {
  return Buffer.from(JSON.stringify({ amountMinor, units, id }), 'utf8').toString('base64url');
}

function decodeMoneyCursor(raw: string): { amountMinor: bigint; units: number; id: string } {
  try {
    const json: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    const parsed = moneyCursorSchema.parse(json);
    return { amountMinor: BigInt(parsed.amountMinor), units: parsed.units, id: parsed.id };
  } catch {
    throw new AppError('VALIDATION_ERROR', 422, {
      detail: 'Invalid cursor',
      fields: [{ field: 'cursor', rule: 'custom', message: 'Invalid cursor' }],
    });
  }
}

function emptySalesAcc(bucket: string): SalesBucketAcc {
  return {
    bucket,
    orders: 0,
    placedOrders: 0,
    paidParcels: 0,
    units: 0,
    placedParcels: 0,
    itemSalesMinor: 0n,
    shippingChargedMinor: 0n,
    grossSalesMinor: 0n,
    sellerDiscountMinor: 0n,
    platformDiscountMinor: 0n,
    taxCollectedMinor: 0n,
    buyerPaidMinor: 0n,
    commissionMinor: 0n,
    refundsCount: 0,
    refundsMinor: 0n,
    refundedWithoutTaxMinor: 0n,
    refundedTaxMinor: 0n,
    refundedUnits: 0,
    netSalesMinor: 0n,
    cardFeesMinor: 0n,
    chargebackOpenedCount: 0,
    chargebackOpenedMinor: 0n,
    chargebackFeeMinor: 0n,
    chargebackLostCount: 0,
    chargebackLostMinor: 0n,
    payoutsSentMinor: 0n,
    platformNetMinor: 0n,
    cancelledBuyer: 0,
    cancelledSeller: 0,
    cancelledAdmin: 0,
    cancelledSystem: 0,
  };
}

function emptyOpsAcc(bucket: string): OpsBucketAcc {
  return {
    bucket,
    sellersApplied: 0,
    sellersApproved: 0,
    sellerApprovalHours: 0,
    kycReviewed: 0,
    kycReviewHours: 0,
    disputesOpened: 0,
    disputesResolved: 0,
    disputeResolveHours: 0,
    fraudReportsOpened: 0,
    fraudReportsResolved: 0,
    reviewsHidden: 0,
    parcelsFlaggedLate: 0,
  };
}

function emptyMoneyAcc(bucket: string): MoneyBucketAcc {
  return {
    bucket,
    commissionMinor: 0n,
    platformDiscountMinor: 0n,
    cardFeesMinor: 0n,
    chargebackLossesMinor: 0n,
    chargebackFeesMinor: 0n,
    taxCollectedMinor: 0n,
    taxRefundedMinor: 0n,
    payoutsSentMinor: 0n,
    platformNetMinor: 0n,
  };
}

function moneyTile(
  key: string,
  cur: bigint | null,
  prev: bigint | null,
  ly: bigint | null,
): ReportTile {
  return {
    key,
    unit: 'money',
    value: cur === null ? null : cur.toString(),
    previous: prev === null ? null : prev.toString(),
    lastYear: ly === null ? null : ly.toString(),
    deltaPreviousBps: cur !== null && prev !== null ? deltaBps(cur, prev) : null,
    deltaLastYearBps: cur !== null && ly !== null ? deltaBps(cur, ly) : null,
  };
}

function countTile(key: string, cur: bigint, prev: bigint | null, ly: bigint | null): ReportTile {
  return {
    key,
    unit: 'count',
    value: Number(cur),
    previous: prev === null ? null : Number(prev),
    lastYear: ly === null ? null : Number(ly),
    deltaPreviousBps: prev === null ? null : deltaBps(cur, prev),
    deltaLastYearBps: ly === null ? null : deltaBps(cur, ly),
  };
}

function buildMeta(
  from: string,
  to: string,
  granularity: ReportGranularity,
  provisional: boolean,
): ReportMeta {
  return {
    range: { from, to },
    granularity,
    currency: USD,
    daysInUtc: true,
    provisional,
  };
}

/**
 * Admin Reporting & Analytics read & CSV export service (plan/30 RP3).
 */
@Injectable()
export class AdminReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private async ensureSellerExists(sellerId: string): Promise<void> {
    const found = await this.prisma.seller.findUnique({
      where: { id: sellerId },
      select: { id: true },
    });
    if (!found) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'Seller not found' });
    }
  }

  private async ensureCategoryExists(categoryId: string): Promise<void> {
    const found = await this.prisma.category.findUnique({
      where: { id: categoryId },
      select: { id: true },
    });
    if (!found) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Category not found' });
    }
  }

  private async isRangeProvisional(from: string, to: string): Promise<boolean> {
    const expectedDays = enumerateUtcDays(from, to).length;
    const finalCount = await this.prisma.reportRollupDay.count({
      where: {
        day: { gte: dayDate(from), lte: dayDate(to) },
        final: true,
      },
    });
    return finalCount < expectedDays;
  }

  private async hasAnyRollups(from: string, to: string): Promise<boolean> {
    const count = await this.prisma.reportRollupDay.count({
      where: { day: { gte: dayDate(from), lte: dayDate(to) } },
    });
    return count > 0;
  }

  private async sumSalesTotals(
    from: string,
    to: string,
    sellerId?: string,
    categoryId?: string,
  ): Promise<SalesTotals> {
    if (categoryId) {
      const rows = await this.queryCategoryFilteredSalesDays(from, to, categoryId, sellerId);
      let itemSales = 0n;
      let refunded = 0n;
      let paidParcels = 0n;
      let units = 0n;
      for (const r of rows) {
        itemSales += r.item_sales_minor;
        refunded += r.refunded_item_minor;
        paidParcels += r.paid_parcels;
        units += r.units;
      }
      return {
        grossSalesMinor: itemSales,
        netSalesMinor: itemSales - refunded,
        orders: 0n,
        paidParcels,
        units,
        refundsMinor: refunded,
        commissionMinor: 0n,
        platformNetMinor: 0n,
      };
    }

    if (sellerId) {
      const agg = await this.prisma.dailySellerReport.aggregate({
        where: { sellerId, day: { gte: dayDate(from), lte: dayDate(to) } },
        _sum: {
          grossSalesMinor: true,
          netSalesMinor: true,
          paidParcels: true,
          units: true,
          refundsMinor: true,
          commissionMinor: true,
        },
      });
      return {
        grossSalesMinor: agg._sum.grossSalesMinor ?? 0n,
        netSalesMinor: agg._sum.netSalesMinor ?? 0n,
        orders: 0n,
        paidParcels: BigInt(agg._sum.paidParcels ?? 0),
        units: BigInt(agg._sum.units ?? 0),
        refundsMinor: agg._sum.refundsMinor ?? 0n,
        commissionMinor: agg._sum.commissionMinor ?? 0n,
        platformNetMinor: 0n,
      };
    }

    const agg = await this.prisma.dailyPlatformReport.aggregate({
      where: { day: { gte: dayDate(from), lte: dayDate(to) } },
      _sum: {
        grossSalesMinor: true,
        netSalesMinor: true,
        orders: true,
        paidParcels: true,
        units: true,
        refundsMinor: true,
        commissionMinor: true,
        platformNetMinor: true,
      },
    });
    return {
      grossSalesMinor: agg._sum.grossSalesMinor ?? 0n,
      netSalesMinor: agg._sum.netSalesMinor ?? 0n,
      orders: BigInt(agg._sum.orders ?? 0),
      paidParcels: BigInt(agg._sum.paidParcels ?? 0),
      units: BigInt(agg._sum.units ?? 0),
      refundsMinor: agg._sum.refundsMinor ?? 0n,
      commissionMinor: agg._sum.commissionMinor ?? 0n,
      platformNetMinor: agg._sum.platformNetMinor ?? 0n,
    };
  }

  private async queryCategoryFilteredSalesDays(
    from: string,
    to: string,
    categoryId: string,
    sellerId?: string,
  ): Promise<FilteredSalesSqlRow[]> {
    const sellerFilter = sellerId ? Prisma.sql`AND dp.seller_id = ${sellerId}::uuid` : Prisma.empty;
    return this.prisma.$queryRaw<FilteredSalesSqlRow[]>(Prisma.sql`
      SELECT
        dp.day,
        0::bigint AS paid_parcels,
        SUM(dp.units)::bigint AS units,
        SUM(dp.item_sales_minor)::bigint AS item_sales_minor,
        SUM(dp.refunded_units)::bigint AS refunded_units,
        SUM(dp.refunded_item_minor)::bigint AS refunded_item_minor
      FROM "report"."daily_product" dp
      JOIN "catalog"."category" c ON c.id = dp.category_id
      JOIN "catalog"."category" parent ON parent.id = ${categoryId}::uuid
      WHERE dp.day >= ${dayDate(from)}::date
        AND dp.day <= ${dayDate(to)}::date
        AND c.path <@ parent.path
        ${sellerFilter}
      GROUP BY dp.day
      ORDER BY dp.day ASC
    `);
  }

  async getSales(
    query: AdminSalesReportQuery,
    opts: { canReadFinance: boolean } = { canReadFinance: true },
  ): Promise<AdminSalesReport> {
    const { from, to, granularity, sellerId, categoryId } = query;
    if (sellerId) await this.ensureSellerExists(sellerId);
    if (categoryId) await this.ensureCategoryExists(categoryId);

    const prev = previousRange(from, to);
    const ly = lastYearRange(from, to);
    const [provisional, hasPrev, hasLy] = await Promise.all([
      this.isRangeProvisional(from, to),
      this.hasAnyRollups(prev.from, prev.to),
      this.hasAnyRollups(ly.from, ly.to),
    ]);

    const [prevTotals, lyTotals] = await Promise.all([
      hasPrev
        ? this.sumSalesTotals(prev.from, prev.to, sellerId, categoryId)
        : Promise.resolve(null),
      hasLy ? this.sumSalesTotals(ly.from, ly.to, sellerId, categoryId) : Promise.resolve(null),
    ]);

    const bucketOrder = enumerateBuckets(from, to, granularity);
    const bucketMap = new Map(bucketOrder.map((b) => [b, emptySalesAcc(b)]));
    const curTotals: SalesTotals = {
      grossSalesMinor: 0n,
      netSalesMinor: 0n,
      orders: 0n,
      paidParcels: 0n,
      units: 0n,
      refundsMinor: 0n,
      commissionMinor: 0n,
      platformNetMinor: 0n,
    };

    if (categoryId) {
      const rows = await this.queryCategoryFilteredSalesDays(from, to, categoryId, sellerId);
      for (const r of rows) {
        const bKey = bucketKeyForDay(formatUtcDay(r.day), granularity);
        const acc = bucketMap.get(bKey);
        if (!acc) continue;
        acc.paidParcels += Number(r.paid_parcels);
        acc.units += Number(r.units);
        acc.itemSalesMinor += r.item_sales_minor;
        acc.grossSalesMinor += r.item_sales_minor;
        acc.refundedUnits += Number(r.refunded_units);
        acc.refundsMinor += r.refunded_item_minor;
        acc.refundedWithoutTaxMinor += r.refunded_item_minor;
        acc.netSalesMinor += r.item_sales_minor - r.refunded_item_minor;

        curTotals.grossSalesMinor += r.item_sales_minor;
        curTotals.netSalesMinor += r.item_sales_minor - r.refunded_item_minor;
        curTotals.paidParcels += r.paid_parcels;
        curTotals.units += r.units;
        curTotals.refundsMinor += r.refunded_item_minor;
      }
    } else if (sellerId) {
      const rows = await this.prisma.dailySellerReport.findMany({
        where: { sellerId, day: { gte: dayDate(from), lte: dayDate(to) } },
        orderBy: { day: 'asc' },
      });
      for (const r of rows) {
        const bKey = bucketKeyForDay(formatUtcDay(r.day), granularity);
        const acc = bucketMap.get(bKey);
        if (!acc) continue;
        acc.paidParcels += r.paidParcels;
        acc.units += r.units;
        acc.placedParcels += r.placedParcels;
        acc.itemSalesMinor += r.itemSalesMinor;
        acc.shippingChargedMinor += r.shippingChargedMinor;
        acc.grossSalesMinor += r.grossSalesMinor;
        acc.sellerDiscountMinor += r.sellerDiscountMinor;
        acc.platformDiscountMinor += r.platformDiscountMinor;
        acc.taxCollectedMinor += r.taxCollectedMinor;
        acc.buyerPaidMinor += r.buyerPaidMinor;
        acc.commissionMinor += r.commissionMinor;
        acc.refundsCount += r.refundsCount;
        acc.refundsMinor += r.refundsMinor;
        acc.refundedWithoutTaxMinor += r.refundedWithoutTaxMinor;
        acc.refundedTaxMinor += r.refundedTaxMinor;
        acc.refundedUnits += r.refundedUnits;
        acc.netSalesMinor += r.netSalesMinor;
        acc.cancelledBuyer += r.cancelledBuyer;
        acc.cancelledSeller += r.cancelledSeller;
        acc.cancelledAdmin += r.cancelledAdmin;
        acc.cancelledSystem += r.cancelledSystem;

        curTotals.grossSalesMinor += r.grossSalesMinor;
        curTotals.netSalesMinor += r.netSalesMinor;
        curTotals.paidParcels += BigInt(r.paidParcels);
        curTotals.units += BigInt(r.units);
        curTotals.refundsMinor += r.refundsMinor;
        curTotals.commissionMinor += r.commissionMinor;
      }
    } else {
      const rows = await this.prisma.dailyPlatformReport.findMany({
        where: { day: { gte: dayDate(from), lte: dayDate(to) } },
        orderBy: { day: 'asc' },
      });
      for (const r of rows) {
        const bKey = bucketKeyForDay(formatUtcDay(r.day), granularity);
        const acc = bucketMap.get(bKey);
        if (!acc) continue;
        acc.orders += r.orders;
        acc.placedOrders += r.placedOrders;
        acc.paidParcels += r.paidParcels;
        acc.units += r.units;
        acc.placedParcels += r.placedParcels;
        acc.itemSalesMinor += r.itemSalesMinor;
        acc.shippingChargedMinor += r.shippingChargedMinor;
        acc.grossSalesMinor += r.grossSalesMinor;
        acc.sellerDiscountMinor += r.sellerDiscountMinor;
        acc.platformDiscountMinor += r.platformDiscountMinor;
        acc.taxCollectedMinor += r.taxCollectedMinor;
        acc.buyerPaidMinor += r.buyerPaidMinor;
        acc.commissionMinor += r.commissionMinor;
        acc.refundsCount += r.refundsCount;
        acc.refundsMinor += r.refundsMinor;
        acc.refundedWithoutTaxMinor += r.refundedWithoutTaxMinor;
        acc.refundedTaxMinor += r.refundedTaxMinor;
        acc.refundedUnits += r.refundedUnits;
        acc.netSalesMinor += r.netSalesMinor;
        acc.cardFeesMinor += r.cardFeesMinor;
        acc.chargebackOpenedCount += r.chargebackOpenedCount;
        acc.chargebackOpenedMinor += r.chargebackOpenedMinor;
        acc.chargebackFeeMinor += r.chargebackFeeMinor;
        acc.chargebackLostCount += r.chargebackLostCount;
        acc.chargebackLostMinor += r.chargebackLostMinor;
        acc.payoutsSentMinor += r.payoutsSentMinor;
        acc.platformNetMinor += r.platformNetMinor;
        acc.cancelledBuyer += r.cancelledBuyer;
        acc.cancelledSeller += r.cancelledSeller;
        acc.cancelledAdmin += r.cancelledAdmin;
        acc.cancelledSystem += r.cancelledSystem;

        curTotals.grossSalesMinor += r.grossSalesMinor;
        curTotals.netSalesMinor += r.netSalesMinor;
        curTotals.orders += BigInt(r.orders);
        curTotals.paidParcels += BigInt(r.paidParcels);
        curTotals.units += BigInt(r.units);
        curTotals.refundsMinor += r.refundsMinor;
        curTotals.commissionMinor += r.commissionMinor;
        curTotals.platformNetMinor += r.platformNetMinor;
      }
    }

    const isCategory = Boolean(categoryId);
    const isSeller = Boolean(sellerId) && !isCategory;
    const includeFinance = opts.canReadFinance;

    const series: AdminSalesPoint[] = bucketOrder.map((b) => {
      const acc = bucketMap.get(b)!;
      if (isCategory) {
        return {
          bucket: acc.bucket,
          units: acc.units,
          itemSalesMinor: acc.itemSalesMinor.toString(),
          refundedUnits: acc.refundedUnits,
          refundedItemMinor: acc.refundsMinor.toString(),
          netItemSalesMinor: acc.netSalesMinor.toString(),
        };
      }

      const financeFields = includeFinance
        ? {
            platformDiscountMinor: acc.platformDiscountMinor.toString(),
            taxCollectedMinor: acc.taxCollectedMinor.toString(),
            commissionMinor: acc.commissionMinor.toString(),
            refundedTaxMinor: acc.refundedTaxMinor.toString(),
            ...(isSeller
              ? {}
              : {
                  cardFeesMinor: acc.cardFeesMinor.toString(),
                  chargebackOpenedCount: acc.chargebackOpenedCount,
                  chargebackOpenedMinor: acc.chargebackOpenedMinor.toString(),
                  chargebackFeeMinor: acc.chargebackFeeMinor.toString(),
                  chargebackLostCount: acc.chargebackLostCount,
                  chargebackLostMinor: acc.chargebackLostMinor.toString(),
                  payoutsSentMinor: acc.payoutsSentMinor.toString(),
                  platformNetMinor: acc.platformNetMinor.toString(),
                }),
          }
        : {};

      if (isSeller) {
        return {
          bucket: acc.bucket,
          paidParcels: acc.paidParcels,
          units: acc.units,
          placedParcels: acc.placedParcels,
          itemSalesMinor: acc.itemSalesMinor.toString(),
          shippingChargedMinor: acc.shippingChargedMinor.toString(),
          grossSalesMinor: acc.grossSalesMinor.toString(),
          sellerDiscountMinor: acc.sellerDiscountMinor.toString(),
          buyerPaidMinor: acc.buyerPaidMinor.toString(),
          refundsCount: acc.refundsCount,
          refundsMinor: acc.refundsMinor.toString(),
          refundedWithoutTaxMinor: acc.refundedWithoutTaxMinor.toString(),
          refundedUnits: acc.refundedUnits,
          netSalesMinor: acc.netSalesMinor.toString(),
          cancelledBuyer: acc.cancelledBuyer,
          cancelledSeller: acc.cancelledSeller,
          cancelledAdmin: acc.cancelledAdmin,
          cancelledSystem: acc.cancelledSystem,
          ...financeFields,
        };
      }

      const avgOrderMinor =
        acc.orders > 0 ? (acc.grossSalesMinor / BigInt(acc.orders)).toString() : null;
      return {
        bucket: acc.bucket,
        orders: acc.orders,
        placedOrders: acc.placedOrders,
        paidParcels: acc.paidParcels,
        units: acc.units,
        placedParcels: acc.placedParcels,
        itemSalesMinor: acc.itemSalesMinor.toString(),
        shippingChargedMinor: acc.shippingChargedMinor.toString(),
        grossSalesMinor: acc.grossSalesMinor.toString(),
        sellerDiscountMinor: acc.sellerDiscountMinor.toString(),
        buyerPaidMinor: acc.buyerPaidMinor.toString(),
        refundsCount: acc.refundsCount,
        refundsMinor: acc.refundsMinor.toString(),
        refundedWithoutTaxMinor: acc.refundedWithoutTaxMinor.toString(),
        refundedUnits: acc.refundedUnits,
        netSalesMinor: acc.netSalesMinor.toString(),
        avgOrderMinor,
        cancelledBuyer: acc.cancelledBuyer,
        cancelledSeller: acc.cancelledSeller,
        cancelledAdmin: acc.cancelledAdmin,
        cancelledSystem: acc.cancelledSystem,
        ...financeFields,
      };
    });

    let tiles: ReportTile[];
    if (isCategory) {
      tiles = [
        moneyTile(
          'itemSales',
          curTotals.grossSalesMinor,
          prevTotals?.grossSalesMinor ?? null,
          lyTotals?.grossSalesMinor ?? null,
        ),
        countTile('units', curTotals.units, prevTotals?.units ?? null, lyTotals?.units ?? null),
        moneyTile(
          'refundedItem',
          curTotals.refundsMinor,
          prevTotals?.refundsMinor ?? null,
          lyTotals?.refundsMinor ?? null,
        ),
        moneyTile(
          'netItemSales',
          curTotals.netSalesMinor,
          prevTotals?.netSalesMinor ?? null,
          lyTotals?.netSalesMinor ?? null,
        ),
      ];
    } else if (isSeller) {
      tiles = [
        moneyTile(
          'grossSales',
          curTotals.grossSalesMinor,
          prevTotals?.grossSalesMinor ?? null,
          lyTotals?.grossSalesMinor ?? null,
        ),
        countTile(
          'paidParcels',
          curTotals.paidParcels,
          prevTotals?.paidParcels ?? null,
          lyTotals?.paidParcels ?? null,
        ),
        countTile('units', curTotals.units, prevTotals?.units ?? null, lyTotals?.units ?? null),
        moneyTile(
          'netSales',
          curTotals.netSalesMinor,
          prevTotals?.netSalesMinor ?? null,
          lyTotals?.netSalesMinor ?? null,
        ),
        moneyTile(
          'refunds',
          curTotals.refundsMinor,
          prevTotals?.refundsMinor ?? null,
          lyTotals?.refundsMinor ?? null,
        ),
        ...(includeFinance
          ? [
              moneyTile(
                'commission',
                curTotals.commissionMinor,
                prevTotals?.commissionMinor ?? null,
                lyTotals?.commissionMinor ?? null,
              ),
            ]
          : []),
      ];
    } else {
      const curAvg = curTotals.orders > 0n ? curTotals.grossSalesMinor / curTotals.orders : null;
      const prevAvg =
        prevTotals && prevTotals.orders > 0n
          ? prevTotals.grossSalesMinor / prevTotals.orders
          : null;
      const lyAvg =
        lyTotals && lyTotals.orders > 0n ? lyTotals.grossSalesMinor / lyTotals.orders : null;
      tiles = [
        moneyTile(
          'grossSales',
          curTotals.grossSalesMinor,
          prevTotals?.grossSalesMinor ?? null,
          lyTotals?.grossSalesMinor ?? null,
        ),
        countTile('orders', curTotals.orders, prevTotals?.orders ?? null, lyTotals?.orders ?? null),
        countTile(
          'paidParcels',
          curTotals.paidParcels,
          prevTotals?.paidParcels ?? null,
          lyTotals?.paidParcels ?? null,
        ),
        countTile('units', curTotals.units, prevTotals?.units ?? null, lyTotals?.units ?? null),
        moneyTile(
          'netSales',
          curTotals.netSalesMinor,
          prevTotals?.netSalesMinor ?? null,
          lyTotals?.netSalesMinor ?? null,
        ),
        moneyTile(
          'refunds',
          curTotals.refundsMinor,
          prevTotals?.refundsMinor ?? null,
          lyTotals?.refundsMinor ?? null,
        ),
        moneyTile('avgOrder', curAvg, prevAvg, lyAvg),
        ...(includeFinance
          ? [
              moneyTile(
                'commission',
                curTotals.commissionMinor,
                prevTotals?.commissionMinor ?? null,
                lyTotals?.commissionMinor ?? null,
              ),
              moneyTile(
                'platformNet',
                curTotals.platformNetMinor,
                prevTotals?.platformNetMinor ?? null,
                lyTotals?.platformNetMinor ?? null,
              ),
            ]
          : []),
      ];
    }

    return { tiles, series, meta: buildMeta(from, to, granularity, provisional) };
  }

  async getSellers(
    query: AdminListReportQuery,
    opts: { canReadFinance: boolean } = { canReadFinance: true },
  ): Promise<AdminSellersReport> {
    const { from, to, granularity, limit, cursor } = query;
    const decoded = cursor ? decodeMoneyCursor(cursor) : null;
    const provisional = await this.isRangeProvisional(from, to);

    const havingClause = decoded
      ? Prisma.sql`HAVING (
          SUM(ds.gross_sales_minor) < ${decoded.amountMinor}::bigint
          OR (SUM(ds.gross_sales_minor) = ${decoded.amountMinor}::bigint AND SUM(ds.units) < ${decoded.units})
          OR (SUM(ds.gross_sales_minor) = ${decoded.amountMinor}::bigint AND SUM(ds.units) = ${decoded.units} AND s.id > ${decoded.id}::uuid)
        )`
      : Prisma.empty;

    const rawRows = await this.prisma.$queryRaw<SellerSqlRow[]>(Prisma.sql`
      SELECT
        s.id AS seller_id,
        COALESCE(NULLIF(sh.display_name, ''), s.legal_name) AS shop_name,
        SUM(ds.paid_parcels)::bigint AS paid_parcels,
        SUM(ds.units)::bigint AS units,
        SUM(ds.gross_sales_minor)::bigint AS gross_sales_minor,
        SUM(ds.seller_discount_minor)::bigint AS seller_discount_minor,
        SUM(ds.refunds_minor)::bigint AS refunds_minor,
        SUM(ds.net_sales_minor)::bigint AS net_sales_minor,
        SUM(ds.commission_minor)::bigint AS commission_minor
      FROM "report"."daily_seller" ds
      JOIN "seller"."seller" s ON s.id = ds.seller_id
      LEFT JOIN "seller"."shop" sh ON sh.seller_id = s.id
      WHERE ds.day >= ${dayDate(from)}::date
        AND ds.day <= ${dayDate(to)}::date
      GROUP BY s.id, COALESCE(NULLIF(sh.display_name, ''), s.legal_name)
      ${havingClause}
      ORDER BY SUM(ds.gross_sales_minor) DESC, SUM(ds.units) DESC, s.id ASC
      LIMIT ${limit + 1}
    `);

    const hasMore = rawRows.length > limit;
    const page = hasMore ? rawRows.slice(0, limit) : rawRows;
    const rows: AdminSellerRow[] = page.map((r) => ({
      sellerId: r.seller_id,
      shopName: r.shop_name,
      paidParcels: Number(r.paid_parcels),
      units: Number(r.units),
      grossSalesMinor: r.gross_sales_minor.toString(),
      sellerDiscountMinor: r.seller_discount_minor.toString(),
      refundsMinor: r.refunds_minor.toString(),
      netSalesMinor: r.net_sales_minor.toString(),
      ...(opts.canReadFinance ? { commissionMinor: r.commission_minor.toString() } : {}),
    }));
    const last = rows[rows.length - 1];
    const nextCursor =
      hasMore && last ? encodeMoneyCursor(last.grossSalesMinor, last.units, last.sellerId) : null;

    return { rows, nextCursor, meta: buildMeta(from, to, granularity, provisional) };
  }

  async getCategories(query: AdminListReportQuery): Promise<AdminCategoriesReport> {
    const { from, to, granularity, parentId, limit, cursor } = query;
    if (parentId) await this.ensureCategoryExists(parentId);
    const decoded = cursor ? decodeMoneyCursor(cursor) : null;
    const provisional = await this.isRangeProvisional(from, to);

    const parentFilter = parentId
      ? Prisma.sql`cat.parent_id = ${parentId}::uuid`
      : Prisma.sql`cat.parent_id IS NULL`;

    const cursorCondition = decoded
      ? Prisma.sql`AND (
          item_sales_minor < ${decoded.amountMinor}::bigint
          OR (item_sales_minor = ${decoded.amountMinor}::bigint AND units < ${decoded.units})
          OR (item_sales_minor = ${decoded.amountMinor}::bigint AND units = ${decoded.units} AND category_id > ${decoded.id}::uuid)
        )`
      : Prisma.empty;

    const rawRows = await this.prisma.$queryRaw<CategorySqlRow[]>(Prisma.sql`
      WITH agg AS (
        SELECT
          cat.id AS category_id,
          cat.name_i18n->>'en' AS name_en,
          EXISTS (SELECT 1 FROM "catalog"."category" gc WHERE gc.parent_id = cat.id) AS has_children,
          COALESCE(SUM(dp.units), 0)::bigint AS units,
          COALESCE(SUM(dp.item_sales_minor), 0)::bigint AS item_sales_minor,
          COALESCE(SUM(dp.refunded_units), 0)::bigint AS refunded_units,
          COALESCE(SUM(dp.refunded_item_minor), 0)::bigint AS refunded_item_minor
        FROM "catalog"."category" cat
        JOIN "catalog"."category" child ON child.path <@ cat.path
        JOIN "report"."daily_product" dp ON dp.category_id = child.id
          AND dp.day >= ${dayDate(from)}::date
          AND dp.day <= ${dayDate(to)}::date
        WHERE ${parentFilter}
        GROUP BY cat.id, cat.name_i18n
        HAVING COALESCE(SUM(dp.units), 0) > 0
          OR COALESCE(SUM(dp.refunded_units), 0) > 0
          OR COALESCE(SUM(dp.item_sales_minor), 0) > 0
          OR COALESCE(SUM(dp.refunded_item_minor), 0) > 0
      )
      SELECT *
      FROM agg
      WHERE TRUE ${cursorCondition}
      ORDER BY item_sales_minor DESC, units DESC, category_id ASC
      LIMIT ${limit + 1}
    `);

    const hasMore = rawRows.length > limit;
    const page = hasMore ? rawRows.slice(0, limit) : rawRows;
    const rows: AdminCategoryRow[] = page.map((r) => ({
      categoryId: r.category_id,
      name: r.name_en ?? 'Category',
      hasChildren: r.has_children,
      units: Number(r.units),
      itemSalesMinor: r.item_sales_minor.toString(),
      refundedUnits: Number(r.refunded_units),
      refundedItemMinor: r.refunded_item_minor.toString(),
      netItemSalesMinor: (r.item_sales_minor - r.refunded_item_minor).toString(),
    }));
    const last = rows[rows.length - 1];
    const nextCursor =
      hasMore && last ? encodeMoneyCursor(last.itemSalesMinor, last.units, last.categoryId) : null;

    return { rows, nextCursor, meta: buildMeta(from, to, granularity, provisional) };
  }

  async getProducts(query: AdminListReportQuery): Promise<AdminProductsReport> {
    const { from, to, granularity, sellerId, categoryId, limit, cursor } = query;
    if (sellerId) await this.ensureSellerExists(sellerId);
    if (categoryId) await this.ensureCategoryExists(categoryId);
    const decoded = cursor ? decodeMoneyCursor(cursor) : null;
    const provisional = await this.isRangeProvisional(from, to);

    const sellerFilter = sellerId ? Prisma.sql`AND dp.seller_id = ${sellerId}::uuid` : Prisma.empty;
    const categoryJoin = categoryId
      ? Prisma.sql`
          JOIN "catalog"."category" cat ON cat.id = dp.category_id
          JOIN "catalog"."category" parent_cat ON parent_cat.id = ${categoryId}::uuid AND cat.path <@ parent_cat.path
        `
      : Prisma.empty;
    const havingClause = decoded
      ? Prisma.sql`HAVING (
          SUM(dp.item_sales_minor) < ${decoded.amountMinor}::bigint
          OR (SUM(dp.item_sales_minor) = ${decoded.amountMinor}::bigint AND SUM(dp.units) < ${decoded.units})
          OR (SUM(dp.item_sales_minor) = ${decoded.amountMinor}::bigint AND SUM(dp.units) = ${decoded.units} AND dp.variant_id > ${decoded.id}::uuid)
        )`
      : Prisma.empty;

    const rawRows = await this.prisma.$queryRaw<AdminProductSqlRow[]>(Prisma.sql`
      SELECT
        dp.seller_id,
        COALESCE(NULLIF(sh.display_name, ''), s.legal_name) AS shop_name,
        dp.product_id,
        dp.variant_id,
        dp.category_id,
        p.title_i18n->>'en' AS title_en,
        v.sku_code,
        SUM(dp.units)::bigint AS units,
        SUM(dp.item_sales_minor)::bigint AS item_sales_minor,
        SUM(dp.refunded_units)::bigint AS refunded_units,
        SUM(dp.refunded_item_minor)::bigint AS refunded_item_minor
      FROM "report"."daily_product" dp
      JOIN "seller"."seller" s ON s.id = dp.seller_id
      LEFT JOIN "seller"."shop" sh ON sh.seller_id = s.id
      LEFT JOIN "catalog"."product" p ON p.id = dp.product_id
      LEFT JOIN "catalog"."variant" v ON v.id = dp.variant_id
      ${categoryJoin}
      WHERE dp.day >= ${dayDate(from)}::date
        AND dp.day <= ${dayDate(to)}::date
        ${sellerFilter}
      GROUP BY dp.seller_id, COALESCE(NULLIF(sh.display_name, ''), s.legal_name),
        dp.product_id, dp.variant_id, dp.category_id, p.title_i18n, v.sku_code
      ${havingClause}
      ORDER BY SUM(dp.item_sales_minor) DESC, SUM(dp.units) DESC, dp.variant_id ASC
      LIMIT ${limit + 1}
    `);

    const hasMore = rawRows.length > limit;
    const page = hasMore ? rawRows.slice(0, limit) : rawRows;
    const rows: AdminProductRow[] = page.map((r) => ({
      sellerId: r.seller_id,
      shopName: r.shop_name,
      productId: r.product_id,
      variantId: r.variant_id,
      categoryId: r.category_id,
      title: r.title_en ?? 'Product',
      sku: r.sku_code ?? '',
      units: Number(r.units),
      itemSalesMinor: r.item_sales_minor.toString(),
      refundedUnits: Number(r.refunded_units),
      refundedItemMinor: r.refunded_item_minor.toString(),
      netItemSalesMinor: (r.item_sales_minor - r.refunded_item_minor).toString(),
    }));
    const last = rows[rows.length - 1];
    const nextCursor =
      hasMore && last ? encodeMoneyCursor(last.itemSalesMinor, last.units, last.variantId) : null;

    return { rows, nextCursor, meta: buildMeta(from, to, granularity, provisional) };
  }

  private async sumOpsTotals(from: string, to: string): Promise<OpsTotals> {
    const agg = await this.prisma.dailyOpsReport.aggregate({
      where: { day: { gte: dayDate(from), lte: dayDate(to) } },
      _sum: {
        sellersApplied: true,
        sellersApproved: true,
        kycReviewed: true,
        disputesOpened: true,
        disputesResolved: true,
        fraudReportsOpened: true,
        reviewsHidden: true,
        parcelsFlaggedLate: true,
      },
    });
    return {
      sellersApplied: BigInt(agg._sum.sellersApplied ?? 0),
      sellersApproved: BigInt(agg._sum.sellersApproved ?? 0),
      kycReviewed: BigInt(agg._sum.kycReviewed ?? 0),
      disputesOpened: BigInt(agg._sum.disputesOpened ?? 0),
      disputesResolved: BigInt(agg._sum.disputesResolved ?? 0),
      fraudReportsOpened: BigInt(agg._sum.fraudReportsOpened ?? 0),
      reviewsHidden: BigInt(agg._sum.reviewsHidden ?? 0),
      parcelsFlaggedLate: BigInt(agg._sum.parcelsFlaggedLate ?? 0),
    };
  }

  async getOperations(query: ReportRangeQuery): Promise<AdminOperationsReport> {
    const { from, to, granularity } = query;
    const prev = previousRange(from, to);
    const ly = lastYearRange(from, to);
    const now = new Date();

    const [
      rows,
      provisional,
      hasPrev,
      hasLy,
      kycPending,
      proposalsPending,
      fraudReportsOpen,
      disputesOpen,
      parcelsLate,
    ] = await Promise.all([
      this.prisma.dailyOpsReport.findMany({
        where: { day: { gte: dayDate(from), lte: dayDate(to) } },
        orderBy: { day: 'asc' },
      }),
      this.isRangeProvisional(from, to),
      this.hasAnyRollups(prev.from, prev.to),
      this.hasAnyRollups(ly.from, ly.to),
      this.prisma.kycDocument.count({ where: { status: 'pending' } }),
      this.prisma.productShadowDraft.count({ where: { status: 'pending_review' } }),
      this.prisma.misinformationReport.count({ where: { status: 'pending' } }),
      this.prisma.disputeCase.count({
        where: { status: { in: ['opened', 'seller_response_pending', 'under_review'] } },
      }),
      this.prisma.subOrder.count({
        where: {
          status: { in: ['pending', 'confirmed', 'packed'] },
          shipBy: { lt: now },
        },
      }),
    ]);

    const [prevTotals, lyTotals] = await Promise.all([
      hasPrev ? this.sumOpsTotals(prev.from, prev.to) : Promise.resolve(null),
      hasLy ? this.sumOpsTotals(ly.from, ly.to) : Promise.resolve(null),
    ]);

    const bucketOrder = enumerateBuckets(from, to, granularity);
    const bucketMap = new Map(bucketOrder.map((b) => [b, emptyOpsAcc(b)]));
    const curTotals: OpsTotals = {
      sellersApplied: 0n,
      sellersApproved: 0n,
      kycReviewed: 0n,
      disputesOpened: 0n,
      disputesResolved: 0n,
      fraudReportsOpened: 0n,
      reviewsHidden: 0n,
      parcelsFlaggedLate: 0n,
    };

    for (const r of rows) {
      const bKey = bucketKeyForDay(formatUtcDay(r.day), granularity);
      const acc = bucketMap.get(bKey);
      if (!acc) continue;
      acc.sellersApplied += r.sellersApplied;
      acc.sellersApproved += r.sellersApproved;
      acc.sellerApprovalHours += Number(r.sellerApprovalHours);
      acc.kycReviewed += r.kycReviewed;
      acc.kycReviewHours += Number(r.kycReviewHours);
      acc.disputesOpened += r.disputesOpened;
      acc.disputesResolved += r.disputesResolved;
      acc.disputeResolveHours += Number(r.disputeResolveHours);
      acc.fraudReportsOpened += r.fraudReportsOpened;
      acc.fraudReportsResolved += r.fraudReportsResolved;
      acc.reviewsHidden += r.reviewsHidden;
      acc.parcelsFlaggedLate += r.parcelsFlaggedLate;

      curTotals.sellersApplied += BigInt(r.sellersApplied);
      curTotals.sellersApproved += BigInt(r.sellersApproved);
      curTotals.kycReviewed += BigInt(r.kycReviewed);
      curTotals.disputesOpened += BigInt(r.disputesOpened);
      curTotals.disputesResolved += BigInt(r.disputesResolved);
      curTotals.fraudReportsOpened += BigInt(r.fraudReportsOpened);
      curTotals.reviewsHidden += BigInt(r.reviewsHidden);
      curTotals.parcelsFlaggedLate += BigInt(r.parcelsFlaggedLate);
    }

    const series: AdminOpsPoint[] = bucketOrder.map((b) => bucketMap.get(b)!);
    const tiles: ReportTile[] = [
      countTile(
        'sellersApplied',
        curTotals.sellersApplied,
        prevTotals?.sellersApplied ?? null,
        lyTotals?.sellersApplied ?? null,
      ),
      countTile(
        'sellersApproved',
        curTotals.sellersApproved,
        prevTotals?.sellersApproved ?? null,
        lyTotals?.sellersApproved ?? null,
      ),
      countTile(
        'kycReviewed',
        curTotals.kycReviewed,
        prevTotals?.kycReviewed ?? null,
        lyTotals?.kycReviewed ?? null,
      ),
      countTile(
        'disputesOpened',
        curTotals.disputesOpened,
        prevTotals?.disputesOpened ?? null,
        lyTotals?.disputesOpened ?? null,
      ),
      countTile(
        'disputesResolved',
        curTotals.disputesResolved,
        prevTotals?.disputesResolved ?? null,
        lyTotals?.disputesResolved ?? null,
      ),
      countTile(
        'fraudReportsOpened',
        curTotals.fraudReportsOpened,
        prevTotals?.fraudReportsOpened ?? null,
        lyTotals?.fraudReportsOpened ?? null,
      ),
      countTile(
        'reviewsHidden',
        curTotals.reviewsHidden,
        prevTotals?.reviewsHidden ?? null,
        lyTotals?.reviewsHidden ?? null,
      ),
      countTile(
        'parcelsFlaggedLate',
        curTotals.parcelsFlaggedLate,
        prevTotals?.parcelsFlaggedLate ?? null,
        lyTotals?.parcelsFlaggedLate ?? null,
      ),
    ];

    return {
      tiles,
      series,
      rightNow: {
        kycPending,
        proposalsPending,
        fraudReportsOpen,
        disputesOpen,
        parcelsLate,
      },
      meta: buildMeta(from, to, granularity, provisional),
    };
  }

  private async sumMoneyTotals(from: string, to: string): Promise<MoneyTotals> {
    const agg = await this.prisma.dailyPlatformReport.aggregate({
      where: { day: { gte: dayDate(from), lte: dayDate(to) } },
      _sum: {
        commissionMinor: true,
        platformDiscountMinor: true,
        cardFeesMinor: true,
        chargebackLostMinor: true,
        chargebackFeeMinor: true,
        taxCollectedMinor: true,
        refundedTaxMinor: true,
        payoutsSentMinor: true,
        platformNetMinor: true,
      },
    });
    return {
      commissionMinor: agg._sum.commissionMinor ?? 0n,
      platformDiscountMinor: agg._sum.platformDiscountMinor ?? 0n,
      cardFeesMinor: agg._sum.cardFeesMinor ?? 0n,
      chargebackLossesMinor: agg._sum.chargebackLostMinor ?? 0n,
      chargebackFeesMinor: agg._sum.chargebackFeeMinor ?? 0n,
      taxCollectedMinor: agg._sum.taxCollectedMinor ?? 0n,
      taxRefundedMinor: agg._sum.refundedTaxMinor ?? 0n,
      payoutsSentMinor: agg._sum.payoutsSentMinor ?? 0n,
      platformNetMinor: agg._sum.platformNetMinor ?? 0n,
    };
  }

  async getMoney(query: ReportRangeQuery): Promise<AdminMoneyReport> {
    const { from, to, granularity } = query;
    const prev = previousRange(from, to);
    const ly = lastYearRange(from, to);

    const [rows, provisional, hasPrev, hasLy] = await Promise.all([
      this.prisma.dailyPlatformReport.findMany({
        where: { day: { gte: dayDate(from), lte: dayDate(to) } },
        orderBy: { day: 'asc' },
      }),
      this.isRangeProvisional(from, to),
      this.hasAnyRollups(prev.from, prev.to),
      this.hasAnyRollups(ly.from, ly.to),
    ]);

    const [prevTotals, lyTotals] = await Promise.all([
      hasPrev ? this.sumMoneyTotals(prev.from, prev.to) : Promise.resolve(null),
      hasLy ? this.sumMoneyTotals(ly.from, ly.to) : Promise.resolve(null),
    ]);

    const bucketOrder = enumerateBuckets(from, to, granularity);
    const bucketMap = new Map(bucketOrder.map((b) => [b, emptyMoneyAcc(b)]));
    const curTotals: MoneyTotals = {
      commissionMinor: 0n,
      platformDiscountMinor: 0n,
      cardFeesMinor: 0n,
      chargebackLossesMinor: 0n,
      chargebackFeesMinor: 0n,
      taxCollectedMinor: 0n,
      taxRefundedMinor: 0n,
      payoutsSentMinor: 0n,
      platformNetMinor: 0n,
    };

    for (const r of rows) {
      const bKey = bucketKeyForDay(formatUtcDay(r.day), granularity);
      const acc = bucketMap.get(bKey);
      if (!acc) continue;
      acc.commissionMinor += r.commissionMinor;
      acc.platformDiscountMinor += r.platformDiscountMinor;
      acc.cardFeesMinor += r.cardFeesMinor;
      acc.chargebackLossesMinor += r.chargebackLostMinor;
      acc.chargebackFeesMinor += r.chargebackFeeMinor;
      acc.taxCollectedMinor += r.taxCollectedMinor;
      acc.taxRefundedMinor += r.refundedTaxMinor;
      acc.payoutsSentMinor += r.payoutsSentMinor;
      acc.platformNetMinor += r.platformNetMinor;

      curTotals.commissionMinor += r.commissionMinor;
      curTotals.platformDiscountMinor += r.platformDiscountMinor;
      curTotals.cardFeesMinor += r.cardFeesMinor;
      curTotals.chargebackLossesMinor += r.chargebackLostMinor;
      curTotals.chargebackFeesMinor += r.chargebackFeeMinor;
      curTotals.taxCollectedMinor += r.taxCollectedMinor;
      curTotals.taxRefundedMinor += r.refundedTaxMinor;
      curTotals.payoutsSentMinor += r.payoutsSentMinor;
      curTotals.platformNetMinor += r.platformNetMinor;
    }

    const series: AdminMoneyPoint[] = bucketOrder.map((b) => {
      const acc = bucketMap.get(b)!;
      return {
        bucket: acc.bucket,
        commissionMinor: acc.commissionMinor.toString(),
        platformDiscountMinor: acc.platformDiscountMinor.toString(),
        cardFeesMinor: acc.cardFeesMinor.toString(),
        chargebackLossesMinor: acc.chargebackLossesMinor.toString(),
        chargebackFeesMinor: acc.chargebackFeesMinor.toString(),
        taxCollectedMinor: acc.taxCollectedMinor.toString(),
        taxRefundedMinor: acc.taxRefundedMinor.toString(),
        payoutsSentMinor: acc.payoutsSentMinor.toString(),
        platformNetMinor: acc.platformNetMinor.toString(),
      };
    });

    const tiles: ReportTile[] = [
      moneyTile(
        'commission',
        curTotals.commissionMinor,
        prevTotals?.commissionMinor ?? null,
        lyTotals?.commissionMinor ?? null,
      ),
      moneyTile(
        'platformDiscount',
        curTotals.platformDiscountMinor,
        prevTotals?.platformDiscountMinor ?? null,
        lyTotals?.platformDiscountMinor ?? null,
      ),
      moneyTile(
        'cardFees',
        curTotals.cardFeesMinor,
        prevTotals?.cardFeesMinor ?? null,
        lyTotals?.cardFeesMinor ?? null,
      ),
      moneyTile(
        'chargebackLosses',
        curTotals.chargebackLossesMinor,
        prevTotals?.chargebackLossesMinor ?? null,
        lyTotals?.chargebackLossesMinor ?? null,
      ),
      moneyTile(
        'chargebackFees',
        curTotals.chargebackFeesMinor,
        prevTotals?.chargebackFeesMinor ?? null,
        lyTotals?.chargebackFeesMinor ?? null,
      ),
      moneyTile(
        'taxCollected',
        curTotals.taxCollectedMinor,
        prevTotals?.taxCollectedMinor ?? null,
        lyTotals?.taxCollectedMinor ?? null,
      ),
      moneyTile(
        'taxRefunded',
        curTotals.taxRefundedMinor,
        prevTotals?.taxRefundedMinor ?? null,
        lyTotals?.taxRefundedMinor ?? null,
      ),
      moneyTile(
        'payoutsSent',
        curTotals.payoutsSentMinor,
        prevTotals?.payoutsSentMinor ?? null,
        lyTotals?.payoutsSentMinor ?? null,
      ),
      moneyTile(
        'platformNet',
        curTotals.platformNetMinor,
        prevTotals?.platformNetMinor ?? null,
        lyTotals?.platformNetMinor ?? null,
      ),
    ];

    return { tiles, series, meta: buildMeta(from, to, granularity, provisional) };
  }

  async streamSalesCsv(
    query: AdminSalesReportQuery,
    opts: { canReadFinance: boolean },
    write: (chunk: string) => void,
  ): Promise<void> {
    const report = await this.getSales(query, opts);
    const isCategory = Boolean(query.categoryId);
    const isSeller = Boolean(query.sellerId) && !isCategory;
    const includeFinance = opts.canReadFinance;

    if (isCategory) {
      write(`${REPORT_CSV_COLUMNS.adminSalesCategory.join(',')}\n`);
      for (const p of report.series) {
        const cols = [
          csvEscape(p.bucket),
          csvEscape(USD),
          csvEscape(p.units),
          csvEscape(usd(p.itemSalesMinor), { numeric: true }),
          csvEscape(p.refundedUnits),
          csvEscape(usd(p.refundedItemMinor ?? '0'), { numeric: true }),
          csvEscape(usd(p.netItemSalesMinor ?? '0'), { numeric: true }),
        ];
        write(`${cols.join(',')}\n`);
      }
      return;
    }

    const header = isSeller
      ? includeFinance
        ? REPORT_CSV_COLUMNS.adminSalesSeller
        : REPORT_CSV_COLUMNS.adminSalesSellerNoFinance
      : includeFinance
        ? REPORT_CSV_COLUMNS.adminSales
        : REPORT_CSV_COLUMNS.adminSalesNoFinance;

    write(`${header.join(',')}\n`);
    for (const p of report.series) {
      const cols: string[] = [csvEscape(p.bucket), csvEscape(USD)];
      if (!isSeller) cols.push(csvEscape(p.orders ?? 0));
      cols.push(csvEscape(p.paidParcels ?? 0), csvEscape(p.units));
      if (!isSeller) cols.push(csvEscape(p.placedOrders ?? 0));
      cols.push(
        csvEscape(p.placedParcels ?? 0),
        csvEscape(usd(p.itemSalesMinor), { numeric: true }),
        csvEscape(usd(p.shippingChargedMinor ?? '0'), { numeric: true }),
        csvEscape(usd(p.grossSalesMinor ?? '0'), { numeric: true }),
        csvEscape(usd(p.sellerDiscountMinor ?? '0'), { numeric: true }),
      );
      if (includeFinance) {
        cols.push(
          csvEscape(usd(p.platformDiscountMinor ?? '0'), { numeric: true }),
          csvEscape(usd(p.taxCollectedMinor ?? '0'), { numeric: true }),
        );
      }
      cols.push(csvEscape(usd(p.buyerPaidMinor ?? '0'), { numeric: true }));
      if (includeFinance) {
        cols.push(csvEscape(usd(p.commissionMinor ?? '0'), { numeric: true }));
      }
      cols.push(
        csvEscape(p.refundsCount ?? 0),
        csvEscape(usd(p.refundsMinor ?? '0'), { numeric: true }),
        csvEscape(usd(p.refundedWithoutTaxMinor ?? '0'), { numeric: true }),
      );
      if (includeFinance) {
        cols.push(csvEscape(usd(p.refundedTaxMinor ?? '0'), { numeric: true }));
      }
      cols.push(csvEscape(usd(p.netSalesMinor ?? '0'), { numeric: true }));
      if (!isSeller) {
        cols.push(
          csvEscape(p.avgOrderMinor ? usd(p.avgOrderMinor) : '', {
            numeric: Boolean(p.avgOrderMinor),
          }),
        );
        if (includeFinance) {
          cols.push(
            csvEscape(usd(p.cardFeesMinor ?? '0'), { numeric: true }),
            csvEscape(p.chargebackOpenedCount ?? 0),
            csvEscape(usd(p.chargebackOpenedMinor ?? '0'), { numeric: true }),
            csvEscape(usd(p.chargebackFeeMinor ?? '0'), { numeric: true }),
            csvEscape(p.chargebackLostCount ?? 0),
            csvEscape(usd(p.chargebackLostMinor ?? '0'), { numeric: true }),
            csvEscape(usd(p.payoutsSentMinor ?? '0'), { numeric: true }),
            csvEscape(usd(p.platformNetMinor ?? '0'), { numeric: true }),
          );
        }
      }
      write(`${cols.join(',')}\n`);
    }
  }

  async streamSellersCsv(
    query: AdminListReportQuery,
    opts: { canReadFinance: boolean },
    write: (chunk: string) => void,
  ): Promise<void> {
    const header = opts.canReadFinance
      ? REPORT_CSV_COLUMNS.adminSellers
      : REPORT_CSV_COLUMNS.adminSellersNoFinance;
    write(`${header.join(',')}\n`);
    let cursor: string | undefined;
    for (;;) {
      const page = await this.getSellers({ ...query, cursor, limit: 100 }, opts);
      for (const r of page.rows) {
        const cols = [
          csvEscape(r.sellerId),
          csvEscape(r.shopName),
          csvEscape(USD),
          csvEscape(r.paidParcels),
          csvEscape(r.units),
          csvEscape(usd(r.grossSalesMinor), { numeric: true }),
          csvEscape(usd(r.sellerDiscountMinor), { numeric: true }),
          csvEscape(usd(r.refundsMinor), { numeric: true }),
          csvEscape(usd(r.netSalesMinor), { numeric: true }),
          ...(opts.canReadFinance
            ? [csvEscape(usd(r.commissionMinor ?? '0'), { numeric: true })]
            : []),
        ];
        write(`${cols.join(',')}\n`);
      }
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
  }

  async streamCategoriesCsv(
    query: AdminListReportQuery,
    write: (chunk: string) => void,
  ): Promise<void> {
    write(`${REPORT_CSV_COLUMNS.adminCategories.join(',')}\n`);
    let cursor: string | undefined;
    for (;;) {
      const page = await this.getCategories({ ...query, cursor, limit: 100 });
      for (const r of page.rows) {
        const cols = [
          csvEscape(r.categoryId),
          csvEscape(r.name),
          csvEscape(USD),
          csvEscape(r.units),
          csvEscape(usd(r.itemSalesMinor), { numeric: true }),
          csvEscape(r.refundedUnits),
          csvEscape(usd(r.refundedItemMinor), { numeric: true }),
          csvEscape(usd(r.netItemSalesMinor), { numeric: true }),
        ];
        write(`${cols.join(',')}\n`);
      }
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
  }

  async streamProductsCsv(
    query: AdminListReportQuery,
    write: (chunk: string) => void,
  ): Promise<void> {
    write(`${REPORT_CSV_COLUMNS.adminProducts.join(',')}\n`);
    let cursor: string | undefined;
    for (;;) {
      const page = await this.getProducts({ ...query, cursor, limit: 100 });
      for (const r of page.rows) {
        const cols = [
          csvEscape(r.sellerId),
          csvEscape(r.shopName),
          csvEscape(r.productId),
          csvEscape(r.variantId),
          csvEscape(r.title),
          csvEscape(r.sku),
          csvEscape(USD),
          csvEscape(r.units),
          csvEscape(usd(r.itemSalesMinor), { numeric: true }),
          csvEscape(r.refundedUnits),
          csvEscape(usd(r.refundedItemMinor), { numeric: true }),
          csvEscape(usd(r.netItemSalesMinor), { numeric: true }),
        ];
        write(`${cols.join(',')}\n`);
      }
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
  }

  async streamOperationsCsv(
    query: ReportRangeQuery,
    write: (chunk: string) => void,
  ): Promise<void> {
    const report = await this.getOperations(query);
    write(`${REPORT_CSV_COLUMNS.adminOperations.join(',')}\n`);
    for (const p of report.series) {
      const cols = [
        csvEscape(p.bucket),
        csvEscape(p.sellersApplied),
        csvEscape(p.sellersApproved),
        csvEscape(p.sellerApprovalHours),
        csvEscape(p.kycReviewed),
        csvEscape(p.kycReviewHours),
        csvEscape(p.disputesOpened),
        csvEscape(p.disputesResolved),
        csvEscape(p.disputeResolveHours),
        csvEscape(p.fraudReportsOpened),
        csvEscape(p.fraudReportsResolved),
        csvEscape(p.reviewsHidden),
        csvEscape(p.parcelsFlaggedLate),
      ];
      write(`${cols.join(',')}\n`);
    }
  }

  async streamMoneyCsv(query: ReportRangeQuery, write: (chunk: string) => void): Promise<void> {
    const report = await this.getMoney(query);
    write(`${REPORT_CSV_COLUMNS.adminMoney.join(',')}\n`);
    for (const p of report.series) {
      const cols = [
        csvEscape(p.bucket),
        csvEscape(USD),
        csvEscape(usd(p.commissionMinor), { numeric: true }),
        csvEscape(usd(p.platformDiscountMinor), { numeric: true }),
        csvEscape(usd(p.cardFeesMinor), { numeric: true }),
        csvEscape(usd(p.chargebackLossesMinor), { numeric: true }),
        csvEscape(usd(p.chargebackFeesMinor), { numeric: true }),
        csvEscape(usd(p.taxCollectedMinor), { numeric: true }),
        csvEscape(usd(p.taxRefundedMinor), { numeric: true }),
        csvEscape(usd(p.payoutsSentMinor), { numeric: true }),
        csvEscape(usd(p.platformNetMinor), { numeric: true }),
      ];
      write(`${cols.join(',')}\n`);
    }
  }
}

import { Injectable } from '@nestjs/common';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import {
  REPORT_CSV_COLUMNS,
  type ReportGranularity,
  type ReportRangeQuery,
  type ReportTile,
  type SellerMoneyPoint,
  type SellerMoneyReport,
  type SellerProductRow,
  type SellerProductsReport,
  type SellerProductsReportQuery,
  type SellerSalesPoint,
  type SellerSalesReport,
} from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import {
  enumerateUtcDays,
  formatUtcDay,
  parseUtcDay,
  sellerPayoutBalances,
} from '@shopnetic/payments';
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
import { assertMemberCan, ownSellerWhere } from '../seller/acting-seller.js';

const USD = 'USD';

const productCursorSchema = z.object({
  itemSalesMinor: z.string().regex(/^-?\d+$/),
  units: z.number().int().nonnegative(),
  variantId: z.string().uuid(),
});

interface ProductSqlRow {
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

function encodeCursor(row: SellerProductRow): string {
  return Buffer.from(
    JSON.stringify({
      itemSalesMinor: row.itemSalesMinor,
      units: row.units,
      variantId: row.variantId,
    }),
    'utf8',
  ).toString('base64url');
}

function decodeCursor(raw: string): { itemSalesMinor: bigint; units: number; variantId: string } {
  try {
    const json: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    const parsed = productCursorSchema.parse(json);
    return {
      itemSalesMinor: BigInt(parsed.itemSalesMinor),
      units: parsed.units,
      variantId: parsed.variantId,
    };
  } catch {
    throw new AppError('VALIDATION_ERROR', 422, {
      detail: 'Invalid cursor',
      fields: [{ field: 'cursor', rule: 'custom', message: 'Invalid cursor' }],
    });
  }
}

interface SalesTotals {
  grossSalesMinor: bigint;
  netSalesMinor: bigint;
  paidParcels: bigint;
  units: bigint;
  refundsMinor: bigint;
}

function emptySalesPoint(bucket: string): {
  bucket: string;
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
  cancelledBuyer: number;
  cancelledSeller: number;
  cancelledAdmin: number;
  cancelledSystem: number;
} {
  return {
    bucket,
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
    cancelledBuyer: 0,
    cancelledSeller: 0,
    cancelledAdmin: 0,
    cancelledSystem: 0,
  };
}

function emptyMoneyPoint(bucket: string): {
  bucket: string;
  commissionMinor: bigint;
  refundMinor: bigint;
  reserveHoldMinor: bigint;
  reserveReleaseMinor: bigint;
  owedOffsetMinor: bigint;
  payoutTransferMinor: bigint;
  payoutTransferReversalMinor: bigint;
  payoutOutsideMinor: bigint;
  releaseMinor: bigint;
  commissionReversalMinor: bigint;
  chargebackLostMinor: bigint;
} {
  return {
    bucket,
    commissionMinor: 0n,
    refundMinor: 0n,
    reserveHoldMinor: 0n,
    reserveReleaseMinor: 0n,
    owedOffsetMinor: 0n,
    payoutTransferMinor: 0n,
    payoutTransferReversalMinor: 0n,
    payoutOutsideMinor: 0n,
    releaseMinor: 0n,
    commissionReversalMinor: 0n,
    chargebackLostMinor: 0n,
  };
}

function moneyTile(
  key: string,
  unit: 'money' | 'count',
  cur: bigint | null,
  prev: bigint | null,
  ly: bigint | null,
): ReportTile {
  const fmt = (v: bigint): string | number => (unit === 'money' ? v.toString() : Number(v));
  return {
    key,
    unit,
    value: cur === null ? null : fmt(cur),
    previous: prev === null ? null : fmt(prev),
    lastYear: ly === null ? null : fmt(ly),
    deltaPreviousBps: deltaBps(cur, prev),
    deltaLastYearBps: deltaBps(cur, ly),
  };
}

@Injectable()
export class SellerReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async approvedSellerIdOf(
    actor: Actor,
    permission: Permission = Permission.SELLER_ANALYTICS_READ,
  ): Promise<string> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true, status: true, deletedAt: true },
    });
    if (!seller || seller.deletedAt || seller.status !== 'approved') {
      throw new AppError('SELLER_NOT_APPROVED', 403, {
        detail: 'Seller is not approved or not found',
      });
    }
    assertCan(actor, permission, { sellerId: seller.id });
    assertMemberCan(actor, seller.id, permission);
    return seller.id;
  }

  /** True while a day of the range is not final in the paid-date rollup. */
  async isRangeProvisional(from: string, to: string): Promise<boolean> {
    const fromDate = parseUtcDay(from).dayDate;
    const toDate = parseUtcDay(to).dayDate;
    const expectedDays = enumerateUtcDays(from, to).length;
    const finalDays = await this.prisma.reportRollupDay.count({
      where: { day: { gte: fromDate, lte: toDate }, final: true },
    });
    return finalDays < expectedDays;
  }

  private async hasAnyRollups(from: string, to: string): Promise<boolean> {
    const fromDate = parseUtcDay(from).dayDate;
    const toDate = parseUtcDay(to).dayDate;
    const count = await this.prisma.reportRollupDay.count({
      where: { day: { gte: fromDate, lte: toDate } },
    });
    return count > 0;
  }

  private async sumSalesTotals(sellerId: string, from: string, to: string): Promise<SalesTotals> {
    const fromDate = parseUtcDay(from).dayDate;
    const toDate = parseUtcDay(to).dayDate;
    const agg = await this.prisma.dailySellerReport.aggregate({
      where: { sellerId, currency: USD, day: { gte: fromDate, lte: toDate } },
      _sum: {
        grossSalesMinor: true,
        netSalesMinor: true,
        paidParcels: true,
        units: true,
        refundsMinor: true,
      },
    });
    return {
      grossSalesMinor: agg._sum.grossSalesMinor ?? 0n,
      netSalesMinor: agg._sum.netSalesMinor ?? 0n,
      paidParcels: BigInt(agg._sum.paidParcels ?? 0),
      units: BigInt(agg._sum.units ?? 0),
      refundsMinor: agg._sum.refundsMinor ?? 0n,
    };
  }

  async getSales(sellerId: string, query: ReportRangeQuery): Promise<SellerSalesReport> {
    const { from, to, granularity } = query;
    const prev = previousRange(from, to);
    const ly = lastYearRange(from, to);

    const fromDate = parseUtcDay(from).dayDate;
    const toDate = parseUtcDay(to).dayDate;

    const [rows, provisional, hasPrev, hasLy] = await Promise.all([
      this.prisma.dailySellerReport.findMany({
        where: { sellerId, currency: USD, day: { gte: fromDate, lte: toDate } },
        orderBy: { day: 'asc' },
      }),
      this.isRangeProvisional(from, to),
      this.hasAnyRollups(prev.from, prev.to),
      this.hasAnyRollups(ly.from, ly.to),
    ]);

    const [prevTotals, lyTotals] = await Promise.all([
      hasPrev ? this.sumSalesTotals(sellerId, prev.from, prev.to) : Promise.resolve(null),
      hasLy ? this.sumSalesTotals(sellerId, ly.from, ly.to) : Promise.resolve(null),
    ]);

    const bucketOrder = enumerateBuckets(from, to, granularity);
    const bucketMap = new Map(bucketOrder.map((b) => [b, emptySalesPoint(b)]));

    const curTotals: SalesTotals = {
      grossSalesMinor: 0n,
      netSalesMinor: 0n,
      paidParcels: 0n,
      units: 0n,
      refundsMinor: 0n,
    };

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
    }

    const series: SellerSalesPoint[] = bucketOrder.map((b) => {
      const acc = bucketMap.get(b)!;
      const avgOrderMinor =
        acc.paidParcels > 0 ? (acc.grossSalesMinor / BigInt(acc.paidParcels)).toString() : null;
      return {
        bucket: acc.bucket,
        paidParcels: acc.paidParcels,
        units: acc.units,
        placedParcels: acc.placedParcels,
        itemSalesMinor: acc.itemSalesMinor.toString(),
        shippingChargedMinor: acc.shippingChargedMinor.toString(),
        grossSalesMinor: acc.grossSalesMinor.toString(),
        sellerDiscountMinor: acc.sellerDiscountMinor.toString(),
        platformDiscountMinor: acc.platformDiscountMinor.toString(),
        taxCollectedMinor: acc.taxCollectedMinor.toString(),
        buyerPaidMinor: acc.buyerPaidMinor.toString(),
        commissionMinor: acc.commissionMinor.toString(),
        refundsCount: acc.refundsCount,
        refundsMinor: acc.refundsMinor.toString(),
        refundedWithoutTaxMinor: acc.refundedWithoutTaxMinor.toString(),
        refundedTaxMinor: acc.refundedTaxMinor.toString(),
        refundedUnits: acc.refundedUnits,
        netSalesMinor: acc.netSalesMinor.toString(),
        avgOrderMinor,
        cancelledBuyer: acc.cancelledBuyer,
        cancelledSeller: acc.cancelledSeller,
        cancelledAdmin: acc.cancelledAdmin,
        cancelledSystem: acc.cancelledSystem,
      };
    });

    const curAvg =
      curTotals.paidParcels > 0n ? curTotals.grossSalesMinor / curTotals.paidParcels : null;
    const prevAvg =
      prevTotals === null
        ? null
        : prevTotals.paidParcels > 0n
          ? prevTotals.grossSalesMinor / prevTotals.paidParcels
          : null;
    const lyAvg =
      lyTotals === null
        ? null
        : lyTotals.paidParcels > 0n
          ? lyTotals.grossSalesMinor / lyTotals.paidParcels
          : null;

    const tiles: ReportTile[] = [
      moneyTile(
        'grossSales',
        'money',
        curTotals.grossSalesMinor,
        prevTotals?.grossSalesMinor ?? null,
        lyTotals?.grossSalesMinor ?? null,
      ),
      moneyTile(
        'netSales',
        'money',
        curTotals.netSalesMinor,
        prevTotals?.netSalesMinor ?? null,
        lyTotals?.netSalesMinor ?? null,
      ),
      moneyTile(
        'paidParcels',
        'count',
        curTotals.paidParcels,
        prevTotals?.paidParcels ?? null,
        lyTotals?.paidParcels ?? null,
      ),
      moneyTile(
        'units',
        'count',
        curTotals.units,
        prevTotals?.units ?? null,
        lyTotals?.units ?? null,
      ),
      moneyTile(
        'refunds',
        'money',
        curTotals.refundsMinor,
        prevTotals?.refundsMinor ?? null,
        lyTotals?.refundsMinor ?? null,
      ),
      moneyTile('avgOrder', 'money', curAvg, prevAvg, lyAvg),
    ];

    return {
      tiles,
      series,
      meta: {
        range: { from, to },
        granularity,
        currency: USD,
        daysInUtc: true,
        provisional,
      },
    };
  }

  async getProducts(
    sellerId: string,
    query: SellerProductsReportQuery,
  ): Promise<SellerProductsReport> {
    const { from, to, granularity, limit, cursor } = query;
    const fromDate = parseUtcDay(from).dayDate;
    const toDate = parseUtcDay(to).dayDate;
    const decoded = cursor ? decodeCursor(cursor) : null;

    const havingCursor = decoded
      ? Prisma.sql`HAVING (
          SUM(dp."item_sales_minor") < ${decoded.itemSalesMinor}
          OR (SUM(dp."item_sales_minor") = ${decoded.itemSalesMinor} AND SUM(dp."units") < ${decoded.units})
          OR (SUM(dp."item_sales_minor") = ${decoded.itemSalesMinor} AND SUM(dp."units") = ${decoded.units} AND dp."variant_id" > ${decoded.variantId}::uuid)
        )`
      : Prisma.empty;

    const [sqlRows, provisional] = await Promise.all([
      this.prisma.$queryRaw<ProductSqlRow[]>(Prisma.sql`
        SELECT
          dp."product_id",
          dp."variant_id",
          MAX(dp."category_id"::text) AS "category_id",
          p."title_i18n"->>'en' AS "title_en",
          v."sku_code" AS "sku_code",
          COALESCE(SUM(dp."units"), 0)::bigint AS "units",
          COALESCE(SUM(dp."item_sales_minor"), 0)::bigint AS "item_sales_minor",
          COALESCE(SUM(dp."refunded_units"), 0)::bigint AS "refunded_units",
          COALESCE(SUM(dp."refunded_item_minor"), 0)::bigint AS "refunded_item_minor"
        FROM "report"."daily_product" dp
        LEFT JOIN "catalog"."product" p ON p."id" = dp."product_id"
        LEFT JOIN "catalog"."variant" v ON v."id" = dp."variant_id"
        WHERE dp."seller_id" = ${sellerId}::uuid
          AND dp."currency" = ${USD}
          AND dp."day" >= ${fromDate}::date
          AND dp."day" <= ${toDate}::date
        GROUP BY dp."product_id", dp."variant_id", p."title_i18n", v."sku_code"
        ${havingCursor}
        ORDER BY "item_sales_minor" DESC, "units" DESC, dp."variant_id" ASC
        LIMIT ${limit + 1}
      `),
      this.isRangeProvisional(from, to),
    ]);

    const hasMore = sqlRows.length > limit;
    const slice = hasMore ? sqlRows.slice(0, limit) : sqlRows;
    const rows: SellerProductRow[] = slice.map((r) => {
      const itemSales = r.item_sales_minor;
      const refundedItem = r.refunded_item_minor;
      return {
        productId: r.product_id,
        variantId: r.variant_id,
        categoryId: r.category_id,
        title:
          r.title_en && r.title_en.trim().length > 0
            ? r.title_en
            : r.sku_code && r.sku_code.trim().length > 0
              ? r.sku_code
              : null,
        sku: r.sku_code,
        units: Number(r.units),
        itemSalesMinor: itemSales.toString(),
        refundedUnits: Number(r.refunded_units),
        refundedItemMinor: refundedItem.toString(),
        netItemSalesMinor: (itemSales - refundedItem).toString(),
      };
    });

    const last = rows.at(-1);
    const nextCursor = hasMore && last ? encodeCursor(last) : null;

    return {
      rows,
      nextCursor,
      meta: {
        range: { from, to },
        granularity,
        currency: USD,
        daysInUtc: true,
        provisional,
      },
    };
  }

  private async sumMoneyTotals(sellerId: string, from: string, to: string) {
    const fromDate = parseUtcDay(from).dayDate;
    const toDate = parseUtcDay(to).dayDate;
    const agg = await this.prisma.dailySellerMoneyReport.aggregate({
      where: { sellerId, currency: USD, day: { gte: fromDate, lte: toDate } },
      _sum: {
        commissionMinor: true,
        refundMinor: true,
        reserveHoldMinor: true,
        reserveReleaseMinor: true,
        owedOffsetMinor: true,
        payoutTransferMinor: true,
        payoutTransferReversalMinor: true,
        payoutOutsideMinor: true,
        releaseMinor: true,
        commissionReversalMinor: true,
        chargebackLostMinor: true,
      },
    });
    const transfer = agg._sum.payoutTransferMinor ?? 0n;
    const outside = agg._sum.payoutOutsideMinor ?? 0n;
    const reversal = agg._sum.payoutTransferReversalMinor ?? 0n;
    return {
      commissionMinor: agg._sum.commissionMinor ?? 0n,
      refundMinor: agg._sum.refundMinor ?? 0n,
      reserveHoldMinor: agg._sum.reserveHoldMinor ?? 0n,
      reserveReleaseMinor: agg._sum.reserveReleaseMinor ?? 0n,
      owedOffsetMinor: agg._sum.owedOffsetMinor ?? 0n,
      payoutsSentMinor: transfer + outside - reversal,
      commissionReversalMinor: agg._sum.commissionReversalMinor ?? 0n,
      chargebackLostMinor: agg._sum.chargebackLostMinor ?? 0n,
    };
  }

  async getMoney(sellerId: string, query: ReportRangeQuery): Promise<SellerMoneyReport> {
    const { from, to, granularity } = query;
    const prev = previousRange(from, to);
    const ly = lastYearRange(from, to);
    const fromDate = parseUtcDay(from).dayDate;
    const toDate = parseUtcDay(to).dayDate;

    const [rows, provisional, hasPrev, hasLy, balances] = await Promise.all([
      this.prisma.dailySellerMoneyReport.findMany({
        where: { sellerId, currency: USD, day: { gte: fromDate, lte: toDate } },
        orderBy: { day: 'asc' },
      }),
      this.isRangeProvisional(from, to),
      this.hasAnyRollups(prev.from, prev.to),
      this.hasAnyRollups(ly.from, ly.to),
      this.prisma.$transaction((tx) =>
        sellerPayoutBalances(tx, sellerId, { before: parseUtcDay(to).end }),
      ),
    ]);

    const [prevTotals, lyTotals] = await Promise.all([
      hasPrev ? this.sumMoneyTotals(sellerId, prev.from, prev.to) : Promise.resolve(null),
      hasLy ? this.sumMoneyTotals(sellerId, ly.from, ly.to) : Promise.resolve(null),
    ]);

    const bucketOrder = enumerateBuckets(from, to, granularity);
    const bucketMap = new Map(bucketOrder.map((b) => [b, emptyMoneyPoint(b)]));

    let commissionMinor = 0n;
    let refundMinor = 0n;
    let reserveHoldMinor = 0n;
    let reserveReleaseMinor = 0n;
    let owedOffsetMinor = 0n;
    let payoutTransferMinor = 0n;
    let payoutTransferReversalMinor = 0n;
    let payoutOutsideMinor = 0n;
    let commissionReversalMinor = 0n;
    let chargebackLostMinor = 0n;

    for (const r of rows) {
      const bKey = bucketKeyForDay(formatUtcDay(r.day), granularity);
      const acc = bucketMap.get(bKey);
      if (!acc) continue;
      acc.commissionMinor += r.commissionMinor;
      acc.refundMinor += r.refundMinor;
      acc.reserveHoldMinor += r.reserveHoldMinor;
      acc.reserveReleaseMinor += r.reserveReleaseMinor;
      acc.owedOffsetMinor += r.owedOffsetMinor;
      acc.payoutTransferMinor += r.payoutTransferMinor;
      acc.payoutTransferReversalMinor += r.payoutTransferReversalMinor;
      acc.payoutOutsideMinor += r.payoutOutsideMinor;
      acc.releaseMinor += r.releaseMinor;
      acc.commissionReversalMinor += r.commissionReversalMinor;
      acc.chargebackLostMinor += r.chargebackLostMinor;

      commissionMinor += r.commissionMinor;
      refundMinor += r.refundMinor;
      reserveHoldMinor += r.reserveHoldMinor;
      reserveReleaseMinor += r.reserveReleaseMinor;
      owedOffsetMinor += r.owedOffsetMinor;
      payoutTransferMinor += r.payoutTransferMinor;
      payoutTransferReversalMinor += r.payoutTransferReversalMinor;
      payoutOutsideMinor += r.payoutOutsideMinor;
      commissionReversalMinor += r.commissionReversalMinor;
      chargebackLostMinor += r.chargebackLostMinor;
    }

    const payoutsSentMinor = payoutTransferMinor + payoutOutsideMinor - payoutTransferReversalMinor;

    const series: SellerMoneyPoint[] = bucketOrder.map((b) => {
      const acc = bucketMap.get(b)!;
      return {
        bucket: acc.bucket,
        commissionMinor: acc.commissionMinor.toString(),
        refundMinor: acc.refundMinor.toString(),
        reserveHoldMinor: acc.reserveHoldMinor.toString(),
        reserveReleaseMinor: acc.reserveReleaseMinor.toString(),
        owedOffsetMinor: acc.owedOffsetMinor.toString(),
        payoutTransferMinor: acc.payoutTransferMinor.toString(),
        payoutTransferReversalMinor: acc.payoutTransferReversalMinor.toString(),
        payoutOutsideMinor: acc.payoutOutsideMinor.toString(),
        releaseMinor: acc.releaseMinor.toString(),
        commissionReversalMinor: acc.commissionReversalMinor.toString(),
        chargebackLostMinor: acc.chargebackLostMinor.toString(),
      };
    });

    const tiles: ReportTile[] = [
      moneyTile(
        'commission',
        'money',
        commissionMinor,
        prevTotals?.commissionMinor ?? null,
        lyTotals?.commissionMinor ?? null,
      ),
      moneyTile(
        'refunds',
        'money',
        refundMinor,
        prevTotals?.refundMinor ?? null,
        lyTotals?.refundMinor ?? null,
      ),
      moneyTile(
        'payouts',
        'money',
        payoutsSentMinor,
        prevTotals?.payoutsSentMinor ?? null,
        lyTotals?.payoutsSentMinor ?? null,
      ),
      moneyTile(
        'reserveHeld',
        'money',
        reserveHoldMinor,
        prevTotals?.reserveHoldMinor ?? null,
        lyTotals?.reserveHoldMinor ?? null,
      ),
      moneyTile(
        'reserveReleased',
        'money',
        reserveReleaseMinor,
        prevTotals?.reserveReleaseMinor ?? null,
        lyTotals?.reserveReleaseMinor ?? null,
      ),
      moneyTile(
        'owedOffset',
        'money',
        owedOffsetMinor,
        prevTotals?.owedOffsetMinor ?? null,
        lyTotals?.owedOffsetMinor ?? null,
      ),
      moneyTile(
        'commissionReversal',
        'money',
        commissionReversalMinor,
        prevTotals?.commissionReversalMinor ?? null,
        lyTotals?.commissionReversalMinor ?? null,
      ),
      moneyTile(
        'chargebackLost',
        'money',
        chargebackLostMinor,
        prevTotals?.chargebackLostMinor ?? null,
        lyTotals?.chargebackLostMinor ?? null,
      ),
    ];

    return {
      tiles,
      series,
      closingBalances: {
        pendingMinor: balances.escrowMinor.toString(),
        availableMinor: balances.availableMinor.toString(),
        reserveMinor: balances.reserveMinor.toString(),
      },
      meta: {
        range: { from, to },
        granularity,
        currency: USD,
        daysInUtc: true,
        provisional,
      },
    };
  }

  async streamSalesCsv(
    sellerId: string,
    query: ReportRangeQuery,
    write: (chunk: string) => void,
  ): Promise<void> {
    const report = await this.getSales(sellerId, query);
    const num = (minor: string) => csvEscape(formatMinorUsd(BigInt(minor)), { numeric: true });
    write(`${REPORT_CSV_COLUMNS.sellerSales.join(',')}\n`);
    for (const r of report.series) {
      const cells = [
        csvEscape(r.bucket),
        csvEscape(USD),
        csvEscape(r.paidParcels),
        csvEscape(r.units),
        csvEscape(r.placedParcels),
        num(r.itemSalesMinor),
        num(r.shippingChargedMinor),
        num(r.grossSalesMinor),
        num(r.sellerDiscountMinor),
        num(r.platformDiscountMinor),
        num(r.taxCollectedMinor),
        num(r.buyerPaidMinor),
        num(r.commissionMinor),
        csvEscape(r.refundsCount),
        num(r.refundsMinor),
        num(r.refundedWithoutTaxMinor),
        num(r.refundedTaxMinor),
        csvEscape(r.refundedUnits),
        num(r.netSalesMinor),
        r.avgOrderMinor !== null ? num(r.avgOrderMinor) : '',
        csvEscape(r.cancelledBuyer),
        csvEscape(r.cancelledSeller),
        csvEscape(r.cancelledAdmin),
        csvEscape(r.cancelledSystem),
      ];
      write(`${cells.join(',')}\n`);
    }
  }

  async streamProductsCsv(
    sellerId: string,
    query: { from: string; to: string; granularity: ReportGranularity },
    write: (chunk: string) => void,
  ): Promise<void> {
    const num = (minor: string) => csvEscape(formatMinorUsd(BigInt(minor)), { numeric: true });
    write(`${REPORT_CSV_COLUMNS.sellerProducts.join(',')}\n`);
    let cursor: string | undefined;
    for (;;) {
      const page = await this.getProducts(sellerId, {
        ...query,
        limit: 100,
        ...(cursor ? { cursor } : {}),
      });
      for (const r of page.rows) {
        const cells = [
          csvEscape(r.productId),
          csvEscape(r.variantId),
          csvEscape(r.title ?? '(no title)'),
          csvEscape(r.sku ?? ''),
          csvEscape(USD),
          csvEscape(r.units),
          num(r.itemSalesMinor),
          csvEscape(r.refundedUnits),
          num(r.refundedItemMinor),
          num(r.netItemSalesMinor),
        ];
        write(`${cells.join(',')}\n`);
      }
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
  }

  async streamMoneyCsv(
    sellerId: string,
    query: ReportRangeQuery,
    write: (chunk: string) => void,
  ): Promise<void> {
    const report = await this.getMoney(sellerId, query);
    const num = (minor: string) => csvEscape(formatMinorUsd(BigInt(minor)), { numeric: true });
    write(`${REPORT_CSV_COLUMNS.sellerMoney.join(',')}\n`);
    for (const r of report.series) {
      const cells = [
        csvEscape(r.bucket),
        csvEscape(USD),
        num(r.commissionMinor),
        num(r.refundMinor),
        num(r.reserveHoldMinor),
        num(r.reserveReleaseMinor),
        num(r.owedOffsetMinor),
        num(r.payoutTransferMinor),
        num(r.payoutTransferReversalMinor),
        num(r.payoutOutsideMinor),
        num(r.releaseMinor),
        num(r.commissionReversalMinor),
        num(r.chargebackLostMinor),
      ];
      write(`${cells.join(',')}\n`);
    }
  }
}

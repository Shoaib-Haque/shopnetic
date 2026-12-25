import { Injectable } from '@nestjs/common';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import {
  CAMPAIGN_RESULTS_PAGE_SIZE,
  safeCsvText,
  stringifyCsv,
  type AdminCampaignResultsQuery,
  type AdminCampaignResultsResponse,
  type CampaignEntryStatus,
  type CampaignResultEntryRow,
  type CampaignResultSellerRow,
  type CampaignResultsTotals,
  type CampaignResultsView,
  type SellerCampaignResultsQuery,
  type SellerCampaignResultsResponse,
} from '@shopnetic/contracts';
import { Prisma, type PlatformCampaign } from '@shopnetic/db';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { campaignNotFound } from './campaign-store.js';
import { ownSellerWhere } from '../seller/acting-seller.js';

function formatMoneyDecimal(minor: bigint): string {
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

interface EntrySqlRow {
  entryId: string;
  offerId: string;
  sellerId: string;
  shopName: string;
  productTitle: string;
  variantLabel: string;
  sku: string | null;
  entryStatus: CampaignEntryStatus;
  campaignPriceMinor: bigint;
  currency: string;
  orders: bigint;
  units: bigint;
  salesMinor: bigint;
  discountMinor: bigint;
  platformPaidMinor: bigint;
  cancelledUnits: bigint;
}

interface SellerSqlRow {
  sellerId: string;
  shopName: string;
  entryCount: bigint;
  currency: string;
  orders: bigint;
  units: bigint;
  salesMinor: bigint;
  discountMinor: bigint;
  platformPaidMinor: bigint;
  cancelledUnits: bigint;
}

interface TotalsSqlRow {
  totalCount: bigint;
  orders: bigint;
  units: bigint;
  salesMinor: bigint;
  discountMinor: bigint;
  platformPaidMinor: bigint;
  cancelledUnits: bigint;
}

@Injectable()
export class CampaignResultsService {
  constructor(private readonly prisma: PrismaService) {}

  private async sellerIdFor(actor: Actor): Promise<string> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true, status: true, deletedAt: true },
    });
    if (!seller || seller.deletedAt || seller.status !== 'approved') {
      throw new AppError('SELLER_NOT_APPROVED', 403, { detail: 'Seller is not approved' });
    }
    assertCan(actor, Permission.SELLER_CAMPAIGNS_JOIN, { sellerId: seller.id });
    return seller.id;
  }

  private async loadStartedCampaign(id: string, sellerId?: string): Promise<PlatformCampaign> {
    const campaign = await this.prisma.platformCampaign.findUnique({ where: { id } });
    if (!campaign) throw campaignNotFound();
    if (sellerId && campaign.status === 'draft') throw campaignNotFound();
    if (sellerId) {
      const own = await this.prisma.campaignEntry.count({
        where: { campaignId: id, sellerId },
      });
      if (own === 0 && campaign.status !== 'open') {
        throw campaignNotFound();
      }
    }

    const started =
      campaign.status === 'live' ||
      campaign.status === 'ended' ||
      (campaign.status === 'cancelled' &&
        (await this.prisma.campaignEntry.count({
          where: { campaignId: id, liveFrom: { not: null } },
        })) > 0);

    if (!started) {
      throw new AppError('CAMPAIGN_RESULTS_NOT_READY', 409, {
        detail: 'Campaign results are available once the campaign has started',
      });
    }
    return campaign;
  }

  private async queryTotals(
    campaignId: string,
    view: CampaignResultsView,
    sellerId?: string,
  ): Promise<{ totalCount: number; totals: CampaignResultsTotals }> {
    const sellerFilter = sellerId
      ? Prisma.sql`AND e."seller_id" = ${sellerId}::uuid`
      : Prisma.empty;
    const countExpr =
      view === 'sellers'
        ? Prisma.sql`COUNT(DISTINCT e."seller_id")::bigint`
        : Prisma.sql`COUNT(DISTINCT e."id")::bigint`;

    const [row] = await this.prisma.$queryRaw<TotalsSqlRow[]>`
      SELECT
        ${countExpr} AS "totalCount",
        COUNT(DISTINCT CASE WHEN u."reversed_at" IS NULL THEN u."order_id" END)::bigint AS "orders",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NULL THEN u."qty" ELSE 0 END), 0)::bigint AS "units",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NULL THEN e."campaign_price_minor" * u."qty" ELSE 0 END), 0)::bigint AS "salesMinor",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NULL THEN (ol."unit_price_minor" - e."campaign_price_minor") * u."qty" ELSE 0 END), 0)::bigint AS "discountMinor",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NULL THEN u."platform_part_minor" ELSE 0 END), 0)::bigint AS "platformPaidMinor",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NOT NULL THEN u."qty" ELSE 0 END), 0)::bigint AS "cancelledUnits"
      FROM "promotion"."campaign_entry" e
      LEFT JOIN "promotion"."campaign_use" u ON u."entry_id" = e."id"
      LEFT JOIN "orders"."order_line" ol ON ol."id" = u."order_line_id"
      WHERE e."campaign_id" = ${campaignId}::uuid
        AND e."live_from" IS NOT NULL
        ${sellerFilter}
    `;

    const discountMinor = row?.discountMinor ?? 0n;
    const platformPaidMinor = row?.platformPaidMinor ?? 0n;
    const sellerPaidMinor =
      discountMinor > platformPaidMinor ? discountMinor - platformPaidMinor : 0n;

    return {
      totalCount: Number(row?.totalCount ?? 0n),
      totals: {
        orders: Number(row?.orders ?? 0n),
        units: Number(row?.units ?? 0n),
        salesMinor: Number(row?.salesMinor ?? 0n),
        discountMinor: Number(discountMinor),
        platformPaidMinor: Number(platformPaidMinor),
        sellerPaidMinor: Number(sellerPaidMinor),
        cancelledUnits: Number(row?.cancelledUnits ?? 0n),
      },
    };
  }

  private async queryEntryRows(
    campaignId: string,
    opts: { sellerId?: string; limit?: number; offset?: number },
  ): Promise<CampaignResultEntryRow[]> {
    const sellerFilter = opts.sellerId
      ? Prisma.sql`AND e."seller_id" = ${opts.sellerId}::uuid`
      : Prisma.empty;
    const paging =
      opts.limit !== undefined
        ? Prisma.sql`LIMIT ${opts.limit} OFFSET ${opts.offset ?? 0}`
        : Prisma.empty;

    const rows = await this.prisma.$queryRaw<EntrySqlRow[]>`
      SELECT
        e."id" AS "entryId",
        e."offer_id" AS "offerId",
        e."seller_id" AS "sellerId",
        COALESCE(sh."display_name", s."legal_name") AS "shopName",
        COALESCE(p."title_i18n"->>'en', p."slug") AS "productTitle",
        COALESCE((
          SELECT string_agg(ov."label_i18n"->>'en', ' / ' ORDER BY vov."option_type_id")
          FROM "catalog"."variant_option_value" vov
          JOIN "catalog"."option_value" ov ON ov."id" = vov."option_value_id"
          WHERE vov."variant_id" = v."id"
        ), '') AS "variantLabel",
        v."sku_code" AS "sku",
        e."status"::text AS "entryStatus",
        e."campaign_price_minor" AS "campaignPriceMinor",
        o."currency",
        COUNT(DISTINCT CASE WHEN u."reversed_at" IS NULL THEN u."order_id" END)::bigint AS "orders",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NULL THEN u."qty" ELSE 0 END), 0)::bigint AS "units",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NULL THEN e."campaign_price_minor" * u."qty" ELSE 0 END), 0)::bigint AS "salesMinor",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NULL THEN (ol."unit_price_minor" - e."campaign_price_minor") * u."qty" ELSE 0 END), 0)::bigint AS "discountMinor",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NULL THEN u."platform_part_minor" ELSE 0 END), 0)::bigint AS "platformPaidMinor",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NOT NULL THEN u."qty" ELSE 0 END), 0)::bigint AS "cancelledUnits"
      FROM "promotion"."campaign_entry" e
      JOIN "inventory"."offer" o ON o."id" = e."offer_id"
      JOIN "catalog"."variant" v ON v."id" = o."variant_id"
      JOIN "catalog"."product" p ON p."id" = v."product_id"
      JOIN "seller"."seller" s ON s."id" = e."seller_id"
      LEFT JOIN "seller"."shop" sh ON sh."seller_id" = e."seller_id"
      LEFT JOIN "promotion"."campaign_use" u ON u."entry_id" = e."id"
      LEFT JOIN "orders"."order_line" ol ON ol."id" = u."order_line_id"
      WHERE e."campaign_id" = ${campaignId}::uuid
        AND e."live_from" IS NOT NULL
        ${sellerFilter}
      GROUP BY
        e."id", e."offer_id", e."seller_id", sh."display_name", s."legal_name",
        p."title_i18n", p."slug", v."id", v."sku_code", e."status", e."campaign_price_minor", o."currency"
      ORDER BY "salesMinor" DESC, e."id" ASC
      ${paging}
    `;

    return rows.map((r) => {
      const sellerPaid =
        r.discountMinor > r.platformPaidMinor ? r.discountMinor - r.platformPaidMinor : 0n;
      return {
        entryId: r.entryId,
        offerId: r.offerId,
        sellerId: r.sellerId,
        shopName: r.shopName,
        productTitle: r.productTitle,
        variantLabel: r.variantLabel,
        sku: r.sku,
        entryStatus: r.entryStatus,
        campaignPriceMinor: Number(r.campaignPriceMinor),
        currency: r.currency,
        orders: Number(r.orders),
        units: Number(r.units),
        salesMinor: Number(r.salesMinor),
        discountMinor: Number(r.discountMinor),
        platformPaidMinor: Number(r.platformPaidMinor),
        sellerPaidMinor: Number(sellerPaid),
        cancelledUnits: Number(r.cancelledUnits),
      };
    });
  }

  private async querySellerRows(
    campaignId: string,
    opts: { limit?: number; offset?: number },
  ): Promise<CampaignResultSellerRow[]> {
    const paging =
      opts.limit !== undefined
        ? Prisma.sql`LIMIT ${opts.limit} OFFSET ${opts.offset ?? 0}`
        : Prisma.empty;

    const rows = await this.prisma.$queryRaw<SellerSqlRow[]>`
      SELECT
        e."seller_id" AS "sellerId",
        COALESCE(sh."display_name", s."legal_name") AS "shopName",
        COUNT(DISTINCT e."id")::bigint AS "entryCount",
        MAX(o."currency") AS "currency",
        COUNT(DISTINCT CASE WHEN u."reversed_at" IS NULL THEN u."order_id" END)::bigint AS "orders",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NULL THEN u."qty" ELSE 0 END), 0)::bigint AS "units",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NULL THEN e."campaign_price_minor" * u."qty" ELSE 0 END), 0)::bigint AS "salesMinor",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NULL THEN (ol."unit_price_minor" - e."campaign_price_minor") * u."qty" ELSE 0 END), 0)::bigint AS "discountMinor",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NULL THEN u."platform_part_minor" ELSE 0 END), 0)::bigint AS "platformPaidMinor",
        COALESCE(SUM(CASE WHEN u."reversed_at" IS NOT NULL THEN u."qty" ELSE 0 END), 0)::bigint AS "cancelledUnits"
      FROM "promotion"."campaign_entry" e
      JOIN "inventory"."offer" o ON o."id" = e."offer_id"
      JOIN "seller"."seller" s ON s."id" = e."seller_id"
      LEFT JOIN "seller"."shop" sh ON sh."seller_id" = e."seller_id"
      LEFT JOIN "promotion"."campaign_use" u ON u."entry_id" = e."id"
      LEFT JOIN "orders"."order_line" ol ON ol."id" = u."order_line_id"
      WHERE e."campaign_id" = ${campaignId}::uuid
        AND e."live_from" IS NOT NULL
      GROUP BY e."seller_id", sh."display_name", s."legal_name"
      ORDER BY "salesMinor" DESC, e."seller_id" ASC
      ${paging}
    `;

    return rows.map((r) => {
      const sellerPaid =
        r.discountMinor > r.platformPaidMinor ? r.discountMinor - r.platformPaidMinor : 0n;
      return {
        sellerId: r.sellerId,
        shopName: r.shopName,
        entryCount: Number(r.entryCount),
        currency: r.currency ?? 'USD',
        orders: Number(r.orders),
        units: Number(r.units),
        salesMinor: Number(r.salesMinor),
        discountMinor: Number(r.discountMinor),
        platformPaidMinor: Number(r.platformPaidMinor),
        sellerPaidMinor: Number(sellerPaid),
        cancelledUnits: Number(r.cancelledUnits),
      };
    });
  }

  async getForAdmin(
    campaignId: string,
    query: AdminCampaignResultsQuery,
  ): Promise<AdminCampaignResultsResponse> {
    const campaign = await this.loadStartedCampaign(campaignId);
    const asOf = new Date().toISOString();
    const { totalCount, totals } = await this.queryTotals(campaignId, query.view);
    const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / CAMPAIGN_RESULTS_PAGE_SIZE);
    const page = totalPages > 0 && query.page <= totalPages ? query.page : 1;
    const offset = (page - 1) * CAMPAIGN_RESULTS_PAGE_SIZE;

    const [entries, sellers] =
      query.view === 'entries'
        ? [
            await this.queryEntryRows(campaignId, {
              limit: CAMPAIGN_RESULTS_PAGE_SIZE,
              offset,
            }),
            [],
          ]
        : [
            [],
            await this.querySellerRows(campaignId, {
              limit: CAMPAIGN_RESULTS_PAGE_SIZE,
              offset,
            }),
          ];

    return {
      view: query.view,
      page,
      totalPages,
      totalCount,
      asOf,
      budgetMinor: campaign.budgetMinor === null ? null : Number(campaign.budgetMinor),
      spentMinor: Number(campaign.spentMinor),
      totals,
      entries,
      sellers,
    };
  }

  async exportCsvForAdmin(
    campaignId: string,
    view: CampaignResultsView,
  ): Promise<{ filename: string; csv: string }> {
    const campaign = await this.loadStartedCampaign(campaignId);
    const suffix = view === 'sellers' ? 'sellers' : 'offers';
    const filename = `campaign-${campaign.slug}-${suffix}.csv`;

    if (view === 'sellers') {
      const rows = await this.querySellerRows(campaignId, {});
      const csvRows: Array<Array<string | number>> = [
        [
          'Shop',
          'Offers',
          'Currency',
          'Orders',
          'Units',
          'Sales',
          'Discount',
          'Platform paid',
          'Seller paid',
          'Cancelled units',
        ],
        ...rows.map((r) => [
          safeCsvText(r.shopName),
          r.entryCount,
          safeCsvText(r.currency),
          r.orders,
          r.units,
          formatMoneyDecimal(BigInt(r.salesMinor)),
          formatMoneyDecimal(BigInt(r.discountMinor)),
          formatMoneyDecimal(BigInt(r.platformPaidMinor)),
          formatMoneyDecimal(BigInt(r.sellerPaidMinor)),
          r.cancelledUnits,
        ]),
      ];
      return { filename, csv: stringifyCsv(csvRows) };
    }

    const rows = await this.queryEntryRows(campaignId, {});
    return { filename, csv: this.buildEntriesCsv(rows, true) };
  }

  async getForSeller(
    actor: Actor,
    campaignId: string,
    query: SellerCampaignResultsQuery,
  ): Promise<SellerCampaignResultsResponse> {
    const sellerId = await this.sellerIdFor(actor);
    await this.loadStartedCampaign(campaignId, sellerId);
    const asOf = new Date().toISOString();
    const { totalCount, totals } = await this.queryTotals(campaignId, 'entries', sellerId);
    const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / CAMPAIGN_RESULTS_PAGE_SIZE);
    const page = totalPages > 0 && query.page <= totalPages ? query.page : 1;
    const offset = (page - 1) * CAMPAIGN_RESULTS_PAGE_SIZE;

    const entries = await this.queryEntryRows(campaignId, {
      sellerId,
      limit: CAMPAIGN_RESULTS_PAGE_SIZE,
      offset,
    });

    return {
      page,
      totalPages,
      totalCount,
      asOf,
      totals,
      entries,
    };
  }

  async exportCsvForSeller(
    actor: Actor,
    campaignId: string,
  ): Promise<{ filename: string; csv: string }> {
    const sellerId = await this.sellerIdFor(actor);
    const campaign = await this.loadStartedCampaign(campaignId, sellerId);
    const rows = await this.queryEntryRows(campaignId, { sellerId });
    return {
      filename: `campaign-${campaign.slug}-my-offers.csv`,
      csv: this.buildEntriesCsv(rows, false),
    };
  }

  private buildEntriesCsv(rows: CampaignResultEntryRow[], includeShop: boolean): string {
    const header = [
      ...(includeShop ? ['Shop'] : []),
      'Product',
      'Variant',
      'SKU',
      'Status',
      'Campaign price',
      'Currency',
      'Orders',
      'Units',
      'Sales',
      'Discount',
      'Platform paid',
      'Seller paid',
      'Cancelled units',
    ];
    const csvRows: Array<Array<string | number>> = [
      header,
      ...rows.map((r) => [
        ...(includeShop ? [safeCsvText(r.shopName)] : []),
        safeCsvText(r.productTitle),
        safeCsvText(r.variantLabel),
        safeCsvText(r.sku),
        safeCsvText(r.entryStatus),
        formatMoneyDecimal(BigInt(r.campaignPriceMinor)),
        safeCsvText(r.currency),
        r.orders,
        r.units,
        formatMoneyDecimal(BigInt(r.salesMinor)),
        formatMoneyDecimal(BigInt(r.discountMinor)),
        formatMoneyDecimal(BigInt(r.platformPaidMinor)),
        formatMoneyDecimal(BigInt(r.sellerPaidMinor)),
        r.cancelledUnits,
      ]),
    ];
    return stringifyCsv(csvRows);
  }
}

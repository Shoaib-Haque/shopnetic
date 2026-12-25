import { Injectable } from '@nestjs/common';
import {
  REPORT_CSV_COLUMNS,
  SELLER_TRAFFIC_TERM_LIMIT,
  type ReportRangeQuery,
  type ReportTile,
  type SellerProductsReportQuery,
  type SellerTrafficPoint,
  type SellerTrafficReport,
  type SellerTrafficRow,
  type SellerTrafficTerms,
} from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { addUtcDays, formatUtcDay, parseUtcDay } from '@shopnetic/payments';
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
import { SellerReportsService } from './seller-reports.service.js';

const USD = 'USD';
/** Days per CSV query, so a year of products is never held in memory at once. */
const CSV_CHUNK_DAYS = 14;

interface Coverage {
  from: string;
  to: string;
}

interface CountsRow {
  sessions: number;
  views: number;
  search_views: number;
  add_to_cart: number;
  units: number;
  /** Units on days with counted traffic: only these go into unit session %. */
  covered_units: number;
}
type DayRow = CountsRow & { day: Date };
type ProductRow = CountsRow & { product_id: string; title_en: string | null };

type Totals = Omit<CountsRow, 'search_views'>;

const cursorSchema = z.object({
  s: z.number().int().nonnegative(),
  v: z.number().int().nonnegative(),
  u: z.number().int().nonnegative(),
  id: z.string().uuid(),
});

function encodeCursor(r: SellerTrafficRow): string {
  return Buffer.from(
    JSON.stringify({ s: r.sessions, v: r.views, u: r.units, id: r.productId }),
  ).toString('base64url');
}

function decodeCursor(raw: string): z.infer<typeof cursorSchema> {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
  } catch {
    throw new AppError('VALIDATION_ERROR', 422, {
      detail: 'Invalid cursor',
      fields: [{ field: 'cursor', rule: 'custom', message: 'Invalid cursor' }],
    });
  }
}

/** Integer basis points, half up; null when there is nothing to divide by. */
function ratioBps(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part * 10_000) / whole) : null;
}

function percentCell(bps: number | null): string {
  return bps === null ? '' : csvEscape(formatMinorUsd(BigInt(bps)), { numeric: true });
}

function titleOf(raw: string | null): string | null {
  return raw && raw.trim().length > 0 ? raw : null;
}

const SUMS = Prisma.sql`
  COALESCE(SUM(x.sessions), 0)::int AS sessions,
  COALESCE(SUM(x.views), 0)::int AS views,
  COALESCE(SUM(x.search_views), 0)::int AS search_views,
  COALESCE(SUM(x.add_to_cart), 0)::int AS add_to_cart,
  COALESCE(SUM(x.units), 0)::int AS units,
  COALESCE(SUM(x.covered_units), 0)::int AS covered_units`;

/**
 * plan/53 SD3 traffic and conversion report. Traffic comes from `seller.traffic_day` (nightly,
 * SD-T24), units from the paid-date rollup `report.daily_product` (SD-D14, SD-T27).
 */
@Injectable()
export class SellerTrafficService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: SellerReportsService,
  ) {}

  private async coverage(): Promise<Coverage | null> {
    const agg = await this.prisma.sellerTrafficDay.aggregate({
      _min: { day: true },
      _max: { day: true },
    });
    if (!agg._min.day || !agg._max.day) return null;
    return { from: formatUtcDay(agg._min.day), to: formatUtcDay(agg._max.day) };
  }

  /** One seller's traffic rows and unit rows of a range as one set, before grouping. */
  private source(sellerId: string, from: string, to: string, cover: Coverage | null): Prisma.Sql {
    const fromDate = parseUtcDay(from).dayDate;
    const toDate = parseUtcDay(to).dayDate;
    const covered = cover
      ? Prisma.sql`dp.day BETWEEN ${parseUtcDay(cover.from).dayDate}::date AND ${parseUtcDay(cover.to).dayDate}::date`
      : Prisma.sql`FALSE`;
    return Prisma.sql`(
      SELECT t.day, t.product_id, t.sessions, t.views, t.search_views, t.add_to_cart,
        0 AS units, 0 AS covered_units
      FROM seller.traffic_day t
      WHERE t.seller_id = ${sellerId}::uuid
        AND t.day BETWEEN ${fromDate}::date AND ${toDate}::date
      UNION ALL
      SELECT dp.day, dp.product_id, 0, 0, 0, 0,
        dp.units, CASE WHEN ${covered} THEN dp.units ELSE 0 END
      FROM report.daily_product dp
      WHERE dp.seller_id = ${sellerId}::uuid AND dp.currency = ${USD} AND dp.units > 0
        AND dp.day BETWEEN ${fromDate}::date AND ${toDate}::date
    ) x`;
  }

  private async totals(
    sellerId: string,
    from: string,
    to: string,
    cover: Coverage | null,
  ): Promise<Totals> {
    const [row] = await this.prisma.$queryRaw<CountsRow[]>(
      Prisma.sql`SELECT ${SUMS} FROM ${this.source(sellerId, from, to, cover)}`,
    );
    return row ?? { sessions: 0, views: 0, add_to_cart: 0, units: 0, covered_units: 0 };
  }

  private tiles(
    now: Totals,
    previous: Totals | null,
    lastYear: Totals | null,
    units: { previous: number; lastYear: number },
  ): ReportTile[] {
    const tile = (
      key: string,
      unit: ReportTile['unit'],
      value: number | null,
      prev: number | null,
      year: number | null,
    ): ReportTile => {
      const big = (n: number | null) => (n === null ? null : BigInt(n));
      return {
        key,
        unit,
        value,
        previous: prev,
        lastYear: year,
        deltaPreviousBps: deltaBps(big(value), big(prev)),
        deltaLastYearBps: deltaBps(big(value), big(year)),
      };
    };
    const pct = (t: Totals | null) => (t ? ratioBps(t.covered_units, t.sessions) : null);
    return [
      tile(
        'sessions',
        'count',
        now.sessions,
        previous?.sessions ?? null,
        lastYear?.sessions ?? null,
      ),
      tile('pageViews', 'count', now.views, previous?.views ?? null, lastYear?.views ?? null),
      tile(
        'addToCart',
        'count',
        now.add_to_cart,
        previous?.add_to_cart ?? null,
        lastYear?.add_to_cart ?? null,
      ),
      tile('units', 'count', now.units, units.previous, units.lastYear),
      tile('unitSession', 'percent', pct(now), pct(previous), pct(lastYear)),
    ];
  }

  async getTraffic(
    sellerId: string,
    query: SellerProductsReportQuery,
  ): Promise<SellerTrafficReport> {
    const { from, to, granularity, limit, cursor } = query;
    const after = cursor ? decodeCursor(cursor) : null;
    const cover = await this.coverage();
    const prev = previousRange(from, to);
    const year = lastYearRange(from, to);

    const having = after
      ? Prisma.sql`HAVING (COALESCE(SUM(x.sessions), 0), COALESCE(SUM(x.views), 0), COALESCE(SUM(x.units), 0)) < (${after.s}, ${after.v}, ${after.u})
          OR ((COALESCE(SUM(x.sessions), 0), COALESCE(SUM(x.views), 0), COALESCE(SUM(x.units), 0)) = (${after.s}, ${after.v}, ${after.u})
            AND x.product_id > ${after.id}::uuid)`
      : Prisma.empty;

    const [current, prevTotals, yearTotals, days, products, provisional] = await Promise.all([
      this.totals(sellerId, from, to, cover),
      this.totals(sellerId, prev.from, prev.to, cover),
      this.totals(sellerId, year.from, year.to, cover),
      this.prisma.$queryRaw<DayRow[]>(
        Prisma.sql`SELECT x.day, ${SUMS} FROM ${this.source(sellerId, from, to, cover)} GROUP BY x.day`,
      ),
      this.prisma.$queryRaw<ProductRow[]>(Prisma.sql`
        SELECT x.product_id, MAX(p.title_i18n->>'en') AS title_en, ${SUMS}
        FROM ${this.source(sellerId, from, to, cover)}
        LEFT JOIN catalog.product p ON p.id = x.product_id
        GROUP BY x.product_id
        ${having}
        ORDER BY sessions DESC, views DESC, units DESC, x.product_id ASC
        LIMIT ${limit + 1}
      `),
      this.reports.isRangeProvisional(from, to),
    ]);

    const buckets = new Map<string, Totals>();
    for (const key of enumerateBuckets(from, to, granularity)) {
      buckets.set(key, { sessions: 0, views: 0, add_to_cart: 0, units: 0, covered_units: 0 });
    }
    for (const d of days) {
      const b = buckets.get(bucketKeyForDay(formatUtcDay(d.day), granularity));
      if (!b) continue;
      b.sessions += d.sessions;
      b.views += d.views;
      b.add_to_cart += d.add_to_cart;
      b.units += d.units;
      b.covered_units += d.covered_units;
    }
    const series: SellerTrafficPoint[] = [...buckets].map(([bucket, b]) => ({
      bucket,
      sessions: b.sessions,
      views: b.views,
      addToCart: b.add_to_cart,
      units: b.units,
      unitSessionBps: ratioBps(b.covered_units, b.sessions),
    }));

    const rows = products.slice(0, limit).map((r) => this.toRow(r));
    const lastRow = rows.at(-1);
    // No comparison with a period that starts before counting began: it would look like growth.
    const known = (start: string) => cover !== null && start >= cover.from;

    return {
      tiles: this.tiles(
        current,
        known(prev.from) ? prevTotals : null,
        known(year.from) ? yearTotals : null,
        { previous: prevTotals.units, lastYear: yearTotals.units },
      ),
      series,
      rows,
      nextCursor: products.length > limit && lastRow ? encodeCursor(lastRow) : null,
      coverage: cover,
      meta: {
        range: { from, to },
        granularity,
        currency: USD,
        daysInUtc: true,
        provisional,
      },
    };
  }

  private toRow(r: ProductRow): SellerTrafficRow {
    return {
      productId: r.product_id,
      title: titleOf(r.title_en),
      sessions: r.sessions,
      views: r.views,
      addToCart: r.add_to_cart,
      units: r.units,
      unitSessionBps: ratioBps(r.covered_units, r.sessions),
      searchShareBps: ratioBps(r.search_views, r.views),
    };
  }

  async getTerms(sellerId: string): Promise<SellerTrafficTerms> {
    const terms = await this.prisma.sellerTrafficTerm30d.findMany({
      where: { sellerId },
      orderBy: [{ visitors: 'desc' }, { views: 'desc' }, { termNorm: 'asc' }],
      take: SELLER_TRAFFIC_TERM_LIMIT,
      select: { termNorm: true, visitors: true, views: true },
    });
    return {
      terms: terms.map((t) => ({ term: t.termNorm, visitors: t.visitors, views: t.views })),
    };
  }

  /** One row per day and product, oldest day first. */
  async streamTrafficCsv(
    sellerId: string,
    query: ReportRangeQuery,
    write: (chunk: string) => void,
  ): Promise<void> {
    const cover = await this.coverage();
    write(`${REPORT_CSV_COLUMNS.sellerTraffic.join(',')}\n`);
    for (
      let start = query.from;
      start <= query.to;
      start = addUtcDays(start, CSV_CHUNK_DAYS).dayIso
    ) {
      const chunkEnd = addUtcDays(start, CSV_CHUNK_DAYS - 1).dayIso;
      const end = chunkEnd < query.to ? chunkEnd : query.to;
      const rows = await this.prisma.$queryRaw<(ProductRow & { day: Date })[]>(Prisma.sql`
        SELECT x.day, x.product_id, MAX(p.title_i18n->>'en') AS title_en, ${SUMS}
        FROM ${this.source(sellerId, start, end, cover)}
        LEFT JOIN catalog.product p ON p.id = x.product_id
        GROUP BY x.day, x.product_id
        ORDER BY x.day ASC, sessions DESC, x.product_id ASC
      `);
      for (const raw of rows) {
        const r = this.toRow(raw);
        const cells = [
          csvEscape(formatUtcDay(raw.day)),
          csvEscape(r.productId),
          csvEscape(r.title ?? '(no title)'),
          csvEscape(r.sessions),
          csvEscape(r.views),
          csvEscape(r.addToCart),
          csvEscape(r.units),
          percentCell(r.unitSessionBps),
          percentCell(r.searchShareBps),
        ];
        write(`${cells.join(',')}\n`);
      }
    }
  }
}

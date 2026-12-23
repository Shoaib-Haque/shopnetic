import { Prisma, type PrismaClient } from '@shopnetic/db';
import { ACTIVE_PRODUCT, PAID_LINES_CTE, PAID_PARTS_CTE } from './reco-sql.js';

export const RECO_HOURLY_QUEUE_NAME = 'reco-hourly';
export const RECO_HOURLY_SCHEDULER_ID = 'reco-hourly-10';
export const RECO_HOURLY_PATTERN = '10 * * * *';

/** Products kept per list and scope (a rail shows at most 12; the rest are for filtering). */
export const GLOBAL_LIST_SIZE = 100;
export const SCOPED_LIST_SIZE = 50;

export type RecoListKind = 'trending_7d' | 'best_category_30d' | 'top_state_30d' | 'popular_now';

export interface RecoHourlyResult {
  /** Rows written per list. */
  written: Record<RecoListKind, number>;
  ms: number;
}

type Db = Pick<PrismaClient, '$transaction' | '$executeRaw'>;

const DAY_MS = 86_400_000;

/** The UTC day `n` days before `now`, as a date the `report.daily_product.day` column compares to. */
function utcDay(now: Date, daysBack: number): Date {
  const d = new Date(now.getTime() - daysBack * DAY_MS);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Units sold per product from the reports' daily table (paid date, refunded units taken off),
 * from `since` on. The reports job refreshes today and yesterday every 15 minutes.
 */
function unitsSince(since: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT dp."product_id", dp."category_id",
           SUM(dp."units" - dp."refunded_units")::float AS "score"
    FROM "report"."daily_product" dp
    WHERE dp."day" >= ${since}::date AND dp."currency" = 'USD'
    GROUP BY dp."product_id", dp."category_id"`;
}

/** Deletes one list and writes it again in one transaction; a failure keeps the old rows. */
async function rewrite(db: Db, list: RecoListKind, insert: Prisma.Sql): Promise<number> {
  const [, written] = await db.$transaction([
    db.$executeRaw`DELETE FROM "reco"."product_list" WHERE "list" = ${list}::"reco"."ListKind"`,
    db.$executeRaw(insert),
  ]);
  return written;
}

/**
 * plan/52 RC-T17, hourly at :10. Best sellers by units sold:
 * - `trending_7d`: last 7 UTC days, global (the home "Trending" rail, RC-D4);
 * - `popular_now`: today and yesterday, global (empty states);
 * - `best_category_30d`: last 30 days per category, a product counting for its category and every
 *   parent category;
 * - `top_state_30d`: last 30 days per US state of the order address ("Popular near you", RC-D7).
 * Products with no units left after refunds are not listed.
 */
export async function runRecoHourly(db: Db, now: Date = new Date()): Promise<RecoHourlyResult> {
  const started = Date.now();
  const at = now;

  const global = (list: RecoListKind, since: Date) => Prisma.sql`
    INSERT INTO "reco"."product_list" ("list", "scope", "product_id", "rank", "score", "computed_at")
    SELECT ${list}::"reco"."ListKind", 'global', t."product_id",
           ROW_NUMBER() OVER (ORDER BY t."score" DESC, t."product_id")::int, t."score", ${at}
    FROM (
      SELECT u."product_id", SUM(u."score") AS "score"
      FROM (${unitsSince(since)}) u
      WHERE ${ACTIVE_PRODUCT('u."product_id"')}
      GROUP BY u."product_id"
      HAVING SUM(u."score") > 0
      ORDER BY SUM(u."score") DESC, u."product_id"
      LIMIT ${GLOBAL_LIST_SIZE}
    ) t`;

  const trending = await rewrite(db, 'trending_7d', global('trending_7d', utcDay(now, 6)));
  const popular = await rewrite(db, 'popular_now', global('popular_now', utcDay(now, 1)));

  const category = await rewrite(
    db,
    'best_category_30d',
    Prisma.sql`
      INSERT INTO "reco"."product_list" ("list", "scope", "product_id", "rank", "score", "computed_at")
      SELECT 'best_category_30d'::"reco"."ListKind", r."scope", r."product_id", r."rank", r."score", ${at}
      FROM (
        SELECT a."id"::text AS "scope", u."product_id", SUM(u."score") AS "score",
               ROW_NUMBER() OVER (
                 PARTITION BY a."id" ORDER BY SUM(u."score") DESC, u."product_id"
               )::int AS "rank"
        FROM (${unitsSince(utcDay(now, 29))}) u
        JOIN "catalog"."category" c ON c."id" = u."category_id"
        JOIN "catalog"."category" a ON (a."id" = c."id" OR a."path" @> c."path") AND a."deleted_at" IS NULL
        WHERE ${ACTIVE_PRODUCT('u."product_id"')}
        GROUP BY a."id", u."product_id"
        HAVING SUM(u."score") > 0
      ) r
      WHERE r."rank" <= ${SCOPED_LIST_SIZE}`,
  );

  const since30 = new Date(now.getTime() - 30 * DAY_MS);
  const state = await rewrite(
    db,
    'top_state_30d',
    Prisma.sql`
      WITH ${PAID_PARTS_CTE}, ${PAID_LINES_CTE}
      INSERT INTO "reco"."product_list" ("list", "scope", "product_id", "rank", "score", "computed_at")
      SELECT 'top_state_30d'::"reco"."ListKind", r."scope", r."product_id", r."rank", r."score", ${at}
      FROM (
        SELECT s."state" AS "scope", pl."product_id", SUM(pl."qty")::float AS "score",
               ROW_NUMBER() OVER (
                 PARTITION BY s."state" ORDER BY SUM(pl."qty") DESC, pl."product_id"
               )::int AS "rank"
        FROM paid_lines pl
        JOIN LATERAL (
          SELECT UPPER(TRIM(o."shipping_address"->>'state')) AS "state"
          FROM "orders"."order" o WHERE o."id" = pl."order_id"
        ) s ON s."state" ~ '^[A-Z]{2}$'
        WHERE pl."paid_at" >= ${since30} AND pl."paid_at" < ${now}
          AND ${ACTIVE_PRODUCT('pl."product_id"')}
        GROUP BY s."state", pl."product_id"
      ) r
      WHERE r."rank" <= ${SCOPED_LIST_SIZE}`,
  );

  return {
    written: {
      trending_7d: trending,
      popular_now: popular,
      best_category_30d: category,
      top_state_30d: state,
    },
    ms: Date.now() - started,
  };
}

import { Prisma, type PrismaClient } from '@shopnetic/db';
import { ACTIVE_PRODUCT, PAID_LINES_CTE, PAID_PARTS_CTE } from './reco-sql.js';

export const RECO_NIGHTLY_QUEUE_NAME = 'reco-nightly';
export const RECO_NIGHTLY_SCHEDULER_ID = 'reco-nightly-0330';
export const RECO_NIGHTLY_PATTERN = '30 3 * * *';

/** RC-P5: fewest different people behind a pair before it is stored. */
export const MIN_BUYERS = 2;
export const MIN_VIEWERS = 3;
export const MIN_TERM_BUYERS = 3;
/** Related products kept per product and kind (a rail shows at most 12). */
export const PAIRS_PER_PRODUCT = 30;
export const TERMS_PRODUCTS_PER_TERM = 30;
/** RC-T24: similar products kept per product (3 for the table, 12 for fallbacks). */
export const SIMILAR_PER_PRODUCT = 12;
export const SIMILAR_PRICE_BAND = 0.3;

/** Orders older than this are not paired (keeps "bought together" current). */
export const ORDER_WINDOW_DAYS = 365;
export const ALSO_BOUGHT_GAP_DAYS = 90;
export const EVENT_WINDOW_DAYS = 90;
/** A visit ends 30 minutes after its last event (the same gap as RC0's visit id). */
export const VISIT_GAP_MS = 30 * 60_000;

export type RecoNightlyKind =
  | 'bought_together'
  | 'also_bought'
  | 'also_viewed'
  | 'term_product'
  | 'similar_product';

export interface RecoNightlyResult {
  written: Partial<Record<RecoNightlyKind, number>>;
  /** Kinds whose rewrite failed, with the error message; their old rows stay (RC-T18). */
  failed: Array<{ kind: RecoNightlyKind; error: string }>;
  ms: number;
}

type Db = Pick<PrismaClient, '$transaction' | '$executeRaw'>;

const DAY_MS = 86_400_000;

/** Keeps the best `PAIRS_PER_PRODUCT` rows per product of a scored pair query. */
function insertPairs(
  kind: 'bought_together' | 'also_bought' | 'also_viewed',
  scored: Prisma.Sql,
  at: Date,
) {
  return Prisma.sql`
    INSERT INTO "reco"."product_pair" ("product_id", "related_product_id", "kind", "score", "evidence", "computed_at")
    SELECT r."a", r."b", ${kind}::"reco"."PairKind", r."score", r."evidence", ${at}
    FROM (
      SELECT s.*, ROW_NUMBER() OVER (PARTITION BY s."a" ORDER BY s."score" DESC, s."evidence" DESC, s."b") AS "rn"
      FROM (${scored}) s
      WHERE ${ACTIVE_PRODUCT('s."a"')} AND ${ACTIVE_PRODUCT('s."b"')}
    ) r
    WHERE r."rn" <= ${PAIRS_PER_PRODUCT}`;
}

/**
 * plan/52 RC-T18, nightly at 03:30 UTC. Each kind is deleted and written again in its own
 * transaction; one kind failing keeps its old rows and the others still run.
 * - `bought_together`: two products in the same paid order, by at least 2 different buyers;
 * - `also_bought`: the same buyer bought both in different paid orders at most 90 days apart;
 * - `also_viewed`: viewed in the same visit (last 90 days) by at least 3 visitors, score
 *   co-visits / sqrt(visits(A) × visits(B));
 * - `term_product`: a search term and a product the same account bought in that visit (placed
 *   before the visit ended), at least 3 buyers;
 * - `similar_product` (RC-T24): same category, price within ±30 %, score = shared option values × 2
 *   + same brand + rating closeness.
 * A person is the account when the visitor is linked, else the visitor.
 */
export async function runRecoNightly(db: Db, now: Date = new Date()): Promise<RecoNightlyResult> {
  const started = Date.now();
  const orderSince = new Date(now.getTime() - ORDER_WINDOW_DAYS * DAY_MS);
  const eventSince = new Date(now.getTime() - EVENT_WINDOW_DAYS * DAY_MS);

  const recentLines = Prisma.sql`
    WITH ${PAID_PARTS_CTE}, ${PAID_LINES_CTE},
    recent AS (SELECT * FROM paid_lines WHERE "placed_at" >= ${orderSince} AND "placed_at" < ${now})`;

  const jobs: Array<[RecoNightlyKind, Prisma.Sql, Prisma.Sql]> = [
    [
      'bought_together',
      Prisma.sql`DELETE FROM "reco"."product_pair" WHERE "kind" = 'bought_together'`,
      Prisma.sql`${recentLines}
        ${insertPairs(
          'bought_together',
          Prisma.sql`
            SELECT x."product_id" AS "a", y."product_id" AS "b",
                   COUNT(DISTINCT x."account_id")::float AS "score",
                   COUNT(DISTINCT x."account_id")::int AS "evidence"
            FROM recent x
            JOIN recent y ON y."order_id" = x."order_id" AND y."product_id" <> x."product_id"
            GROUP BY x."product_id", y."product_id"
            HAVING COUNT(DISTINCT x."account_id") >= ${MIN_BUYERS}`,
          now,
        )}`,
    ],
    [
      'also_bought',
      Prisma.sql`DELETE FROM "reco"."product_pair" WHERE "kind" = 'also_bought'`,
      Prisma.sql`${recentLines}
        ${insertPairs(
          'also_bought',
          Prisma.sql`
            SELECT x."product_id" AS "a", y."product_id" AS "b",
                   COUNT(DISTINCT x."account_id")::float AS "score",
                   COUNT(DISTINCT x."account_id")::int AS "evidence"
            FROM recent x
            JOIN recent y ON y."account_id" = x."account_id" AND y."order_id" <> x."order_id"
              AND y."product_id" <> x."product_id"
              AND ABS(EXTRACT(EPOCH FROM (y."placed_at" - x."placed_at"))) <= ${ALSO_BOUGHT_GAP_DAYS * 86_400}
            GROUP BY x."product_id", y."product_id"
            HAVING COUNT(DISTINCT x."account_id") >= ${MIN_BUYERS}`,
          now,
        )}`,
    ],
    [
      'also_viewed',
      Prisma.sql`DELETE FROM "reco"."product_pair" WHERE "kind" = 'also_viewed'`,
      Prisma.sql`
        WITH views AS (
          SELECT DISTINCT pv."visit_id", pv."product_id",
                 COALESCE(v."account_id", v."id") AS "person"
          FROM "reco"."product_view" pv
          JOIN "reco"."visitor" v ON v."id" = pv."visitor_id"
          WHERE pv."created_at" >= ${eventSince} AND pv."created_at" < ${now}
        ),
        visits AS (SELECT "product_id", COUNT(DISTINCT "visit_id")::float AS "n" FROM views GROUP BY "product_id"),
        co AS (
          SELECT x."product_id" AS "a", y."product_id" AS "b",
                 COUNT(DISTINCT x."visit_id")::float AS "co",
                 COUNT(DISTINCT x."person")::int AS "evidence"
          FROM views x
          JOIN views y ON y."visit_id" = x."visit_id" AND y."product_id" <> x."product_id"
          GROUP BY x."product_id", y."product_id"
          HAVING COUNT(DISTINCT x."person") >= ${MIN_VIEWERS}
        )
        ${insertPairs(
          'also_viewed',
          Prisma.sql`
            SELECT co."a", co."b", co."co" / SQRT(va."n" * vb."n") AS "score", co."evidence"
            FROM co
            JOIN visits va ON va."product_id" = co."a"
            JOIN visits vb ON vb."product_id" = co."b"`,
          now,
        )}`,
    ],
    [
      'term_product',
      Prisma.sql`DELETE FROM "reco"."term_product"`,
      Prisma.sql`${recentLines},
        visit_end AS (
          SELECT e."visit_id", MAX(e."at") AS "last_at"
          FROM (
            SELECT "visit_id", "created_at" AS "at" FROM "reco"."product_view" WHERE "created_at" >= ${eventSince}
            UNION ALL
            SELECT "visit_id", "created_at" FROM "reco"."search_event" WHERE "created_at" >= ${eventSince}
          ) e
          GROUP BY e."visit_id"
        ),
        hits AS (
          SELECT se."term_norm", r."product_id", COUNT(DISTINCT v."account_id")::int AS "buyers"
          FROM "reco"."search_event" se
          JOIN "reco"."visitor" v ON v."id" = se."visitor_id" AND v."account_id" IS NOT NULL
          JOIN visit_end ve ON ve."visit_id" = se."visit_id"
          JOIN recent r ON r."account_id" = v."account_id"
            AND r."placed_at" >= se."created_at"
            AND r."placed_at" <= ve."last_at" + ${VISIT_GAP_MS} * INTERVAL '1 millisecond'
          WHERE se."created_at" >= ${eventSince} AND se."created_at" < ${now}
            AND ${ACTIVE_PRODUCT('r."product_id"')}
          GROUP BY se."term_norm", r."product_id"
          HAVING COUNT(DISTINCT v."account_id") >= ${MIN_TERM_BUYERS}
        )
        INSERT INTO "reco"."term_product" ("term_norm", "product_id", "score", "evidence", "computed_at")
        SELECT h."term_norm", h."product_id", h."buyers"::float, h."buyers", ${now}
        FROM (
          SELECT hits.*, ROW_NUMBER() OVER (PARTITION BY "term_norm" ORDER BY "buyers" DESC, "product_id") AS "rn"
          FROM hits
        ) h
        WHERE h."rn" <= ${TERMS_PRODUCTS_PER_TERM}`,
    ],
    [
      'similar_product',
      Prisma.sql`DELETE FROM "reco"."similar_product"`,
      Prisma.sql`
        WITH shown AS (
          SELECT p."id", p."category_id", p."brand_id", p."rating_avg"::float AS "rating",
                 MIN(b."winning_price_minor")::float AS "price"
          FROM "catalog"."product" p
          JOIN "catalog"."variant" va ON va."product_id" = p."id" AND va."deleted_at" IS NULL
          JOIN "inventory"."buybox" b ON b."variant_id" = va."id" AND b."winning_price_minor" IS NOT NULL
          WHERE p."status"::text = 'active' AND p."deleted_at" IS NULL
          GROUP BY p."id"
        ),
        vals AS (
          SELECT DISTINCT va."product_id", vov."option_value_id"
          FROM "catalog"."variant_option_value" vov
          JOIN "catalog"."variant" va ON va."id" = vov."variant_id" AND va."deleted_at" IS NULL
          JOIN shown s ON s."id" = va."product_id"
        ),
        scored AS (
          SELECT a."id" AS "a", b."id" AS "b",
                 2 * (SELECT COUNT(*) FROM vals x JOIN vals y
                        ON y."option_value_id" = x."option_value_id" AND y."product_id" = b."id"
                      WHERE x."product_id" = a."id")
                 + CASE WHEN a."brand_id" IS NOT NULL AND a."brand_id" = b."brand_id" THEN 1 ELSE 0 END
                 + (1 - ABS(a."rating" - b."rating") / 5.0) AS "score"
          FROM shown a
          JOIN shown b ON b."category_id" = a."category_id" AND b."id" <> a."id"
            AND b."price" BETWEEN a."price" * ${1 - SIMILAR_PRICE_BAND} AND a."price" * ${1 + SIMILAR_PRICE_BAND}
        )
        INSERT INTO "reco"."similar_product" ("product_id", "similar_product_id", "score", "computed_at")
        SELECT r."a", r."b", r."score", ${now}
        FROM (
          SELECT scored.*, ROW_NUMBER() OVER (PARTITION BY "a" ORDER BY "score" DESC, "b") AS "rn" FROM scored
        ) r
        WHERE r."rn" <= ${SIMILAR_PER_PRODUCT}`,
    ],
  ];

  const written: RecoNightlyResult['written'] = {};
  const failed: RecoNightlyResult['failed'] = [];
  for (const [kind, del, insert] of jobs) {
    try {
      const [, n] = await db.$transaction([db.$executeRaw(del), db.$executeRaw(insert)]);
      written[kind] = n;
    } catch (err) {
      failed.push({ kind, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { written, failed, ms: Date.now() - started };
}

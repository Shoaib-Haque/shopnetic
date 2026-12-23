import { Prisma } from '@shopnetic/db';

/**
 * The paid moment of each seller part, the same rule as the reports (plan/30): card capture
 * succeeded, COD cash handed in, or a COD part the wallet paid in full (its `cod_sale` journal).
 * A CTE named `paid_parts` with `(sub_order_id, paid_at)`; used by the recommendation jobs and
 * "Buy again" (plan/52).
 */
export const PAID_PARTS_CTE = Prisma.sql`
  paid_parts AS (
    SELECT x."sub_order_id", MIN(x."paid_at") AS "paid_at"
    FROM (
      SELECT "sub_order_id", "succeeded_at" AS "paid_at"
      FROM "payment"."capture"
      WHERE "status"::text = 'succeeded' AND "succeeded_at" IS NOT NULL
      UNION ALL
      SELECT "sub_order_id", "created_at" FROM "payment"."cash_collection"
      UNION ALL
      SELECT "ref_id", "created_at" FROM "ledger"."journal"
      WHERE "type"::text = 'cod_sale' AND "ref_type"::text = 'sub_order'
    ) x
    GROUP BY x."sub_order_id"
  )`;

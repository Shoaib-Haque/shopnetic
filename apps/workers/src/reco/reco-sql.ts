import { Prisma } from '@shopnetic/db';
import { PAID_PARTS_CTE } from '@shopnetic/payments';

export { PAID_PARTS_CTE };

/**
 * plan/52 RC1: SQL pieces shared by the hourly and nightly jobs.
 */

/**
 * Paid order lines: one row per (order, buyer, product), $0 replacement lines left out (they are
 * not a purchase). Needs `PAID_PARTS_CTE` (from `@shopnetic/payments`) before it. Returns `(order_id, account_id, product_id,
 * placed_at, paid_at, qty)`.
 */
export const PAID_LINES_CTE = Prisma.sql`
  paid_lines AS (
    SELECT o."id" AS "order_id", o."account_id", l."product_id", o."placed_at",
           MIN(pp."paid_at") AS "paid_at", SUM(l."qty")::int AS "qty"
    FROM paid_parts pp
    JOIN "orders"."sub_order" so ON so."id" = pp."sub_order_id"
    JOIN "orders"."order" o ON o."id" = so."order_id"
    JOIN "orders"."order_line" l ON l."sub_order_id" = so."id"
    WHERE l."replacement_of_line_id" IS NULL AND o."currency" = 'USD'
    GROUP BY o."id", o."account_id", l."product_id", o."placed_at"
  )`;

/** Only active, not deleted products are written into lists and pairs. */
export const ACTIVE_PRODUCT = (alias: string) =>
  Prisma.sql`EXISTS (
    SELECT 1 FROM "catalog"."product" ap
    WHERE ap."id" = ${Prisma.raw(`${alias}`)} AND ap."status"::text = 'active' AND ap."deleted_at" IS NULL
  )`;

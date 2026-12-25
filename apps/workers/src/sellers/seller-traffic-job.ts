import { Prisma, type PrismaClient } from '@shopnetic/db';
import {
  SELLER_TRAFFIC_TERM_MIN_VISITORS,
  SELLER_TRAFFIC_TERM_WINDOW_DAYS,
} from '@shopnetic/contracts';
import { RECO_RAW_KEEP_DAYS } from '../reco/reco-retention.js';

export const SELLER_TRAFFIC_QUEUE_NAME = 'seller-traffic';
export const SELLER_TRAFFIC_SCHEDULER_ID = 'seller-traffic-daily';
/** After seller health (04:20) and the raw view clean-up (03:50). */
export const SELLER_TRAFFIC_PATTERN = '40 4 * * *';
export const SELLER_TRAFFIC_KEEP_DAYS = 400;

const DAY_MS = 86_400_000;
/** The backfill can touch 180 days of views in one statement. */
const TX_TIMEOUT_MS = 120_000;

function utcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY_MS);
}

export interface SellerTrafficResult {
  fromDay: string;
  toDay: string;
  rows: number;
  terms: number;
}

/**
 * plan/53 SD3 nightly job (SD-T25, SD-T26). Counts whole UTC days up to yesterday:
 * - normally yesterday only; days missed since the last run are filled in, and the first run goes
 *   back over the days the raw views still cover;
 * - a view counts for every approved seller with an active offer on that product (SD-P13), except
 *   views by the shop's own account (SD-P8);
 * - add-to-cart comes from the `cart.item_added` events of that seller's offers (SD-D13).
 * Then rebuilds the 30-day search terms. A rerun replaces the same rows.
 */
export async function refreshSellerTraffic(deps: {
  prisma: Pick<PrismaClient, '$transaction' | 'sellerTrafficDay'>;
  now?: Date;
}): Promise<SellerTrafficResult> {
  const now = deps.now ?? new Date();
  const today = utcDay(now);
  const yesterday = addDays(today, -1);
  // The oldest raw day is only partly kept, so the backfill starts one day later.
  const oldest = addDays(today, -(RECO_RAW_KEEP_DAYS - 1));
  const last = await deps.prisma.sellerTrafficDay.aggregate({
    where: { day: { lt: today } },
    _max: { day: true },
  });
  const next = last._max.day ? addDays(last._max.day, 1) : oldest;
  const from = new Date(Math.max(oldest.getTime(), Math.min(next.getTime(), yesterday.getTime())));
  const termsFrom = addDays(now, -SELLER_TRAFFIC_TERM_WINDOW_DAYS);

  const [rows, terms] = await deps.prisma.$transaction(
    async (tx) => {
      await tx.sellerTrafficDay.deleteMany({ where: { day: { gte: from, lt: today } } });
      const inserted = await tx.$executeRaw(Prisma.sql`
        WITH shop AS (
          SELECT o.seller_id, v.product_id, s.account_id, MIN(o.created_at) AS first_offer_at
          FROM inventory.offer o
          JOIN catalog.variant v ON v.id = o.variant_id
          JOIN seller.seller s ON s.id = o.seller_id
          WHERE o.status = 'active' AND o.deleted_at IS NULL
            AND s.status = 'approved' AND s.deleted_at IS NULL
          GROUP BY o.seller_id, v.product_id, s.account_id
        ),
        pv AS (
          SELECT pv.product_id, pv.visitor_id, pv.visit_id, pv.source, vis.account_id,
            (pv.created_at AT TIME ZONE 'UTC')::date AS day
          FROM reco.product_view pv
          JOIN reco.visitor vis ON vis.id = pv.visitor_id
          WHERE pv.created_at >= ${from} AND pv.created_at < ${today}
        ),
        views AS (
          SELECT shop.seller_id, pv.day, pv.product_id,
            COUNT(*)::int AS views,
            COUNT(DISTINCT pv.visit_id)::int AS sessions,
            COUNT(DISTINCT pv.visitor_id)::int AS visitors,
            COUNT(*) FILTER (WHERE pv.source = 'search')::int AS search_views
          FROM pv
          JOIN shop ON shop.product_id = pv.product_id
          WHERE (shop.first_offer_at AT TIME ZONE 'UTC')::date <= pv.day
            AND pv.account_id IS DISTINCT FROM shop.account_id
            AND NOT EXISTS (
              SELECT 1 FROM seller.member m
              WHERE m.seller_id = shop.seller_id AND m.removed_at IS NULL AND m.account_id = pv.account_id
            )
          GROUP BY shop.seller_id, pv.day, pv.product_id
        ),
        carts AS (
          SELECT s.id AS seller_id, v.product_id,
            (e.created_at AT TIME ZONE 'UTC')::date AS day,
            COUNT(*)::int AS add_to_cart
          FROM cart.outbox e
          JOIN seller.seller s ON s.id = (e.payload->>'sellerId')::uuid
          JOIN catalog.variant v ON v.id = (e.payload->>'variantId')::uuid
          WHERE e.event_type = 'cart.item_added'
            AND e.created_at >= ${from} AND e.created_at < ${today}
            AND e.payload->>'accountId' IS DISTINCT FROM s.account_id::text
            AND NOT EXISTS (
              SELECT 1 FROM seller.member m
              WHERE m.seller_id = s.id AND m.removed_at IS NULL AND m.account_id::text = e.payload->>'accountId'
            )
          GROUP BY s.id, v.product_id, 3
        )
        INSERT INTO seller.traffic_day
          (seller_id, day, product_id, views, sessions, visitors, search_views, add_to_cart, computed_at)
        SELECT seller_id, day, product_id,
          COALESCE(views, 0), COALESCE(sessions, 0), COALESCE(visitors, 0),
          COALESCE(search_views, 0), COALESCE(add_to_cart, 0), ${now}
        FROM views
        FULL JOIN carts USING (seller_id, day, product_id)
      `);
      await tx.sellerTrafficTerm30d.deleteMany({});
      // A view belongs to the last search before it in the same visit.
      const termRows = await tx.$executeRaw(Prisma.sql`
        INSERT INTO seller.traffic_term_30d (seller_id, term_norm, visitors, views, computed_at)
        SELECT shop.seller_id, se.term_norm, COUNT(DISTINCT pv.visitor_id)::int, COUNT(*)::int, ${now}
        FROM reco.product_view pv
        JOIN reco.visitor vis ON vis.id = pv.visitor_id
        JOIN LATERAL (
          SELECT e.term_norm FROM reco.search_event e
          WHERE e.visit_id = pv.visit_id AND e.visitor_id = pv.visitor_id
            AND e.created_at <= pv.created_at
          ORDER BY e.created_at DESC
          LIMIT 1
        ) se ON se.term_norm <> ''
        JOIN (
          SELECT DISTINCT o.seller_id, v.product_id, s.account_id
          FROM inventory.offer o
          JOIN catalog.variant v ON v.id = o.variant_id
          JOIN seller.seller s ON s.id = o.seller_id
          WHERE o.status = 'active' AND o.deleted_at IS NULL
            AND s.status = 'approved' AND s.deleted_at IS NULL
        ) shop ON shop.product_id = pv.product_id
        WHERE pv.source = 'search'
          AND pv.created_at >= ${termsFrom} AND pv.created_at < ${now}
          AND vis.account_id IS DISTINCT FROM shop.account_id
          AND NOT EXISTS (
            SELECT 1 FROM seller.member m
            WHERE m.seller_id = shop.seller_id AND m.removed_at IS NULL AND m.account_id = vis.account_id
          )
        GROUP BY shop.seller_id, se.term_norm
        HAVING COUNT(DISTINCT pv.visitor_id) >= ${SELLER_TRAFFIC_TERM_MIN_VISITORS}
      `);
      await tx.sellerTrafficDay.deleteMany({
        where: { day: { lt: addDays(today, -SELLER_TRAFFIC_KEEP_DAYS) } },
      });
      return [inserted, termRows] as const;
    },
    { timeout: TX_TIMEOUT_MS },
  );
  return {
    fromDay: from.toISOString().slice(0, 10),
    toDay: yesterday.toISOString().slice(0, 10),
    rows,
    terms,
  };
}

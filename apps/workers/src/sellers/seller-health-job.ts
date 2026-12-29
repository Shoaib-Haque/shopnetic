import { Prisma, type PrismaClient } from '@shopnetic/db';
import {
  SELLER_HEALTH_LIMITS,
  sellerHealthMetricLevel,
  sellerHealthOverallLevel,
  type SellerHealthLevel,
} from '@shopnetic/contracts';

export const SELLER_HEALTH_QUEUE_NAME = 'seller-health';
export const SELLER_HEALTH_SCHEDULER_ID = 'seller-health-daily';
/** After the seller rating (01:15) and the report rollup; before the US morning. */
export const SELLER_HEALTH_PATTERN = '20 4 * * *';
/** Daily rows kept (plan/53 SD0). */
export const SELLER_HEALTH_KEEP_DAYS = 400;
/** SD-P1: a carrier label counts for VTR once 48 h have passed since it was bought (also in the SQL). */
const VTR_GRACE_HOURS = 48;
const RETURN_WINDOW_DAYS = 30;

interface CountsRow {
  seller_id: string;
  odr_defects: number;
  odr_orders: number;
  lsr_late: number;
  lsr_shipped: number;
  cr_cancelled: number;
  cr_orders: number;
  vtr_scanned: number;
  vtr_labels: number;
  return_requests: number;
  return_delivered: number;
}

function utcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

/**
 * plan/53 SD-P1 counts for every seller that can still have orders (approved, suspended,
 * offboarding). Parcels that never became real orders (hold expired, capture failed) and $0
 * replacement parcels are left out everywhere.
 * - ODR: parcels placed in 60 days with a 1–2 star review (not hidden or deleted), a buyer
 *   dispute that was not withdrawn, or a chargeback.
 * - LSR: physical parcels handed over in 30 days; late when handed over after `ship_by`.
 * - CR: parcels placed in 7 days that the seller cancelled (whole parcel or a box), or that the
 *   system cancelled for being late (SD-T6).
 * - VTR: outbound carrier labels bought between 30 days + 48 h and 48 h ago (not voided); in time
 *   when the first scan came within 48 h.
 * - Returns (shown only): return requests in 30 days against parcels delivered in 30 days.
 */
export async function countSellerHealth(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  now: Date,
): Promise<CountsRow[]> {
  const odrFrom = daysAgo(now, SELLER_HEALTH_LIMITS.odr.windowDays);
  const lsrFrom = daysAgo(now, SELLER_HEALTH_LIMITS.lsr.windowDays);
  const crFrom = daysAgo(now, SELLER_HEALTH_LIMITS.cr.windowDays);
  const vtrTo = new Date(now.getTime() - VTR_GRACE_HOURS * 3_600_000);
  const vtrFrom = daysAgo(vtrTo, SELLER_HEALTH_LIMITS.vtr.windowDays);
  const retFrom = daysAgo(now, RETURN_WINDOW_DAYS);

  return prisma.$queryRaw<CountsRow[]>(Prisma.sql`
    WITH s AS (
      SELECT id FROM seller.seller
      WHERE deleted_at IS NULL AND status IN ('approved', 'suspended', 'offboarding')
    ),
    so AS (
      SELECT so.* FROM orders.sub_order so
      JOIN s ON s.id = so.seller_id
      WHERE so.replacement_of_return_id IS NULL
        AND (so.cancel_reason IS NULL
          OR so.cancel_reason NOT IN ('hold_expired', 'capture_failed', 'fraud_check'))
        -- plan/55 FR-T8: an order that waits for the payment check is not the seller's yet.
        AND NOT EXISTS (
          SELECT 1 FROM orders."order" o
          WHERE o.id = so.order_id AND o.held_at IS NOT NULL AND o.hold_released_at IS NULL
        )
    ),
    odr AS (
      SELECT so.seller_id,
        COUNT(*)::int AS orders,
        COUNT(*) FILTER (WHERE
          EXISTS (
            SELECT 1 FROM review.product_review r
            JOIN orders.order_line ol ON ol.id = r.order_line_id
            WHERE ol.sub_order_id = so.id AND r.rating <= 2
              AND r.status IN ('published', 'under_review')
          )
          OR EXISTS (
            SELECT 1 FROM review.dispute_case d
            WHERE d.sub_order_id = so.id AND d.status <> 'withdrawn'
          )
          -- A bank's question (Stripe inquiry) is no chargeback.
          OR EXISTS (
            SELECT 1 FROM payment.chargeback c
            WHERE c.sub_order_id = so.id AND c.status NOT LIKE 'warning_%'
          )
        )::int AS defects
      FROM so
      WHERE so.created_at >= ${odrFrom} AND so.created_at < ${now}
      GROUP BY so.seller_id
    ),
    lsr AS (
      SELECT so.seller_id,
        COUNT(*)::int AS shipped,
        COUNT(*) FILTER (WHERE so.picked_up_at > so.ship_by)::int AS late
      FROM so
      WHERE so.kind = 'physical' AND so.ship_by IS NOT NULL
        AND so.picked_up_at >= ${lsrFrom} AND so.picked_up_at < ${now}
      GROUP BY so.seller_id
    ),
    cr AS (
      SELECT so.seller_id,
        COUNT(*)::int AS orders,
        COUNT(*) FILTER (WHERE
          so.cancelled_by = 'seller'
          OR (so.cancelled_by = 'system' AND so.cancel_reason = 'late')
          OR EXISTS (
            SELECT 1 FROM orders.parcel p
            WHERE p.sub_order_id = so.id AND p.cancelled_by = 'seller'
          )
        )::int AS cancelled
      FROM so
      WHERE so.created_at >= ${crFrom} AND so.created_at < ${now}
      GROUP BY so.seller_id
    ),
    vtr AS (
      SELECT l.seller_id,
        COUNT(*)::int AS labels,
        COUNT(*) FILTER (
          WHERE l.first_scan_at IS NOT NULL
            AND l.first_scan_at <= l.bought_at + interval '48 hours'
        )::int AS scanned
      FROM shipping.label l
      JOIN s ON s.id = l.seller_id
      WHERE l.kind = 'outbound' AND l.bought_at IS NOT NULL
        AND l.status NOT IN ('voided', 'void_pending')
        AND l.bought_at >= ${vtrFrom} AND l.bought_at < ${vtrTo}
      GROUP BY l.seller_id
    ),
    ret AS (
      SELECT rr.seller_id, COUNT(*)::int AS requests
      FROM orders.return_request rr
      JOIN s ON s.id = rr.seller_id
      WHERE rr.created_at >= ${retFrom} AND rr.created_at < ${now}
      GROUP BY rr.seller_id
    ),
    dlv AS (
      SELECT so.seller_id, COUNT(*)::int AS delivered
      FROM so
      WHERE so.delivered_at >= ${retFrom} AND so.delivered_at < ${now}
      GROUP BY so.seller_id
    )
    SELECT s.id AS seller_id,
      COALESCE(odr.defects, 0) AS odr_defects, COALESCE(odr.orders, 0) AS odr_orders,
      COALESCE(lsr.late, 0) AS lsr_late, COALESCE(lsr.shipped, 0) AS lsr_shipped,
      COALESCE(cr.cancelled, 0) AS cr_cancelled, COALESCE(cr.orders, 0) AS cr_orders,
      COALESCE(vtr.scanned, 0) AS vtr_scanned, COALESCE(vtr.labels, 0) AS vtr_labels,
      COALESCE(ret.requests, 0) AS return_requests, COALESCE(dlv.delivered, 0) AS return_delivered
    FROM s
    LEFT JOIN odr ON odr.seller_id = s.id
    LEFT JOIN lsr ON lsr.seller_id = s.id
    LEFT JOIN cr ON cr.seller_id = s.id
    LEFT JOIN vtr ON vtr.seller_id = s.id
    LEFT JOIN ret ON ret.seller_id = s.id
    LEFT JOIN dlv ON dlv.seller_id = s.id
  `);
}

export function levelOfCounts(r: CountsRow): SellerHealthLevel {
  return sellerHealthOverallLevel([
    sellerHealthMetricLevel('odr', r.odr_defects, r.odr_orders),
    sellerHealthMetricLevel('lsr', r.lsr_late, r.lsr_shipped),
    sellerHealthMetricLevel('cr', r.cr_cancelled, r.cr_orders),
    sellerHealthMetricLevel('vtr', r.vtr_scanned, r.vtr_labels),
  ]);
}

/**
 * plan/53 SD0 nightly job: writes today's row for each seller (a rerun the same day replaces
 * it) and drops rows older than 400 days. Returns counts per level.
 */
export async function refreshSellerHealth(deps: {
  prisma: Pick<PrismaClient, '$queryRaw' | '$transaction' | 'sellerHealthDay'>;
  now?: Date;
}): Promise<{ sellers: number; levels: Record<SellerHealthLevel, number> }> {
  const now = deps.now ?? new Date();
  const day = utcDay(now);
  const rows = await countSellerHealth(deps.prisma, now);
  const levels: Record<SellerHealthLevel, number> = {
    good: 0,
    at_risk: 0,
    poor: 0,
    not_enough: 0,
  };
  const data = rows.map((r) => {
    const level = levelOfCounts(r);
    levels[level] += 1;
    return {
      sellerId: r.seller_id,
      day,
      level,
      odrDefects: r.odr_defects,
      odrOrders: r.odr_orders,
      lsrLate: r.lsr_late,
      lsrShipped: r.lsr_shipped,
      crCancelled: r.cr_cancelled,
      crOrders: r.cr_orders,
      vtrScanned: r.vtr_scanned,
      vtrLabels: r.vtr_labels,
      returnRequests: r.return_requests,
      returnDelivered: r.return_delivered,
      computedAt: now,
    };
  });
  await deps.prisma.$transaction([
    deps.prisma.sellerHealthDay.deleteMany({ where: { day } }),
    deps.prisma.sellerHealthDay.createMany({ data }),
    deps.prisma.sellerHealthDay.deleteMany({
      where: { day: { lt: daysAgo(day, SELLER_HEALTH_KEEP_DAYS) } },
    }),
  ]);
  return { sellers: rows.length, levels };
}

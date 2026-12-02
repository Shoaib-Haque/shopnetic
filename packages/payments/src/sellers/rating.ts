import { Prisma } from '@shopnetic/db';
import { SELLER_RATING_WINDOW_DAYS } from '@shopnetic/contracts';

/**
 * Seller rating (plan/43 BM-D6), shared by the API (a review is written, edited, hidden or
 * restored) and the nightly `seller-rating` job (the 12-month window moves).
 *
 * Counts published verified-purchase reviews whose order line belongs to the seller, written in
 * the last `SELLER_RATING_WINDOW_DAYS` days. Plain SQL on purpose: Prisma's `@updatedAt` would
 * bump `seller.updated_at`, which the seller edit guard compares (H7). A row is only written
 * when its numbers change.
 */

type RawDb = Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>;

export function sellerRatingSince(now: Date): Date {
  return new Date(now.getTime() - SELLER_RATING_WINDOW_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * Recalculates one seller, or every seller when `sellerId` is null.
 * Returns how many seller rows changed.
 */
export async function recalculateSellerRatings(
  db: RawDb,
  sellerId: string | null,
  now: Date = new Date(),
): Promise<number> {
  const since = sellerRatingSince(now);
  if (sellerId) {
    // Serialises one seller's recalculations: after the wait, the count sees the other review.
    await db.$queryRaw`SELECT id FROM seller.seller WHERE id = ${sellerId}::uuid FOR UPDATE`;
  }
  const onlySeller = sellerId ? Prisma.sql`AND so.seller_id = ${sellerId}::uuid` : Prisma.empty;
  const onlyRow = sellerId ? Prisma.sql`AND s.id = ${sellerId}::uuid` : Prisma.empty;
  return db.$executeRaw`
    WITH agg AS (
      SELECT so.seller_id,
             count(*)::int AS rating_count,
             round(avg(r.rating)::numeric, 2) AS rating_avg
      FROM review.product_review r
      JOIN orders.order_line l ON l.id = r.order_line_id
      JOIN orders.sub_order so ON so.id = l.sub_order_id
      WHERE r.status = 'published'
        AND r.is_verified_purchase
        AND r.created_at >= ${since}
        ${onlySeller}
      GROUP BY so.seller_id
    )
    UPDATE seller.seller s
    SET rating_avg = coalesce(agg.rating_avg, 0),
        rating_count = coalesce(agg.rating_count, 0)
    FROM seller.seller s2
    LEFT JOIN agg ON agg.seller_id = s2.id
    WHERE s.id = s2.id
      ${onlyRow}
      AND (s.rating_avg, s.rating_count)
          IS DISTINCT FROM (coalesce(agg.rating_avg, 0), coalesce(agg.rating_count, 0))
  `;
}

/** The seller a verified review is about (its order line's parcel), or null without one. */
export async function sellerIdForOrderLine(
  db: Pick<Prisma.TransactionClient, 'orderLine'>,
  orderLineId: string | null,
): Promise<string | null> {
  if (!orderLineId) return null;
  const line = await db.orderLine.findUnique({
    where: { id: orderLineId },
    select: { subOrder: { select: { sellerId: true } } },
  });
  return line?.subOrder.sellerId ?? null;
}

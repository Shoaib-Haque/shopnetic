import type { PrismaClient } from '@shopnetic/db';
import { recalculateSellerRatings } from '@shopnetic/payments';

export const SELLER_RATING_QUEUE_NAME = 'seller-rating';
export const SELLER_RATING_SCHEDULER_ID = 'seller-rating-daily';

/**
 * plan/43 BM4 (BM-D6), nightly: recalculates every seller's rating, because reviews older than
 * the 12-month window drop out without any review being written. One statement; only sellers
 * whose numbers changed are written. Returns how many changed.
 */
export async function refreshSellerRatings(deps: {
  prisma: Pick<PrismaClient, '$executeRaw' | '$queryRaw'>;
  now?: Date;
}): Promise<{ changed: number }> {
  const changed = await recalculateSellerRatings(deps.prisma, null, deps.now ?? new Date());
  return { changed };
}

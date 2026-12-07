import { currentTermsVersion, loadSellerPayoutState } from '@shopnetic/payments';
import type { PrismaService } from '../prisma/prisma.service.js';

/** Last payouts shown in the admin seller window and on the seller's `/balance`. */
export const LAST_PAYOUTS = 5;

/**
 * Everything both payout views of one seller read (admin seller window, seller `/balance`), in
 * one transaction so balances, settings and rows agree. `null` when the seller does not exist.
 */
export async function readSellerPayout(prisma: PrismaService, sellerId: string, now: Date) {
  return prisma.$transaction(async (tx) => {
    const state = await loadSellerPayoutState(tx, sellerId, now);
    if (!state) return null;
    const [setting, termsVersion, nextHold, last, lastOpen] = await Promise.all([
      tx.sellerPayoutSetting.findUnique({ where: { sellerId } }),
      currentTermsVersion(tx, now),
      tx.reserveHold.findFirst({
        where: { sellerId, releasedAt: null },
        orderBy: { releaseAt: 'asc' },
        select: { releaseAt: true },
      }),
      tx.sellerPayout.findMany({
        where: { sellerId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: LAST_PAYOUTS,
      }),
      tx.sellerPayout.findFirst({
        where: { sellerId, status: { in: ['pending', 'failed'] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { failureCode: true },
      }),
    ]);
    return { state, setting, termsVersion, nextHold, last, lastOpen };
  });
}

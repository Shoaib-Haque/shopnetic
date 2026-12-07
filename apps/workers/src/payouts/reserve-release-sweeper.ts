import type { PrismaClient } from '@shopnetic/db';
import { releaseReserveHold, type PaymentLogger } from '@shopnetic/payments';

export const RESERVE_RELEASE_QUEUE_NAME = 'payout-reserve-release';
export const RESERVE_RELEASE_SCHEDULER_ID = 'payout-reserve-release-every-hour';
const BATCH = 200;

export interface ReserveReleaseResult {
  released: number;
  failed: number;
}

/**
 * Hourly (plan/45 PO-T4): every reserve slice whose days are over goes back to the seller's
 * available balance, one transaction per slice. Safe to run twice; a slice is released once.
 */
export async function sweepReserveRelease(deps: {
  prisma: PrismaClient;
  logger: PaymentLogger;
  now?: Date;
}): Promise<ReserveReleaseResult> {
  const now = deps.now ?? new Date();
  const result: ReserveReleaseResult = { released: 0, failed: 0 };
  let cursor: string | undefined;
  for (;;) {
    const due = await deps.prisma.reserveHold.findMany({
      where: {
        releasedAt: null,
        releaseAt: { lte: now },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: BATCH,
      select: { id: true },
    });
    if (due.length === 0) break;
    for (const { id } of due) {
      try {
        const done = await deps.prisma.$transaction((tx) => releaseReserveHold(tx, id, now));
        if (done) result.released += 1;
      } catch (err) {
        result.failed += 1;
        deps.logger.warn(
          { holdId: id, err: err instanceof Error ? err.message : String(err) },
          'reserve release failed',
        );
      }
    }
    cursor = due[due.length - 1]?.id;
    if (due.length < BATCH) break;
  }
  if (result.released > 0 || result.failed > 0) {
    deps.logger.info({ ...result }, 'reserve release sweep');
  }
  return result;
}

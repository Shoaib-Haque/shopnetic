/**
 * Nightly seller reply-speed bucket job (plan/48 MS-P6, MS-T5, MS-T16).
 *
 * Computes per-seller median of (seller_reply_at - buyer_message_at) over `messaging.reply_stat`
 * rows with `buyer_message_at` in the last 30 days:
 *  - Unanswered turns older than 24 h count at their age at run time, capped at 7 days.
 *  - Unanswered turns <= 24 h old are not yet counted.
 *  - Requires >= 5 counted turns; otherwise `seller.reply_bucket` is set to null.
 */
import type { SellerReplyBucket } from '@shopnetic/contracts';
import type { PrismaClient } from '@shopnetic/db';

export const MESSAGING_REPLY_STATS_QUEUE_NAME = 'messaging-reply-stats';
export const MESSAGING_REPLY_STATS_SCHEDULER_ID = 'messaging-reply-stats-daily';
export const MESSAGING_REPLY_STATS_PATTERN = '15 2 * * *';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
export const MIN_REPLY_TURNS = 5;

export function computeReplyBucket(durationsMs: readonly number[]): SellerReplyBucket | null {
  if (durationsMs.length < MIN_REPLY_TURNS) {
    return null;
  }
  const sorted = [...durationsMs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;

  if (median <= ONE_HOUR_MS) return 'within_1h';
  if (median <= SIX_HOURS_MS) return 'within_few_hours';
  if (median <= TWENTY_FOUR_HOURS_MS) return 'within_day';
  return 'over_day';
}

export interface ReplyStatsRunSummary {
  sellersUpdated: number;
  withBucket: number;
  cleared: number;
}

export async function runMessagingReplyStats(
  prisma: PrismaClient,
  now = new Date(),
): Promise<ReplyStatsRunSummary> {
  const windowStart = new Date(now.getTime() - THIRTY_DAYS_MS);
  const unansweredCutoff = new Date(now.getTime() - TWENTY_FOUR_HOURS_MS);

  const stats = await prisma.messagingReplyStat.findMany({
    where: { buyerMessageAt: { gte: windowStart } },
    select: {
      buyerMessageAt: true,
      sellerReplyAt: true,
      thread: { select: { sellerId: true, kind: true, buyerAccountId: true, lockedAt: true } },
    },
  });
  const blocks = await prisma.messagingBlock.findMany({
    select: { sellerId: true, buyerAccountId: true },
  });
  const blocked = new Set(blocks.map((b) => `${b.sellerId}:${b.buyerAccountId}`));

  const durationsBySeller = new Map<string, number[]>();
  for (const row of stats) {
    let durationMs: number | null = null;
    if (row.sellerReplyAt) {
      durationMs = Math.max(0, row.sellerReplyAt.getTime() - row.buyerMessageAt.getTime());
    } else if (
      row.buyerMessageAt <= unansweredCutoff &&
      // A locked conversation or a blocked buyer cannot be answered: not the seller's slowness.
      !row.thread.lockedAt &&
      !(
        row.thread.kind === 'pre_sale' &&
        blocked.has(`${row.thread.sellerId}:${row.thread.buyerAccountId}`)
      )
    ) {
      durationMs = Math.min(SEVEN_DAYS_MS, now.getTime() - row.buyerMessageAt.getTime());
    }
    if (durationMs === null) continue;

    const sellerId = row.thread.sellerId;
    const list = durationsBySeller.get(sellerId) ?? [];
    list.push(durationMs);
    durationsBySeller.set(sellerId, list);
  }

  const sellers = await prisma.seller.findMany({
    where: { deletedAt: null },
    select: { id: true },
  });

  let withBucket = 0;
  let cleared = 0;

  for (const s of sellers) {
    const bucket = computeReplyBucket(durationsBySeller.get(s.id) ?? []);
    if (bucket) withBucket += 1;
    else cleared += 1;
    await prisma.seller.update({
      where: { id: s.id },
      data: {
        replyBucket: bucket,
        replyBucketAt: now,
      },
    });
  }

  return {
    sellersUpdated: sellers.length,
    withBucket,
    cleared,
  };
}

/**
 * Hourly 24 h unanswered buyer-message reminder job (plan/48 MS-D8, MS-T16).
 *
 * Finds open `messaging.reply_stat` turns (`seller_reply_at IS NULL`, `reminder_sent_at IS NULL`)
 * where `buyer_message_at <= now - 24 h` and the thread is not locked, atomically marks
 * `reminder_sent_at = now`, and enqueues one `seller.message_unanswered` in-app bell per turn.
 */
import type { PrismaClient } from '@shopnetic/db';
import type { NotificationDispatchQueueClient } from '../outbox/domain-event-processor.js';

export const MESSAGING_UNANSWERED_QUEUE_NAME = 'messaging-unanswered';
export const MESSAGING_UNANSWERED_SCHEDULER_ID = 'messaging-unanswered-hourly';
export const MESSAGING_UNANSWERED_PATTERN = '5 * * * *';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export interface UnansweredReminderSummary {
  checked: number;
  reminded: number;
}

export async function runMessagingUnansweredReminders(
  prisma: PrismaClient,
  dispatchQueue: NotificationDispatchQueueClient,
  now: Date = new Date(),
): Promise<UnansweredReminderSummary> {
  const cutoff = new Date(now.getTime() - TWENTY_FOUR_HOURS_MS);
  const dueTurns = await prisma.messagingReplyStat.findMany({
    where: {
      sellerReplyAt: null,
      reminderSentAt: null,
      buyerMessageAt: { lte: cutoff },
      thread: { lockedAt: null },
    },
    select: {
      id: true,
      threadId: true,
      thread: {
        select: {
          kind: true,
          buyerAccountId: true,
          sellerId: true,
          seller: { select: { accountId: true } },
        },
      },
    },
    orderBy: { buyerMessageAt: 'asc' },
    take: 500,
  });

  let reminded = 0;
  for (const turn of dueTurns) {
    // The seller cannot answer a buyer they blocked, so there is nothing to remind them of.
    if (turn.thread.kind === 'pre_sale') {
      const { sellerId, buyerAccountId } = turn.thread;
      const block = await prisma.messagingBlock.findUnique({
        where: { sellerId_buyerAccountId: { sellerId, buyerAccountId } },
        select: { id: true },
      });
      if (block) {
        // Closed for reminders, or blocked turns would fill the 500-row batch forever.
        await prisma.messagingReplyStat.updateMany({
          where: { id: turn.id, reminderSentAt: null },
          data: { reminderSentAt: now },
        });
        continue;
      }
    }
    const claimed = await prisma.messagingReplyStat.updateMany({
      where: { id: turn.id, sellerReplyAt: null, reminderSentAt: null },
      data: { reminderSentAt: now },
    });
    if (claimed.count === 0) continue;

    const eventId = `messaging_unanswered:${turn.id}`;
    await dispatchQueue.add(
      'dispatch',
      {
        eventId,
        eventKey: 'seller.message_unanswered',
        accountIds: [turn.thread.seller.accountId],
        payload: {
          threadId: turn.threadId,
          _inAppPayload: { threadId: turn.threadId },
        },
        correlationId: eventId,
      },
      {
        jobId: `messaging_unanswered_${turn.id}`,
        removeOnComplete: 500,
      },
    );
    reminded += 1;
  }

  return { checked: dueTurns.length, reminded };
}

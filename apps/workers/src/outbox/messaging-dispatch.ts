import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';
import type { PrismaClient } from '@shopnetic/db';

export type MessagingDispatchDb = Pick<PrismaClient, 'messageThread'>;

export function isMessagingDispatchEvent(eventType: string): boolean {
  return eventType === DomainEvent.MESSAGING_MESSAGE_SENT;
}

/**
 * Builds in-app bell NotificationDispatchJobs for `messaging.message_sent` (plan/48 MS-T13).
 * Skips when:
 * - buyer muted the thread
 * - recipient's `last_read_message_id` already covers the new message
 * Never includes message body text or PII in notification payloads.
 */
export async function buildMessagingDispatchJobs(
  job: DomainEventJob,
  prisma: MessagingDispatchDb,
): Promise<NotificationDispatchJob[]> {
  if (job.eventType !== DomainEvent.MESSAGING_MESSAGE_SENT) return [];

  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const threadId = typeof payload['threadId'] === 'string' ? payload['threadId'] : job.aggregateId;
  const messageId = typeof payload['messageId'] === 'string' ? payload['messageId'] : '';
  const recipientSide = payload['recipientSide'];
  if (!threadId || !messageId || (recipientSide !== 'buyer' && recipientSide !== 'seller')) {
    return [];
  }

  const thread = await prisma.messageThread.findUnique({
    where: { id: threadId },
    select: {
      buyerAccountId: true,
      buyerMuted: true,
      buyerLastReadMessageId: true,
      sellerLastReadMessageId: true,
      seller: { select: { accountId: true } },
    },
  });
  if (!thread) return [];

  if (recipientSide === 'buyer') {
    if (thread.buyerMuted) return [];
    if (thread.buyerLastReadMessageId && thread.buyerLastReadMessageId >= messageId) {
      return [];
    }
    return [
      {
        eventId: job.id,
        eventKey: 'buyer.message_new',
        accountIds: [thread.buyerAccountId],
        payload: {
          threadId,
          messageId,
          _inAppPayload: { threadId, messageId },
        },
        correlationId: job.id,
      },
    ];
  }

  if (thread.sellerLastReadMessageId && thread.sellerLastReadMessageId >= messageId) {
    return [];
  }
  return [
    {
      eventId: job.id,
      eventKey: 'seller.message_new',
      accountIds: [thread.seller.accountId],
      payload: {
        threadId,
        messageId,
        _inAppPayload: { threadId, messageId },
      },
      correlationId: job.id,
    },
  ];
}

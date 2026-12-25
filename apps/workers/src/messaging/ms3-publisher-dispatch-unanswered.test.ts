import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createTransport } from 'nodemailer';
import type { Job } from 'bullmq';
import { PrismaClient } from '@shopnetic/db';
import { DomainEvent, type NotificationDispatchJob } from '@shopnetic/events';
import { REALTIME_GATEWAY_CHANNEL } from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';
import { createLiveEventPublisher } from '../outbox/live-event-publisher.js';
import { buildMessagingDispatchJobs } from '../outbox/messaging-dispatch.js';
import { processNotificationDispatchJob } from '../notifications/notification-dispatch-processor.js';
import { runMessagingUnansweredReminders } from './unanswered.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const prisma = new PrismaClient();

const silentLogger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
};

describe('MS3 publisher, bell coalescing, and 24h unanswered reminder', () => {
  it('live publisher emits ids-only message.new and message.read to buyer/seller rooms', async () => {
    const publish = vi.fn().mockResolvedValue(1);
    const publisher = createLiveEventPublisher(prisma, { publish }, silentLogger);
    const buyerId = randomUUID();
    const sellerAccountId = randomUUID();
    const memberAccountId = randomUUID();
    const threadId = randomUUID();
    const messageId = randomUUID();

    await publisher.publish({
      id: randomUUID(),
      sourceSchema: 'identity',
      aggregateType: 'messaging_thread',
      aggregateId: threadId,
      eventType: DomainEvent.MESSAGING_MESSAGE_SENT,
      payload: {
        threadId,
        messageId,
        recipientSide: 'seller',
        buyerAccountId: buyerId,
        sellerAccountId,
        // plan/53 SD5: the owner and a member who answers messages.
        sellerAccountIds: [sellerAccountId, memberAccountId],
        body: 'SHOULD_NOT_LEAK',
      },
      createdAt: new Date().toISOString(),
    });

    await publisher.publish({
      id: randomUUID(),
      sourceSchema: 'identity',
      aggregateType: 'messaging_thread',
      aggregateId: threadId,
      eventType: DomainEvent.MESSAGING_THREAD_READ,
      payload: {
        threadId,
        lastReadMessageId: messageId,
        readerSide: 'seller',
        buyerAccountId: buyerId,
        sellerAccountId,
      },
      createdAt: new Date().toISOString(),
    });

    expect(publish).toHaveBeenCalledTimes(3);
    const first = JSON.parse(publish.mock.calls[0]![1] as string) as Record<string, unknown>;
    expect(first).toEqual({
      namespace: '/seller',
      room: `seller:${sellerAccountId}`,
      event: 'message.new',
      data: { threadId, messageId },
    });
    expect(JSON.stringify(first)).not.toContain('SHOULD_NOT_LEAK');

    const toMember = JSON.parse(publish.mock.calls[1]![1] as string) as Record<string, unknown>;
    expect(toMember).toEqual({ ...first, room: `seller:${memberAccountId}` });

    const second = JSON.parse(publish.mock.calls[2]![1] as string) as Record<string, unknown>;
    expect(second).toEqual({
      namespace: '/buyer',
      room: `user:${buyerId}`,
      event: 'message.read',
      data: { threadId, lastReadMessageId: messageId },
    });
  });

  describe.skipIf(!hasDb)(
    'scratch DB dispatch, coalescing, email spy & unanswered reminder',
    () => {
      const buyerId = randomUUID();
      const sellerAcctId = randomUUID();
      const sellerAcctId2 = randomUUID();
      const sellerId = randomUUID();
      const threadId = randomUUID();
      const mutedThreadId = randomUUID();
      const sellerId2 = randomUUID();

      beforeAll(async () => {
        await prisma.account.createMany({
          data: [
            {
              id: buyerId,
              email: `ms3-buyer-${buyerId.slice(0, 6)}@example.com`,
              plane: 'marketplace',
            },
            {
              id: sellerAcctId,
              email: `ms3-seller-${sellerAcctId.slice(0, 6)}@example.com`,
              plane: 'marketplace',
            },
            {
              id: sellerAcctId2,
              email: `ms3-seller2-${sellerAcctId2.slice(0, 6)}@example.com`,
              plane: 'marketplace',
            },
          ],
        });
        await prisma.seller.createMany({
          data: [
            {
              id: sellerId,
              accountId: sellerAcctId,
              legalName: 'MS3 Shop 1',
              country: 'US',
              status: 'approved',
            },
            {
              id: sellerId2,
              accountId: sellerAcctId2,
              legalName: 'MS3 Shop 2',
              country: 'US',
              status: 'approved',
            },
          ],
        });
        await prisma.messageThread.createMany({
          data: [
            {
              id: threadId,
              kind: 'pre_sale',
              buyerAccountId: buyerId,
              sellerId,
            },
            {
              id: mutedThreadId,
              kind: 'pre_sale',
              buyerAccountId: buyerId,
              sellerId: sellerId2,
              buyerMuted: true,
            },
          ],
        });
      });

      afterAll(async () => {
        await prisma.notification.deleteMany({
          where: { accountId: { in: [buyerId, sellerAcctId] } },
        });
        await prisma.notificationDelivery.deleteMany({
          where: { accountId: { in: [buyerId, sellerAcctId] } },
        });
        await prisma.messagingReplyStat.deleteMany({
          where: { threadId: { in: [threadId, mutedThreadId] } },
        });
        await prisma.messageThread.deleteMany({
          where: { id: { in: [threadId, mutedThreadId] } },
        });
        await prisma.seller.deleteMany({ where: { id: { in: [sellerId, sellerId2] } } });
        await prisma.account.deleteMany({
          where: { id: { in: [buyerId, sellerAcctId, sellerAcctId2] } },
        });
        await prisma.$disconnect();
      });

      it('coalesces 3 message_new bells into 1 unread row per thread, skips muted thread, and never sends email', async () => {
        // Muted thread produces 0 dispatch jobs
        const mutedJobs = await buildMessagingDispatchJobs(
          {
            id: randomUUID(),
            sourceSchema: 'identity',
            aggregateType: 'messaging_thread',
            aggregateId: mutedThreadId,
            eventType: DomainEvent.MESSAGING_MESSAGE_SENT,
            payload: {
              threadId: mutedThreadId,
              messageId: randomUUID(),
              recipientSide: 'buyer',
            },
            createdAt: new Date().toISOString(),
          },
          prisma,
        );
        expect(mutedJobs).toHaveLength(0);

        const transporter = createTransport({ jsonTransport: true });
        const sendMail = vi.spyOn(transporter, 'sendMail');
        const processor = processNotificationDispatchJob({
          prisma,
          transporter,
          mailFrom: 'noreply@shopnetic.local',
          smsProvider: { send: vi.fn() },
          logger: createLogger({ service: 'ms3-test' }),
          redisPub: { publish: vi.fn().mockResolvedValue(1) },
        });

        // Dispatch 3 messages on the same thread -> only 1 unread bell row
        for (let i = 0; i < 3; i += 1) {
          const msgId = randomUUID();
          const jobs = await buildMessagingDispatchJobs(
            {
              id: randomUUID(),
              sourceSchema: 'identity',
              aggregateType: 'messaging_thread',
              aggregateId: threadId,
              eventType: DomainEvent.MESSAGING_MESSAGE_SENT,
              payload: { threadId, messageId: msgId, recipientSide: 'buyer' },
              createdAt: new Date().toISOString(),
            },
            prisma,
          );
          expect(jobs).toHaveLength(1);
          await processor({ data: jobs[0]! } as Job<NotificationDispatchJob>);
        }

        const unreadBells = await prisma.notification.findMany({
          where: { accountId: buyerId, type: 'buyer.message_new', readAt: null },
        });
        expect(unreadBells).toHaveLength(1);
        expect(sendMail).not.toHaveBeenCalled();
      });

      it('makes one bell row when several messages are handled at the same moment', async () => {
        const processor = processNotificationDispatchJob({
          prisma,
          transporter: createTransport({ jsonTransport: true }),
          mailFrom: 'noreply@shopnetic.local',
          smsProvider: { send: vi.fn() },
          logger: createLogger({ service: 'ms3-test' }),
          redisPub: { publish: vi.fn().mockResolvedValue(1) },
        });
        // Several rounds: the first one still opens database connections and runs nearly in order.
        for (let round = 0; round < 5; round += 1) {
          await prisma.notification.deleteMany({ where: { accountId: sellerAcctId } });
          await Promise.all(
            Array.from({ length: 6 }, () => {
              const data: NotificationDispatchJob = {
                eventId: randomUUID(),
                eventKey: 'seller.message_new',
                accountIds: [sellerAcctId],
                payload: { threadId, _inAppPayload: { threadId, messageId: randomUUID() } },
                correlationId: randomUUID(),
              };
              return processor({ data } as Job<NotificationDispatchJob>);
            }),
          );
          expect(
            await prisma.notification.count({ where: { accountId: sellerAcctId, readAt: null } }),
          ).toBe(1);
        }
      });

      it('does not remind a seller about a buyer they blocked', async () => {
        const turn = await prisma.messagingReplyStat.create({
          data: { threadId, buyerMessageAt: new Date(Date.now() - 30 * 60 * 60 * 1000) },
        });
        const block = await prisma.messagingBlock.create({
          data: { sellerId, buyerAccountId: buyerId, createdBy: sellerAcctId },
        });
        const add = vi.fn().mockResolvedValue({});
        await runMessagingUnansweredReminders(prisma, { add });
        expect(add).not.toHaveBeenCalled();
        await prisma.messagingBlock.delete({ where: { id: block.id } });
        await prisma.messagingReplyStat.delete({ where: { id: turn.id } });
      });

      it('sends unanswered reminder once per turn >= 24h and ignores < 24h turns', async () => {
        const now = new Date();
        const twentyHoursAgo = new Date(now.getTime() - 20 * 60 * 60 * 1000);
        const twentySixHoursAgo = new Date(now.getTime() - 26 * 60 * 60 * 1000);

        const youngTurnId = randomUUID();
        const dueTurnId = randomUUID();

        await prisma.messagingReplyStat.createMany({
          data: [
            { id: youngTurnId, threadId: mutedThreadId, buyerMessageAt: twentyHoursAgo },
            { id: dueTurnId, threadId, buyerMessageAt: twentySixHoursAgo },
          ],
        });

        const add = vi.fn().mockResolvedValue({});
        const firstRun = await runMessagingUnansweredReminders(prisma, { add }, now);
        expect(firstRun.reminded).toBe(1);
        expect(add).toHaveBeenCalledTimes(1);
        expect(add.mock.calls[0]![1]).toMatchObject({
          eventKey: 'seller.message_unanswered',
          accountIds: [sellerAcctId],
          payload: { threadId },
        });

        // Second run does not re-send for the same turn
        const secondRun = await runMessagingUnansweredReminders(prisma, { add }, now);
        expect(secondRun.reminded).toBe(0);
        expect(add).toHaveBeenCalledTimes(1);
      });
    },
  );

  it('uses REALTIME_GATEWAY_CHANNEL constant', () => {
    expect(REALTIME_GATEWAY_CHANNEL).toBeTruthy();
  });
});

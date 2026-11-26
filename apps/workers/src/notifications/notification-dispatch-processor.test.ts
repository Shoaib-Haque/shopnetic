import { describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import type { Transporter } from 'nodemailer';
import type { PrismaClient } from '@shopnetic/db';
import type { NotificationDispatchJob } from '@shopnetic/events';
import type { Logger } from '@shopnetic/observability';
import {
  isWithinQuietHours,
  processNotificationDispatchJob,
} from './notification-dispatch-processor.js';
import type { SmsProvider } from './sms-provider.js';

describe('notification-dispatch-processor', () => {
  it('handles overnight quiet hours correctly', () => {
    const at23Utc = new Date('2026-11-26T23:30:00Z');
    const at12Utc = new Date('2026-11-26T12:00:00Z');
    expect(isWithinQuietHours(at23Utc, '22:00', '07:00', 'UTC')).toBe(true);
    expect(isWithinQuietHours(at12Utc, '22:00', '07:00', 'UTC')).toBe(false);
  });

  it('enforces (eventId, accountId, channel) idempotency and defers during quiet hours', async () => {
    const upsertDelivery = vi.fn().mockResolvedValue({ id: 'del-1', attemptCount: 1 });
    const updateDelivery = vi.fn().mockResolvedValue({});
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-1' });

    const prisma = {
      account: {
        findUnique: vi.fn().mockResolvedValue({ id: 'acc-1', email: 'buyer@shopnetic.test' }),
      },
      notificationPreference: {
        findMany: vi.fn().mockResolvedValue([
          {
            accountId: 'acc-1',
            eventKey: 'order.placed',
            channel: 'email',
            enabled: true,
            quietHoursStart: '22:00',
            quietHoursEnd: '07:00',
            timezone: 'UTC',
          },
        ]),
      },
      notificationDelivery: {
        // in_app already sent (idempotent skip), email not sent yet (deferred by quiet hours)
        findUnique: vi
          .fn()
          .mockImplementation(
            async ({ where }: { where: { eventId_accountId_channel: { channel: string } } }) => {
              if (where.eventId_accountId_channel.channel === 'in_app') {
                return { id: 'del-inapp', status: 'sent' };
              }
              return null;
            },
          ),
        findFirst: vi.fn().mockResolvedValue(null),
        upsert: upsertDelivery,
        update: updateDelivery,
      },
      notificationTemplate: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      pushSubscription: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as object as PrismaClient;

    const handler = processNotificationDispatchJob({
      prisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
      now: () => new Date('2026-11-26T23:15:00Z'),
    });

    await handler({
      data: {
        eventId: 'evt-1',
        eventKey: 'order.placed',
        accountIds: ['acc-1'],
        payload: { orderNumber: 'SN-100' },
      },
    } as object as Job<NotificationDispatchJob>);

    expect(sendMail).not.toHaveBeenCalled();
    expect(upsertDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ status: 'deferred', channel: 'email' }),
      }),
    );
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import type { Transporter } from 'nodemailer';
import type { PrismaClient } from '@shopnetic/db';
import type { NotificationDispatchJob } from '@shopnetic/events';
import type { Logger } from '@shopnetic/observability';
import {
  computeQuietHoursEndDelayMs,
  isWithinQuietHours,
  processNotificationDispatchJob,
} from './notification-dispatch-processor.js';
import type { SmsProvider } from './sms-provider.js';

function makeBasePrisma(overrides: Record<string, unknown> = {}) {
  return {
    account: {
      findUnique: vi.fn().mockResolvedValue({ id: 'acc-1', email: 'buyer@shopnetic.test' }),
    },
    notificationPreference: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    notificationDelivery: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({ id: 'del-1', attemptCount: 1 }),
      update: vi.fn().mockResolvedValue({}),
    },
    notificationTemplate: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    notification: {
      create: vi
        .fn()
        .mockResolvedValue({ id: 'notif-1', createdAt: new Date('2026-11-27T10:00:00Z') }),
      count: vi.fn().mockResolvedValue(1),
    },
    pushSubscription: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    ...overrides,
  } as object as PrismaClient;
}

describe('notification-dispatch-processor (Batch 5)', () => {
  it('handles overnight quiet hours and computes delay until quietHoursEnd', () => {
    const at23Utc = new Date('2026-11-26T23:30:00Z');
    const at12Utc = new Date('2026-11-26T12:00:00Z');
    expect(isWithinQuietHours(at23Utc, '22:00', '07:00', 'UTC')).toBe(true);
    expect(isWithinQuietHours(at12Utc, '22:00', '07:00', 'UTC')).toBe(false);

    // 23:30 -> 07:00 is 7h30m = 450m + 1m buffer = 451m
    expect(computeQuietHoursEndDelayMs(at23Utc, '22:00', '07:00', 'UTC')).toBe(451 * 60 * 1000);
  });

  it('sends transactional email even when email preference is switched off, while skipping disabled in_app/push', async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-1' });
    const createNotif = vi.fn();
    const prisma = makeBasePrisma({
      notificationPreference: {
        findMany: vi.fn().mockResolvedValue([
          {
            accountId: 'acc-1',
            eventKey: 'buyer.parcel_picked_up',
            channel: 'email',
            enabled: false,
          },
          {
            accountId: 'acc-1',
            eventKey: 'buyer.parcel_picked_up',
            channel: 'in_app',
            enabled: false,
          },
          {
            accountId: 'acc-1',
            eventKey: 'buyer.parcel_picked_up',
            channel: 'push',
            enabled: false,
          },
        ]),
      },
      notification: { create: createNotif, count: vi.fn().mockResolvedValue(0) },
      notificationTemplate: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'tpl-1',
          version: 2,
          subject: 'V2 {{orderNumber}} on its way',
          bodyTemplate: 'V2 body for {{orderNumber}}',
        }),
      },
    });

    const handler = processNotificationDispatchJob({
      prisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
    });

    await handler({
      data: {
        eventId: 'evt-1',
        eventKey: 'buyer.parcel_picked_up',
        accountIds: ['acc-1'],
        payload: { orderNumber: 'SN-100', sellerName: 'Shop A' },
      },
    } as object as Job<NotificationDispatchJob>);

    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'V2 SN-100 on its way',
        text: 'V2 body for SN-100',
      }),
    );
    expect(createNotif).not.toHaveBeenCalled();
  });

  it('defers push during quiet hours and enqueues delayed dispatch, while sending transactional email immediately', async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-1' });
    const upsertDelivery = vi.fn().mockResolvedValue({ id: 'del-1', attemptCount: 1 });
    const queueAdd = vi.fn().mockResolvedValue({});

    const prisma = makeBasePrisma({
      notificationPreference: {
        findMany: vi.fn().mockResolvedValue([
          {
            accountId: 'acc-1',
            eventKey: 'buyer.parcel_picked_up',
            channel: 'push',
            enabled: true,
            quietHoursStart: '22:00',
            quietHoursEnd: '07:00',
            timezone: 'UTC',
          },
        ]),
      },
      notificationDelivery: {
        findUnique: vi.fn().mockResolvedValue(null),
        findFirst: vi.fn().mockResolvedValue(null),
        upsert: upsertDelivery,
        update: vi.fn().mockResolvedValue({}),
      },
    });

    const handler = processNotificationDispatchJob({
      prisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
      dispatchQueue: { add: queueAdd },
      now: () => new Date('2026-11-26T23:30:00Z'),
    });

    await handler({
      data: {
        eventId: 'evt-qh',
        eventKey: 'buyer.parcel_picked_up',
        accountIds: ['acc-1'],
        payload: {
          orderNumber: 'SN-QH',
          _fallbackSubject: 'Order SN-QH is on its way',
          _fallbackText: 'Fallback body',
        },
      },
    } as object as Job<NotificationDispatchJob>);

    // Transactional email is NOT deferred in quiet hours and falls back to code text when no DB template exists
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Order SN-QH is on its way',
        text: 'Fallback body',
      }),
    );
    // Push IS deferred and scheduled after quiet hours end
    expect(upsertDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ status: 'deferred', channel: 'push' }),
      }),
    );
    expect(queueAdd).toHaveBeenCalledWith(
      'dispatch-deferred',
      expect.objectContaining({ eventId: 'evt-qh', eventKey: 'buyer.parcel_picked_up' }),
      expect.objectContaining({ delay: 451 * 60 * 1000 }),
    );
  });

  it('blocks marketing events on opt-out, enforces idempotency, and strips deliveryCode', async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-1' });

    // 1. Marketing opt-out blocks email & push
    const optOutPrisma = makeBasePrisma({
      notificationPreference: {
        findMany: vi.fn().mockResolvedValue([
          { accountId: 'acc-1', eventKey: 'campaign.promo', channel: 'email', enabled: false },
          { accountId: 'acc-1', eventKey: 'campaign.promo', channel: 'push', enabled: false },
          { accountId: 'acc-1', eventKey: 'campaign.promo', channel: 'sms', enabled: false },
        ]),
      },
    });
    const optOutHandler = processNotificationDispatchJob({
      prisma: optOutPrisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
    });
    await optOutHandler({
      data: {
        eventId: 'evt-mkt',
        eventKey: 'campaign.promo',
        accountIds: ['acc-1'],
        payload: { title: 'Sale' },
      },
    } as object as Job<NotificationDispatchJob>);
    expect(sendMail).not.toHaveBeenCalled();

    // 1b. Disabling only email on marketing does NOT block SMS/push
    const smsSend = vi.fn().mockResolvedValue({ messageId: 'sms-1' });
    const partialMarketingPrisma = makeBasePrisma({
      notificationPreference: {
        findMany: vi.fn().mockResolvedValue([
          { accountId: 'acc-1', eventKey: 'campaign.promo', channel: 'email', enabled: false },
          { accountId: 'acc-1', eventKey: 'campaign.promo', channel: 'sms', enabled: true },
        ]),
      },
    });
    const partialHandler = processNotificationDispatchJob({
      prisma: partialMarketingPrisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: smsSend } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
    });
    await partialHandler({
      data: {
        eventId: 'evt-mkt-partial',
        eventKey: 'campaign.promo',
        accountIds: ['acc-1'],
        payload: { title: 'Sale', _fallbackText: 'Sale text' },
      },
    } as object as Job<NotificationDispatchJob>);
    expect(sendMail).not.toHaveBeenCalled();
    expect(smsSend).toHaveBeenCalledTimes(1);

    // 2. Idempotency + deliveryCode stripping
    const sentChannels = new Set<string>();
    const idemPrisma = makeBasePrisma({
      notificationDelivery: {
        findUnique: vi.fn(
          async ({ where }: { where: { eventId_accountId_channel: { channel: string } } }) =>
            sentChannels.has(where.eventId_accountId_channel.channel)
              ? { id: 'del-sent', status: 'sent' }
              : null,
        ),
        findFirst: vi.fn().mockResolvedValue(null),
        upsert: vi.fn(async ({ create }: { create: { channel: string } }) => {
          sentChannels.add(create.channel);
          return { id: `del-${create.channel}`, attemptCount: 1 };
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      notificationTemplate: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'tpl-1',
          version: 1,
          subject: 'Order {{orderNumber}}',
          bodyTemplate: 'Code={{deliveryCode}} Order={{orderNumber}}',
        }),
      },
    });
    const idemHandler = processNotificationDispatchJob({
      prisma: idemPrisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
    });
    const job = {
      data: {
        eventId: 'evt-idem',
        eventKey: 'buyer.parcel_picked_up',
        accountIds: ['acc-1'],
        payload: { orderNumber: 'SN-55', deliveryCode: '999999' },
      },
    } as object as Job<NotificationDispatchJob>;

    await idemHandler(job);
    await idemHandler(job);

    expect(sendMail).toHaveBeenCalledTimes(1);
    const mailArg = sendMail.mock.calls[0]![0] as { text: string };
    expect(mailArg.text).not.toContain('999999');
    expect(mailArg.text).toBe('Code= Order=SN-55');
  });
});

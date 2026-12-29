import { describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import type { Transporter } from 'nodemailer';
import type { PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import type { NotificationDispatchJob } from '@shopnetic/events';
import type { Logger } from '@shopnetic/observability';
import { buildOrderDispatchJobs } from '../orders/order-dispatch.js';
import type { NoticeParcel, NoticeReader } from '../orders/order-notices.js';

const { sendNotificationMock, setVapidDetailsMock } = vi.hoisted(() => ({
  sendNotificationMock: vi.fn(),
  setVapidDetailsMock: vi.fn(),
}));

vi.mock('web-push', () => ({
  sendNotification: sendNotificationMock,
  setVapidDetails: setVapidDetailsMock,
}));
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

  it('while the mail server hangs, only the first notice waits for it; every bell goes out', async () => {
    const noAnswer = Object.assign(new Error('Greeting never received'), { code: 'ETIMEDOUT' });
    const sendMail = vi.fn().mockRejectedValue(noAnswer);
    const prisma = makeBasePrisma();
    const run = processNotificationDispatchJob({
      prisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
    });
    for (let i = 0; i < 4; i += 1) {
      const job = {
        id: `job-${i}`,
        name: 'dispatch',
        data: {
          eventId: `evt-${i}`,
          eventKey: 'buyer.order_shipped',
          accountIds: ['acc-1'],
          payload: { orderNumber: `SN-${i}` },
        },
      } as object as Job<NotificationDispatchJob>;
      // The job still fails, so its email is tried again later.
      await expect(run(job)).rejects.toThrow();
    }
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(prisma.notification.create).toHaveBeenCalledTimes(4);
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

  it('keeps the end time of a push held back by quiet hours, and drops it after that (plan/49 CM-T38)', async () => {
    sendNotificationMock.mockReset();
    const queueAdd = vi.fn().mockResolvedValue({});
    const updateDelivery = vi.fn().mockResolvedValue({});
    const prisma = makeBasePrisma({
      notificationPreference: {
        findMany: vi.fn().mockResolvedValue([
          {
            accountId: 'acc-1',
            eventKey: 'buyer.campaign_started',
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
        upsert: vi.fn().mockResolvedValue({ id: 'del-1', attemptCount: 1 }),
        update: updateDelivery,
      },
      pushSubscription: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 's1', endpoint: 'https://push.test/1', p256dh: 'p', auth: 'a' },
          ]),
        update: vi.fn().mockResolvedValue({}),
      },
    });
    let now = new Date('2026-11-26T23:30:00Z');
    const handler = processNotificationDispatchJob({
      prisma,
      transporter: { sendMail: vi.fn() } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
      dispatchQueue: { add: queueAdd },
      vapid: { publicKey: 'pub', privateKey: 'priv', subject: 'mailto:x@shopnetic.test' },
      now: () => now,
    });
    const run = async (pushExpiresAt: string): Promise<void> => {
      now = new Date('2026-11-26T23:30:00Z');
      queueAdd.mockClear();
      const data = {
        eventId: 'evt-cm',
        eventKey: 'buyer.campaign_started',
        accountIds: ['acc-1'],
        payload: { campaignName: 'Sale', _skipInApp: true },
        pushExpiresAt,
      };
      await handler({ data } as object as Job<NotificationDispatchJob>);
      expect(sendNotificationMock).not.toHaveBeenCalled();
      expect(queueAdd).toHaveBeenCalledTimes(1);
      // The held-back job runs when quiet hours are over.
      now = new Date('2026-11-27T07:01:00Z');
      await handler({
        data: queueAdd.mock.calls[0]?.[1],
      } as object as Job<NotificationDispatchJob>);
    };

    await run('2026-11-27T06:00:00.000Z');
    expect(sendNotificationMock).not.toHaveBeenCalled();
    expect(updateDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'failed', lastError: 'push expired' } }),
    );

    await run('2026-11-27T08:01:00.000Z');
    expect(sendNotificationMock).toHaveBeenCalledTimes(1);
    expect(sendNotificationMock.mock.calls[0]?.[2]).toMatchObject({ TTL: 3600 });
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
        payload: { title: 'Sale', phone: '+15551234567', _fallbackText: 'Sale text' },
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

  it('sends Web Push with TTL=86400, urgency=normal, safe {title,body,url} payload, revokes on 410, and skips when no active subscription', async () => {
    sendNotificationMock.mockReset();
    setVapidDetailsMock.mockReset();
    sendNotificationMock
      .mockResolvedValueOnce({ statusCode: 201, headers: {}, body: '' })
      .mockRejectedValueOnce({ statusCode: 410 });

    const revokeUpdate = vi.fn().mockResolvedValue({});
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-1' });
    const prisma = makeBasePrisma({
      pushSubscription: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'sub-ok',
            endpoint: 'https://fcm.googleapis.com/fcm/send/ok',
            p256dh: 'k1',
            auth: 'a1',
          },
          {
            id: 'sub-gone',
            endpoint: 'https://fcm.googleapis.com/fcm/send/gone',
            p256dh: 'k2',
            auth: 'a2',
          },
        ]),
        update: revokeUpdate,
      },
    });

    const handler = processNotificationDispatchJob({
      prisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
      vapid: {
        publicKey: 'pub',
        privateKey: 'priv',
        subject: 'mailto:no-reply@shopnetic.local',
      },
    });

    await handler({
      data: {
        eventId: 'evt-push',
        eventKey: 'buyer.parcel_picked_up',
        accountIds: ['acc-1'],
        payload: {
          orderNumber: 'SN-PUSH-1',
          url: '/en/account/orders/SN-PUSH-1',
          deliveryCode: 'SECRET_123',
          _fallbackSubject: 'Order SN-PUSH-1 is on its way',
          _fallbackText: 'Your parcel is on its way.',
        },
      },
    } as object as Job<NotificationDispatchJob>);

    expect(sendNotificationMock).toHaveBeenCalledTimes(2);
    const [, rawPayload, pushOpts] = sendNotificationMock.mock.calls[0]!;
    expect(pushOpts).toEqual({ TTL: 86400, urgency: 'normal' });
    const parsed = JSON.parse(rawPayload as string);
    expect(parsed).toEqual({
      title: 'Order SN-PUSH-1 is on its way',
      body: 'Your parcel is on its way.',
      url: '/en/account/orders/SN-PUSH-1',
    });
    expect(rawPayload).not.toContain('SECRET_123');
    expect(revokeUpdate).toHaveBeenCalledWith({
      where: { id: 'sub-gone' },
      data: { revokedAt: expect.any(Date) },
    });

    // No active subscriptions -> push skipped cleanly
    sendNotificationMock.mockClear();
    const noSubHandler = processNotificationDispatchJob({
      prisma: makeBasePrisma({
        pushSubscription: { findMany: vi.fn().mockResolvedValue([]) },
      }),
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
      vapid: {
        publicKey: 'pub',
        privateKey: 'priv',
        subject: 'mailto:no-reply@shopnetic.local',
      },
    });
    await noSubHandler({
      data: {
        eventId: 'evt-no-sub',
        eventKey: 'buyer.parcel_picked_up',
        accountIds: ['acc-1'],
        payload: { orderNumber: 'SN-2' },
      },
    } as object as Job<NotificationDispatchJob>);
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it('resolves parent event preferences and stores parent notification type for case keys', async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    const notifCreate = vi.fn().mockResolvedValue({ id: 'n-case-1', createdAt: new Date() });
    const prisma = makeBasePrisma({
      notificationPreference: {
        findMany: vi.fn().mockResolvedValue([
          // Parent key disables in_app, while email stays locked on
          {
            accountId: 'acc-1',
            eventKey: 'buyer.order_cancelled',
            channel: 'in_app',
            enabled: false,
          },
        ]),
      },
      notification: {
        create: notifCreate,
        count: vi.fn().mockResolvedValue(0),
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
        eventId: 'evt-case-1',
        eventKey: 'buyer.order_cancelled.by_buyer_card',
        accountIds: ['acc-1'],
        payload: {
          orderNumber: 'SN-2026-99',
          sellerName: 'Acme',
          _fallbackSubject: 'Cancelled',
          _fallbackText: 'Cancelled body',
        },
      },
    } as object as Job<NotificationDispatchJob>);

    expect(notifCreate).not.toHaveBeenCalled();
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('skips SMS without a phone number and avoids rethrowing push error after partial device delivery', async () => {
    const smsSend = vi.fn().mockResolvedValue({ messageId: 'sms-1' });
    const warn = vi.fn();
    sendNotificationMock.mockReset();
    sendNotificationMock
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(Object.assign(new Error('Push gateway 500'), { statusCode: 500 }));

    const prisma = makeBasePrisma({
      pushSubscription: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'sub-ok', endpoint: 'https://push.test/ok', p256dh: 'k1', auth: 'a1' },
          { id: 'sub-500', endpoint: 'https://push.test/500', p256dh: 'k2', auth: 'a2' },
        ]),
      },
      notificationPreference: {
        findMany: vi.fn().mockResolvedValue([
          {
            accountId: 'acc-1',
            eventKey: 'buyer.parcel_picked_up',
            channel: 'sms',
            enabled: true,
          },
        ]),
      },
    });

    const handler = processNotificationDispatchJob({
      prisma,
      transporter: { sendMail: vi.fn().mockResolvedValue({}) } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: smsSend } as object as SmsProvider,
      logger: { info: vi.fn(), warn, error: vi.fn() } as object as Logger,
      vapid: {
        publicKey: 'pub',
        privateKey: 'priv',
        subject: 'mailto:no-reply@shopnetic.local',
      },
    });

    await handler({
      data: {
        eventId: 'evt-low-9-13',
        eventKey: 'buyer.parcel_picked_up.card',
        accountIds: ['acc-1'],
        payload: { orderNumber: 'SN-2026-100', sellerName: 'Acme' },
      },
    } as object as Job<NotificationDispatchJob>);

    expect(smsSend).not.toHaveBeenCalled();
    expect(sendNotificationMock).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'sms' }),
      'skipping sms notification without phone number',
    );
  });
});

describe('account deletion emails (plan/43 BM3b)', () => {
  const run = async (account: { id: string; email: string }, emailTo?: string) => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-1' });
    const handler = processNotificationDispatchJob({
      prisma: makeBasePrisma({ account: { findUnique: vi.fn().mockResolvedValue(account) } }),
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
    });
    await handler({
      data: {
        eventId: 'account-deleted:acc-1',
        eventKey: 'buyer.account_deletion.done',
        accountIds: [account.id],
        payload: {
          locale: 'en',
          _skipInApp: true,
          _fallbackSubject: 'Your Shopnetic account is deleted',
          _fallbackText: 'Your Shopnetic account is deleted.',
        },
        ...(emailTo ? { emailTo } : {}),
      },
    } as object as Job<NotificationDispatchJob>);
    return sendMail;
  };
  const gone = { id: 'acc-1', email: 'deleted-acc-1@anonymized.invalid' };

  it('"done" goes to the address read before clearing', async () => {
    const sendMail = await run(gone, 'ana@example.test');
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'ana@example.test',
        subject: 'Your Shopnetic account is deleted',
      }),
    );
  });

  it('never mails an anonymized address', async () => {
    expect(await run(gone)).not.toHaveBeenCalled();
  });
});

describe('invoice and credit note email attachments (plan/46 INV2b)', () => {
  const SUB_ID = '00000000-0000-4000-8000-000000000101';
  const ORDER_ID = '00000000-0000-4000-8000-000000000102';
  const REFUND_ID = '00000000-0000-4000-8000-000000000103';
  const BUYER_ID = '00000000-0000-4000-8000-000000000104';

  function makeNoticeReader(over: Partial<NoticeParcel> = {}): NoticeReader {
    const parcel: NoticeParcel = {
      subOrderId: SUB_ID,
      orderNumber: 'SN-261209-ATTACH1',
      isCard: true,
      totalMinor: 2023,
      currency: 'USD',
      sellerName: 'Acme Shop',
      shipBy: null,
      autoAccepted: false,
      cancelledBy: null,
      cancelReason: null,
      items: [{ title: 'Classic Cotton Tee', qty: 1 }],
      buyerEmail: 'buyer@shopnetic.test',
      sellerEmail: 'seller@shopnetic.test',
      buyerAccountId: BUYER_ID,
      sellerAccountId: '00000000-0000-4000-8000-000000000105',
      ...over,
    };
    return {
      parcel: async () => parcel,
      parcelsOfOrder: async () => [parcel],
      orderAdmins: async () => [],
    };
  }

  const links = {
    buyerOrder: (n: string) => `https://shop.test/orders/${n}`,
    sellerOrder: (id: string) => `https://seller.test/orders/${id}`,
    sellerOrdersToPack: () => 'https://seller.test/orders?tab=to_pack',
    adminDeliveries: () => 'https://admin.test/deliveries',
  };

  it('picked_up card attaches invoice PDF and strips _attachDocument from in_app/push', async () => {
    const jobs = await buildOrderDispatchJobs(
      {
        id: 'evt-pickup-card',
        sourceSchema: 'orders',
        aggregateType: 'sub_order',
        aggregateId: SUB_ID,
        eventType: DomainEvent.SUBORDER_PICKED_UP,
        payload: { orderId: ORDER_ID, subOrderId: SUB_ID },
        createdAt: '2026-12-09T10:00:00.000Z',
      },
      makeNoticeReader({ isCard: true }),
      links,
    );
    expect(jobs).toHaveLength(1);
    const pdfBytes = Buffer.from('%PDF-1.4\ninvoice-42\n');
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-inv-1' });
    const createNotif = vi
      .fn()
      .mockResolvedValue({ id: 'n-1', createdAt: new Date('2026-12-09T10:00:00Z') });
    const prisma = makeBasePrisma({
      notification: { create: createNotif, count: vi.fn().mockResolvedValue(1) },
      pushSubscription: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 'p-1', endpoint: 'https://push.test/1', p256dh: 'k', auth: 'a' },
          ]),
      },
    });
    const handler = processNotificationDispatchJob({
      prisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
      vapid: { publicKey: 'pub', privateKey: 'priv', subject: 'mailto:a@b.test' },
      findDocument: async () => ({
        number: 'SN-INV-2026-000042',
        pdfKey: 'documents/invoices/2026/SN-INV-2026-000042.pdf',
      }),
      storage: { readBuffer: async () => pdfBytes },
    });

    await handler({ data: jobs[0]! } as object as Job<NotificationDispatchJob>);

    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0]?.[0]).toMatchObject({
      attachments: [
        {
          filename: 'SN-INV-2026-000042.pdf',
          content: pdfBytes,
          contentType: 'application/pdf',
        },
      ],
    });
    const inAppArg = createNotif.mock.calls[0]?.[0]?.data?.payload as Record<string, unknown>;
    expect(inAppArg['_attachDocument']).toBeUndefined();
    expect(inAppArg['_docWaitSince']).toBeUndefined();
    const pushArg = JSON.parse(String(sendNotificationMock.mock.calls.at(-1)?.[1])) as Record<
      string,
      unknown
    >;
    expect(pushArg['_attachDocument']).toBeUndefined();
  });

  it('picked_up COD has no attachment; delivered COD attaches invoice; delivered card has no attachment', async () => {
    const pickupCod = await buildOrderDispatchJobs(
      {
        id: 'evt-pickup-cod',
        sourceSchema: 'orders',
        aggregateType: 'sub_order',
        aggregateId: SUB_ID,
        eventType: DomainEvent.SUBORDER_PICKED_UP,
        payload: { orderId: ORDER_ID, subOrderId: SUB_ID },
        createdAt: '2026-12-09T10:00:00.000Z',
      },
      makeNoticeReader({ isCard: false }),
      links,
    );
    expect(pickupCod[0]?.payload['_attachDocument']).toBeUndefined();

    const deliveredCard = await buildOrderDispatchJobs(
      {
        id: 'evt-deliv-card',
        sourceSchema: 'orders',
        aggregateType: 'sub_order',
        aggregateId: SUB_ID,
        eventType: DomainEvent.SUBORDER_DELIVERED,
        payload: { orderId: ORDER_ID, subOrderId: SUB_ID },
        createdAt: '2026-12-09T11:00:00.000Z',
      },
      makeNoticeReader({ isCard: true }),
      links,
    );
    expect(deliveredCard[0]?.payload['_attachDocument']).toBeUndefined();

    const deliveredCod = await buildOrderDispatchJobs(
      {
        id: 'evt-deliv-cod',
        sourceSchema: 'orders',
        aggregateType: 'sub_order',
        aggregateId: SUB_ID,
        eventType: DomainEvent.SUBORDER_DELIVERED,
        payload: { orderId: ORDER_ID, subOrderId: SUB_ID },
        createdAt: '2026-12-09T11:00:00.000Z',
      },
      makeNoticeReader({ isCard: false }),
      links,
    );
    expect(deliveredCod[0]?.payload['_attachDocument']).toEqual({
      kind: 'invoice',
      subOrderId: SUB_ID,
    });

    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-cod' });
    const handler = processNotificationDispatchJob({
      prisma: makeBasePrisma(),
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
      findDocument: async () => ({
        number: 'SN-INV-2026-000043',
        pdfKey: 'documents/invoices/2026/SN-INV-2026-000043.pdf',
      }),
      storage: { readBuffer: async () => Buffer.from('%PDF-cod') },
    });

    await handler({ data: pickupCod[0]! } as object as Job<NotificationDispatchJob>);
    expect(sendMail.mock.calls[0]?.[0]?.attachments).toBeUndefined();

    await handler({ data: deliveredCod[0]! } as object as Job<NotificationDispatchJob>);
    expect(sendMail.mock.calls[1]?.[0]?.attachments?.[0]?.filename).toBe('SN-INV-2026-000043.pdf');
  });

  it('refunded attaches credit note by refundId and falls back to latestRefundId when omitted', async () => {
    const withRefundId = await buildOrderDispatchJobs(
      {
        id: 'evt-ref-1',
        sourceSchema: 'orders',
        aggregateType: 'sub_order',
        aggregateId: SUB_ID,
        eventType: DomainEvent.PAYMENT_REFUNDED,
        payload: { orderId: ORDER_ID, subOrderId: SUB_ID, amountMinor: 2023, refundId: REFUND_ID },
        createdAt: '2026-12-09T12:00:00.000Z',
      },
      makeNoticeReader(),
      links,
    );
    expect(withRefundId[0]?.payload['_attachDocument']).toEqual({
      kind: 'credit_note',
      subOrderId: SUB_ID,
      refundId: REFUND_ID,
    });

    const fallbackRefundId = '00000000-0000-4000-8000-000000000199';
    const withoutRefundId = await buildOrderDispatchJobs(
      {
        id: 'evt-ref-old',
        sourceSchema: 'orders',
        aggregateType: 'sub_order',
        aggregateId: SUB_ID,
        eventType: DomainEvent.PAYMENT_REFUNDED,
        payload: { orderId: ORDER_ID, subOrderId: SUB_ID, amountMinor: 2023 },
        createdAt: '2026-12-09T12:00:00.000Z',
      },
      makeNoticeReader({ latestRefundId: fallbackRefundId }),
      links,
    );
    expect(withoutRefundId[0]?.payload['_attachDocument']).toEqual({
      kind: 'credit_note',
      subOrderId: SUB_ID,
      refundId: fallbackRefundId,
    });

    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-cn' });
    const handler = processNotificationDispatchJob({
      prisma: makeBasePrisma(),
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
      findDocument: async (ref) =>
        ref.kind === 'credit_note' && ref.refundId === REFUND_ID
          ? {
              number: 'SN-CN-2026-000007',
              pdfKey: 'documents/credit-notes/2026/SN-CN-2026-000007.pdf',
            }
          : null,
      storage: { readBuffer: async () => Buffer.from('%PDF-cn') },
    });
    await handler({ data: withRefundId[0]! } as object as Job<NotificationDispatchJob>);
    expect(sendMail.mock.calls[0]?.[0]?.attachments?.[0]?.filename).toBe('SN-CN-2026-000007.pdf');
  });

  it('defers email 60s when document is not ready (in_app sent once only), then attaches on retry', async () => {
    const jobs = await buildOrderDispatchJobs(
      {
        id: 'evt-wait-1',
        sourceSchema: 'orders',
        aggregateType: 'sub_order',
        aggregateId: SUB_ID,
        eventType: DomainEvent.SUBORDER_PICKED_UP,
        payload: { orderId: ORDER_ID, subOrderId: SUB_ID },
        createdAt: '2026-12-09T10:00:00.000Z',
      },
      makeNoticeReader({ isCard: true }),
      links,
    );

    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-retry' });
    const createNotif = vi
      .fn()
      .mockResolvedValue({ id: 'n-wait', createdAt: new Date('2026-12-09T10:00:00Z') });
    const deliveryUpsert = vi.fn().mockResolvedValue({ id: 'del-w', attemptCount: 1 });
    const addQueue = vi.fn().mockResolvedValue(undefined);
    let docReady = false;

    const handler = processNotificationDispatchJob({
      prisma: makeBasePrisma({
        notification: { create: createNotif, count: vi.fn().mockResolvedValue(1) },
        notificationDelivery: {
          findUnique: vi.fn().mockResolvedValue(null),
          findFirst: vi.fn().mockResolvedValue(null),
          upsert: deliveryUpsert,
          update: vi.fn().mockResolvedValue({}),
        },
      }),
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
      dispatchQueue: { add: addQueue },
      findDocument: async () =>
        docReady
          ? {
              number: 'SN-INV-2026-000050',
              pdfKey: 'documents/invoices/2026/SN-INV-2026-000050.pdf',
            }
          : null,
      storage: { readBuffer: async () => Buffer.from('%PDF-ready') },
      now: () => new Date('2026-12-09T10:01:00.000Z'),
    });

    await handler({ data: jobs[0]! } as object as Job<NotificationDispatchJob>);

    expect(sendMail).not.toHaveBeenCalled();
    expect(createNotif).toHaveBeenCalledTimes(1);
    expect(deliveryUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ channel: 'email', status: 'deferred' }),
      }),
    );
    expect(addQueue).toHaveBeenCalledTimes(1);
    const readdedData = addQueue.mock.calls[0]?.[1] as NotificationDispatchJob;
    const readdedOpts = addQueue.mock.calls[0]?.[2];
    expect(readdedOpts).toMatchObject({
      delay: 60_000,
      jobId: `evt-wait-1_${BUYER_ID}_doc_0`,
    });
    expect(readdedData.payload['_onlyChannel']).toBe('email');

    // Run re-added job after document is stored: email sends with attachment, in_app still 1 total
    docReady = true;
    await handler({ data: readdedData } as object as Job<NotificationDispatchJob>);
    expect(createNotif).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0]?.[0]?.attachments?.[0]?.filename).toBe('SN-INV-2026-000050.pdf');
  });

  it('sends without attachment and warns after 15 minutes wait or when storage read fails', async () => {
    const jobs = await buildOrderDispatchJobs(
      {
        id: 'evt-timeout-1',
        sourceSchema: 'orders',
        aggregateType: 'sub_order',
        aggregateId: SUB_ID,
        eventType: DomainEvent.SUBORDER_PICKED_UP,
        payload: { orderId: ORDER_ID, subOrderId: SUB_ID },
        createdAt: '2026-12-09T10:00:00.000Z',
      },
      makeNoticeReader({ isCard: true }),
      links,
    );

    const warn = vi.fn();
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-timeout' });
    const addQueue = vi.fn();

    const handlerTimeout = processNotificationDispatchJob({
      prisma: makeBasePrisma(),
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn, error: vi.fn() } as object as Logger,
      dispatchQueue: { add: addQueue },
      findDocument: async () => null,
      now: () => new Date('2026-12-09T10:15:00.000Z'),
    });

    await handlerTimeout({
      data: {
        ...jobs[0]!,
        payload: {
          ...jobs[0]!.payload,
          _docWaitSince: '2026-12-09T10:00:00.000Z',
          _onlyChannel: 'email',
        },
      },
    } as object as Job<NotificationDispatchJob>);

    expect(addQueue).not.toHaveBeenCalled();
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0]?.[0]?.attachments).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.any(Object),
      'document not ready; email sent without it',
    );

    // Storage read failure -> still sends email without attachment
    const warnRead = vi.fn();
    const sendMailRead = vi.fn().mockResolvedValue({ messageId: 'smtp-read-err' });
    const handlerReadFail = processNotificationDispatchJob({
      prisma: makeBasePrisma(),
      transporter: { sendMail: sendMailRead } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: warnRead, error: vi.fn() } as object as Logger,
      findDocument: async () => ({
        number: 'SN-INV-2026-000099',
        pdfKey: 'documents/invoices/2026/SN-INV-2026-000099.pdf',
      }),
      storage: {
        readBuffer: async () => {
          throw new Error('s3 down');
        },
      },
    });
    await handlerReadFail({ data: jobs[0]! } as object as Job<NotificationDispatchJob>);
    expect(sendMailRead).toHaveBeenCalledTimes(1);
    expect(sendMailRead.mock.calls[0]?.[0]?.attachments).toBeUndefined();
    expect(warnRead).toHaveBeenCalled();
  });
});

describe('tries of one notice (RV-52)', () => {
  type Row = { status: string; scheduledFor: Date | null; attemptCount: number };
  /** Delivery rows in memory, as the database keeps them between two tries. */
  function setup(over: { failMark?: boolean } = {}) {
    const rows = new Map<string, Row>();
    let current = '';
    const prisma = makeBasePrisma({
      notificationDelivery: {
        findUnique: vi.fn((a: { where: { eventId_accountId_channel: { channel: string } } }) => {
          current = a.where.eventId_accountId_channel.channel;
          return Promise.resolve(rows.get(current) ?? null);
        }),
        findFirst: vi.fn().mockResolvedValue(null),
        upsert: vi.fn((a: { create: Partial<Row> & { channel: string } }) => {
          const row = {
            scheduledFor: a.create.scheduledFor ?? null,
            status: a.create.status ?? 'pending',
            attemptCount: 1,
          };
          rows.set(a.create.channel, row);
          return Promise.resolve({ id: a.create.channel, ...row });
        }),
        update: vi.fn((a: { where: { id: string }; data: Partial<Row> }) => {
          if (over.failMark && a.data.status === 'sent' && a.where.id === 'email') {
            return Promise.reject(new Error('db away'));
          }
          const row = rows.get(a.where.id);
          if (row && a.data.status) row.status = a.data.status;
          return Promise.resolve({});
        }),
      },
      pushSubscription: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: 's', endpoint: 'https://push.test', p256dh: 'k', auth: 'a' }]),
      },
    });
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'm' });
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const handler = processNotificationDispatchJob({
      prisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: logger as object as Logger,
      vapid: { publicKey: 'p', privateKey: 'k', subject: 'mailto:x@shopnetic.local' },
    });
    const run = (eventKey = 'buyer.parcel_picked_up', job: object = {}) =>
      handler({
        id: 'j1',
        name: 'dispatch',
        data: { eventId: 'e', eventKey, accountIds: ['acc-1'], payload: { orderNumber: 'SN-1' } },
        ...job,
      } as object as Job<NotificationDispatchJob>);
    return { rows, sendMail, logger, run };
  }

  it('push failed, email went out: the next try sends only the push', async () => {
    sendNotificationMock.mockReset();
    sendNotificationMock
      .mockRejectedValueOnce(Object.assign(new Error('500'), { statusCode: 500 }))
      .mockResolvedValue({ statusCode: 201 });
    const { rows, sendMail, run } = setup();
    await expect(run()).rejects.toThrow();
    expect(rows.get('email')?.status).toBe('sent');
    await run();
    await run();
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendNotificationMock).toHaveBeenCalledTimes(2);
  });

  it('email failed: the push still goes out, and the next try sends only the email', async () => {
    sendNotificationMock.mockReset();
    sendNotificationMock.mockResolvedValue({ statusCode: 201 });
    const { sendMail, run } = setup();
    sendMail.mockRejectedValueOnce(new Error('smtp down'));
    await expect(run()).rejects.toThrow('smtp down');
    expect(sendNotificationMock).toHaveBeenCalledTimes(1);
    await run();
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(sendNotificationMock).toHaveBeenCalledTimes(1);
  });

  it('sent but not marked as sent: the job ends, so the email does not go out again', async () => {
    sendNotificationMock.mockReset();
    sendNotificationMock.mockResolvedValue({ statusCode: 201 });
    const { sendMail, logger, run } = setup({ failMark: true });
    await run();
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('an address refused for good ends the email, not the job, and is not logged', async () => {
    sendNotificationMock.mockReset();
    sendNotificationMock.mockResolvedValue({ statusCode: 201 });
    const { rows, sendMail, logger, run } = setup();
    sendMail.mockRejectedValue(
      Object.assign(new Error('550 <buyer@shopnetic.test> unknown'), {
        responseCode: 550,
        command: 'RCPT TO',
        response: '550 5.1.1 <buyer@shopnetic.test> unknown',
      }),
    );
    await run();
    await run();
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(rows.get('email')?.status).toBe('dead_letter');
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('buyer@');
  });

  it('a "today" reminder is not sent on the next day; other notices are', async () => {
    const timestamp = Date.now() - 26 * 3_600_000;
    const late = setup();
    await late.run('seller.ship_by_reminder.overdue', { timestamp });
    expect(late.sendMail).not.toHaveBeenCalled();
    expect(late.rows.get('in_app')?.status).toBe('sent');
    const order = setup();
    await order.run('seller.order_new.manual', { timestamp });
    expect(order.sendMail).toHaveBeenCalledTimes(1);
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import type { Transporter } from 'nodemailer';
import type { PrismaClient } from '@shopnetic/db';
import type { NotificationDispatchJob } from '@shopnetic/events';
import type { Logger } from '@shopnetic/observability';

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

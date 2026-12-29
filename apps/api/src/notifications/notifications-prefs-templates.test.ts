import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../audit/audit.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MailQueueService } from '../queue/mail-queue.service.js';
import { NotificationsService } from './notifications.service.js';

describe('NotificationsService preferences & templates (Batch 16c)', () => {
  it('merges saved preferences with defaults, filters by audience, and computes marketingOptOut', async () => {
    const memberFind = vi.fn().mockResolvedValue(null);
    const prisma = {
      notificationPreference: {
        findMany: vi.fn().mockResolvedValue([
          {
            eventKey: 'campaign.promo',
            channel: 'email',
            enabled: false,
            quietHoursStart: '22:00',
            quietHoursEnd: '07:00',
            timezone: 'America/New_York',
          },
          { eventKey: 'campaign.promo', channel: 'push', enabled: false },
          { eventKey: 'campaign.promo', channel: 'sms', enabled: false },
          { eventKey: 'buyer.order_confirmed', channel: 'email', enabled: false },
        ]),
      },
      pushSubscription: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      sellerMember: { findFirst: memberFind },
    } as object as PrismaService;

    const svc = new NotificationsService(prisma);
    const buyerRes = await svc.getPreferences('acc-1', 'buyer');

    expect(buyerRes.marketingOptOut).toBe(true);
    expect(buyerRes.quietHoursStart).toBe('22:00');
    expect(buyerRes.quietHoursEnd).toBe('07:00');
    expect(buyerRes.timezone).toBe('America/New_York');
    expect(buyerRes.catalog.every((c) => c.audience === 'buyer')).toBe(true);
    const orderConfirmed = buyerRes.catalog.find((c) => c.eventKey === 'buyer.order_confirmed');
    const emailChannel = orderConfirmed?.channels.find((c) => c.channel === 'email');
    expect(emailChannel?.locked).toBe(true);
    // Transactional email is locked ON even if DB row has enabled: false
    expect(emailChannel?.enabled).toBe(true);

    const sellerRes = await svc.getPreferences('acc-1', 'seller');
    expect(sellerRes.catalog.every((c) => c.audience === 'seller')).toBe(true);
    expect(sellerRes.catalog.some((c) => c.eventKey === 'seller.order_new')).toBe(true);
    expect(sellerRes.catalog.some((c) => c.eventKey === 'buyer.order_confirmed')).toBe(false);

    // plan/53 SD-T45: a member's settings list only the notices of their areas.
    memberFind.mockResolvedValue({
      role: 'finance',
      permissions: ['seller:finance:read', 'seller.analytics:read'],
      seller: { status: 'approved' },
    });
    const keys = (await svc.getPreferences('acc-1', 'seller')).catalog.map((c) => c.eventKey);
    expect(keys).toContain('seller.payout_sent');
    expect(keys).toContain('seller.health_warning');
    expect(keys).not.toContain('seller.order_new');
    expect(keys).not.toContain('seller.weekly_digest');
    expect((await svc.getPreferences('acc-1', 'buyer')).catalog.length).toBe(
      buyerRes.catalog.length,
    );
  });

  it('versions notification templates, records audit entry, and enqueues test emails', async () => {
    const tx = {
      notificationTemplate: {
        findFirst: vi.fn().mockResolvedValue({ version: 2 }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn().mockResolvedValue({
          id: 'tpl-3',
          eventKey: 'order.placed',
          channel: 'email',
          locale: 'en',
          version: 3,
          subject: 'Order {{orderNumber}}',
          bodyTemplate: 'Hi {{name}}',
          isActive: true,
          updatedAt: new Date('2026-11-26T10:00:00Z'),
        }),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
      notificationTemplate: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'tpl-3',
          eventKey: 'order.placed',
          channel: 'email',
          locale: 'en',
          version: 3,
          subject: 'Order {{orderNumber}}',
          bodyTemplate: 'Hi {{name}}',
          isActive: true,
        }),
      },
      account: {
        findUnique: vi.fn().mockResolvedValue({ email: 'staff@shopnetic.test' }),
      },
    } as object as PrismaService;
    const audit = { record: vi.fn().mockResolvedValue(undefined) } as object as AuditService;
    const mailQueue = {
      enqueue: vi.fn().mockResolvedValue(undefined),
    } as object as MailQueueService;

    const svc = new NotificationsService(prisma, audit, mailQueue);
    const created = await svc.upsertTemplate(
      'staff-1',
      {
        eventKey: 'order.placed',
        channel: 'email',
        locale: 'en',
        subject: 'Order {{orderNumber}}',
        bodyTemplate: 'Hi {{name}}',
      },
      {},
    );
    expect(created.version).toBe(3);
    expect(audit.record).toHaveBeenCalledTimes(1);

    const preview = svc.previewTemplate({
      subject: 'Order {{orderNumber}}',
      bodyTemplate: 'Hi {{name}}',
      sampleData: { orderNumber: 'SN-42', name: 'Alice' },
    });
    expect(preview).toEqual({ subject: 'Order SN-42', body: 'Hi Alice' });

    const sent = await svc.testSendTemplate('staff-1', {
      templateId: 'tpl-3',
      sampleData: { orderNumber: 'SN-42', name: 'Alice' },
    });
    expect(sent.sent).toBe(true);
    expect(sent.recipientEmail).toBe('staff@shopnetic.test');
    expect(mailQueue.enqueue).toHaveBeenCalledWith({
      to: 'staff@shopnetic.test',
      subject: '[TEST] Order SN-42',
      text: 'Hi Alice',
      key: 'order.placed',
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorAccountId: 'staff-1',
        action: 'notification_template.test_sent',
        targetId: 'tpl-3',
      }),
    );
  });

  it('rejects unknown eventKey, unsupported channel, and wrong audience with 422 and fields[] (RV-98)', async () => {
    const upsert = vi.fn();
    const prisma = {
      $transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) =>
        fn({ notificationPreference: { upsert } }),
      ),
      notificationPreference: { findMany: vi.fn().mockResolvedValue([]) },
      pushSubscription: { findMany: vi.fn().mockResolvedValue([]) },
      sellerMember: { findFirst: vi.fn().mockResolvedValue(null) },
    } as object as PrismaService;
    const svc = new NotificationsService(prisma);

    await expect(
      svc.updatePreferences('acc-1', {
        preferences: [
          {
            eventKey: 'nope.unknown',
            channel: 'email',
            enabled: false,
            timezone: 'UTC',
          },
        ],
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: 'VALIDATION_ERROR',
      fields: [
        expect.objectContaining({
          field: 'preferences.0.eventKey',
        }),
      ],
    });

    await expect(
      svc.updatePreferences(
        'acc-1',
        {
          preferences: [
            {
              eventKey: 'buyer.order_confirmed',
              channel: 'sms',
              enabled: false,
              timezone: 'UTC',
            },
          ],
        },
        'seller',
      ),
    ).rejects.toMatchObject({
      status: 422,
      code: 'VALIDATION_ERROR',
      fields: expect.arrayContaining([
        expect.objectContaining({ field: 'preferences.0.eventKey' }),
      ]),
    });

    await expect(
      svc.updatePreferences(
        'acc-1',
        {
          preferences: [
            {
              eventKey: 'campaign.promo',
              channel: 'in_app',
              enabled: false,
              timezone: 'UTC',
            },
          ],
        },
        'buyer',
      ),
    ).rejects.toMatchObject({
      status: 422,
      code: 'VALIDATION_ERROR',
      fields: [expect.objectContaining({ field: 'preferences.0.channel' })],
    });

    expect(upsert).not.toHaveBeenCalled();
  });

  it('skips and logs malformed notification rows in list() without throwing 500', async () => {
    const prisma = {
      notification: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: '00000000-0000-4000-8000-000000000001',
            type: 'unknown.bad_type',
            payload: {},
            readAt: null,
            createdAt: new Date('2026-11-27T00:00:00Z'),
          },
          {
            id: '00000000-0000-4000-8000-000000000002',
            type: 'buyer.order_confirmed',
            payload: {
              orderId: '00000000-0000-4000-8000-000000000099',
              orderNumber: 'SN-1',
            },
            readAt: null,
            createdAt: new Date('2026-11-27T00:00:00Z'),
          },
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
    } as object as PrismaService;

    const svc = new NotificationsService(prisma);
    const res = await svc.list('buyer-1', { limit: 20, unreadOnly: false });
    expect(res.data).toHaveLength(1);
    expect(res.data[0]?.id).toBe('00000000-0000-4000-8000-000000000002');
  });

  it('revokes active subscription owned by another account on takeover', async () => {
    const validP256dh = Buffer.alloc(65, 4).toString('base64url');
    const validAuth = Buffer.alloc(16, 7).toString('base64url');
    const update = vi.fn().mockResolvedValue({});
    const upsert = vi.fn().mockResolvedValue({
      id: 'sub-1',
      endpoint: 'https://fcm.googleapis.com/fcm/send/shared',
      createdAt: new Date('2026-11-27T00:00:00Z'),
    });
    const prisma = {
      pushSubscription: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'sub-1',
          accountId: 'acc-old',
          revokedAt: null,
        }),
        update,
        upsert,
      },
    } as object as PrismaService;

    const svc = new NotificationsService(prisma);
    await svc.registerPushSubscription('acc-new', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/shared',
      keys: { p256dh: validP256dh, auth: validAuth },
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'sub-1' },
        data: expect.objectContaining({ revokedAt: expect.any(Date) }),
      }),
    );
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ accountId: 'acc-new', revokedAt: null }),
      }),
    );
  });
});

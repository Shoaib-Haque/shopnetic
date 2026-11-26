import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../audit/audit.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MailQueueService } from '../queue/mail-queue.service.js';
import { NotificationsService } from './notifications.service.js';

describe('NotificationsService preferences & templates (Batch 16c)', () => {
  it('merges saved preferences with defaults and computes marketingOptOut', async () => {
    const prisma = {
      notificationPreference: {
        findMany: vi.fn().mockResolvedValue([
          {
            eventKey: 'price_drop',
            channel: 'in_app',
            enabled: false,
            quietHoursStart: '22:00',
            quietHoursEnd: '07:00',
            timezone: 'America/New_York',
          },
          { eventKey: 'price_drop', channel: 'push', enabled: false },
          { eventKey: 'price_drop', channel: 'email', enabled: false },
          { eventKey: 'back_in_stock', channel: 'in_app', enabled: false },
          { eventKey: 'back_in_stock', channel: 'push', enabled: false },
          { eventKey: 'back_in_stock', channel: 'email', enabled: false },
          { eventKey: 'campaign.promo', channel: 'email', enabled: false },
          { eventKey: 'campaign.promo', channel: 'push', enabled: false },
        ]),
      },
      pushSubscription: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as object as PrismaService;

    const svc = new NotificationsService(prisma);
    const res = await svc.getPreferences('acc-1');

    expect(res.marketingOptOut).toBe(true);
    expect(res.quietHoursStart).toBe('22:00');
    expect(res.quietHoursEnd).toBe('07:00');
    expect(res.timezone).toBe('America/New_York');
    const orderPlaced = res.catalog.find((c) => c.eventKey === 'order.placed');
    expect(orderPlaced?.channels.find((c) => c.channel === 'email')?.enabled).toBe(true);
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
      recipientEmail: 'qa@shopnetic.test',
      sampleData: { orderNumber: 'SN-42', name: 'Alice' },
    });
    expect(sent.sent).toBe(true);
    expect(mailQueue.enqueue).toHaveBeenCalledWith({
      to: 'qa@shopnetic.test',
      subject: '[TEST] Order SN-42',
      text: 'Hi Alice',
    });
  });
});

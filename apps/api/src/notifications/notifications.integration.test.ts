import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MailQueueService } from '../queue/mail-queue.service.js';
import { NotificationsService } from './notifications.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)(
  'Notifications preferences, push & templates DB integration (Batch 16c)',
  () => {
    let prisma: PrismaClient;
    let service: NotificationsService;
    const buyerId = randomUUID();
    const staffId = randomUUID();
    const enqueue = vi.fn().mockResolvedValue(undefined);

    beforeAll(async () => {
      prisma = getPrismaClient();
      const audit = new AuditService(prisma as object as PrismaService);
      const mailQueue = { enqueue } as object as MailQueueService;
      service = new NotificationsService(prisma as object as PrismaService, audit, mailQueue);

      await prisma.account.createMany({
        data: [
          {
            id: buyerId,
            email: `buyer-${buyerId.slice(0, 8)}@test.local`,
            plane: 'marketplace',
            status: 'active',
          },
          {
            id: staffId,
            email: `staff-${staffId.slice(0, 8)}@test.local`,
            plane: 'staff',
            status: 'active',
          },
        ],
      });
    });

    afterAll(async () => {
      await prisma.$disconnect();
    });

    it('persists preferences, marketing opt-out, quiet hours, and rejects unknown eventKey', async () => {
      await expect(
        service.updatePreferences(buyerId, {
          preferences: [
            {
              eventKey: 'nonexistent.event',
              channel: 'email',
              enabled: false,
              timezone: 'UTC',
            },
          ],
        }),
      ).rejects.toMatchObject({ status: 400 });

      const updated = await service.updatePreferences(
        buyerId,
        {
          preferences: [
            {
              eventKey: 'buyer.order_confirmed',
              channel: 'email',
              enabled: false,
              quietHoursStart: '22:00',
              quietHoursEnd: '07:00',
              timezone: 'America/New_York',
            },
          ],
        },
        'buyer',
      );
      expect(updated.quietHoursStart).toBe('22:00');
      expect(updated.timezone).toBe('America/New_York');
      // Locked transactional email stays enabled even when false was requested
      expect(
        updated.catalog
          .find((c) => c.eventKey === 'buyer.order_confirmed')
          ?.channels.find((c) => c.channel === 'email')?.enabled,
      ).toBe(true);

      const sellerPrefs = await service.getPreferences(buyerId, 'seller');
      expect(sellerPrefs.catalog.every((c) => c.audience === 'seller')).toBe(true);

      const optedOut = await service.setMarketingOptOut(buyerId, { disabled: true });
      expect(optedOut.marketingOptOut).toBe(true);
    });

    it('registers & revokes push subscriptions and versions templates with audit log', async () => {
      const endpoint = `https://push.example.com/${randomUUID()}`;
      const sub = await service.registerPushSubscription(buyerId, {
        endpoint,
        keys: { p256dh: 'key-1', auth: 'auth-1' },
      });
      expect(sub.endpoint).toBe(endpoint);

      await service.revokePushSubscription(buyerId, endpoint);
      const prefs = await service.getPreferences(buyerId);
      expect(prefs.pushSubscriptions).toHaveLength(0);

      // Use a test-specific locale so seeded 'en' templates never collide
      const testLocale = `t-${randomUUID().slice(0, 6)}`;
      const v1 = await service.upsertTemplate(
        staffId,
        {
          eventKey: 'buyer.order_confirmed',
          channel: 'email',
          locale: testLocale,
          subject: 'Order {{orderNumber}}',
          bodyTemplate: 'V1 body',
        },
        { correlationId: randomUUID() },
      );
      const v2 = await service.upsertTemplate(
        staffId,
        {
          eventKey: 'buyer.order_confirmed',
          channel: 'email',
          locale: testLocale,
          subject: 'Order {{orderNumber}} v2',
          bodyTemplate: 'V2 body',
        },
        { correlationId: randomUUID() },
      );
      expect(v1.version).toBe(1);
      expect(v2.version).toBe(2);

      const activeList = await service.listTemplates({
        eventKey: 'buyer.order_confirmed',
        channel: 'email',
        locale: testLocale,
      });
      expect(activeList).toHaveLength(1);
      expect(activeList[0]?.version).toBe(2);

      const auditCount = await prisma.auditEvent.count({
        where: { actorAccountId: staffId, action: 'notification_template.upserted' },
      });
      expect(auditCount).toBe(2);

      // Concurrent upsertTemplate race: one wins, the other gets 409 CONFLICT, and only one active row exists
      const raceLocale = `race-${randomUUID().slice(0, 6)}`;
      const results = await Promise.allSettled([
        service.upsertTemplate(
          staffId,
          {
            eventKey: 'buyer.order_confirmed',
            channel: 'email',
            locale: raceLocale,
            subject: 'Race A',
            bodyTemplate: 'Body A',
          },
          { correlationId: randomUUID() },
        ),
        service.upsertTemplate(
          staffId,
          {
            eventKey: 'buyer.order_confirmed',
            channel: 'email',
            locale: raceLocale,
            subject: 'Race B',
            bodyTemplate: 'Body B',
          },
          { correlationId: randomUUID() },
        ),
      ]);
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled.length).toBeGreaterThanOrEqual(1);
      expect(fulfilled.length + rejected.length).toBe(2);
      for (const r of rejected) {
        if (r.status === 'rejected') {
          expect(r.reason).toMatchObject({ status: 409, code: 'CONFLICT' });
        }
      }
      const activeRows = await prisma.notificationTemplate.count({
        where: {
          eventKey: 'buyer.order_confirmed',
          channel: 'email',
          locale: raceLocale,
          isActive: true,
        },
      });
      expect(activeRows).toBe(1);
    });
  },
);

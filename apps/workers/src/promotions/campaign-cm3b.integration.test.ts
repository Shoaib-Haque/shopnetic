import { randomUUID } from 'node:crypto';
import type { Job } from 'bullmq';
import nodemailer from 'nodemailer';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { DomainEvent, type NotificationDispatchJob } from '@shopnetic/events';
import { buildCampaignDispatchJobs } from './campaign-dispatch.js';
import { sendCampaignReminders } from './campaign-sweeper.js';
import { processNotificationDispatchJob } from '../notifications/notification-dispatch-processor.js';
import type { SmsProvider } from '../notifications/sms-provider.js';

const { sendNotificationMock, setVapidDetailsMock } = vi.hoisted(() => ({
  sendNotificationMock: vi.fn(),
  setVapidDetailsMock: vi.fn(),
}));

vi.mock('web-push', () => ({
  sendNotification: sendNotificationMock,
  setVapidDetails: setVapidDetailsMock,
}));

const hasDb = Boolean(process.env['DATABASE_URL']);
const MINUTE = 60_000;

describe.skipIf(!hasDb)('CM3b Reminders Sweep & Dispatch Integration (CM-T37, CM-T38)', () => {
  let prisma: PrismaClient;
  let adminAccountId: string;
  let activeBuyerId: string;
  let noPushBuyerId: string;
  let suspendedBuyerId: string;
  let pushOffBuyerId: string;

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => logger,
  };

  beforeAll(async () => {
    prisma = getPrismaClient();
    await prisma.campaignReminder.deleteMany({});
    const ts = Date.now();
    const admin = await prisma.account.create({
      data: {
        email: `cm3b-w-admin-${ts}@example.com`,
        plane: 'staff',
        status: 'active',
      },
    });
    adminAccountId = admin.id;

    const b1 = await prisma.account.create({
      data: {
        email: `cm3b-w-b1-${ts}@example.com`,
        plane: 'marketplace',
        status: 'active',
        buyerStatus: 'active',
      },
    });
    activeBuyerId = b1.id;

    const b2 = await prisma.account.create({
      data: {
        email: `cm3b-w-b2-${ts}@example.com`,
        plane: 'marketplace',
        status: 'active',
        buyerStatus: 'active',
      },
    });
    noPushBuyerId = b2.id;

    const b3 = await prisma.account.create({
      data: {
        email: `cm3b-w-b3-${ts}@example.com`,
        plane: 'marketplace',
        status: 'active',
        buyerStatus: 'suspended',
      },
    });
    suspendedBuyerId = b3.id;

    const b4 = await prisma.account.create({
      data: {
        email: `cm3b-w-b4-${ts}@example.com`,
        plane: 'marketplace',
        status: 'active',
        buyerStatus: 'active',
      },
    });
    pushOffBuyerId = b4.id;

    // Push subscription for activeBuyerId & pushOffBuyerId (push disabled via pref)
    await prisma.pushSubscription.createMany({
      data: [
        {
          accountId: activeBuyerId,
          endpoint: `https://push.example.com/sub-1-${ts}`,
          p256dh: 'B'.repeat(87),
          auth: 'A'.repeat(22),
        },
        {
          accountId: pushOffBuyerId,
          endpoint: `https://push.example.com/sub-4-${ts}`,
          p256dh: 'B'.repeat(87),
          auth: 'A'.repeat(22),
        },
      ],
    });
    await prisma.notificationPreference.create({
      data: {
        accountId: pushOffBuyerId,
        eventKey: 'buyer.campaign_started',
        channel: 'push',
        enabled: false,
      },
    });
  });

  beforeEach(() => {
    sendNotificationMock.mockReset().mockResolvedValue({ statusCode: 201 });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('sendCampaignReminders obeys 60s wait, sends once on concurrent sweeps, skips cancelled/ended/inactive, and batches >500', async () => {
    const now = new Date('2026-12-20T12:00:00.000Z');
    const ts = Date.now();

    // 1. Live and started >= 60s ago -> eligible
    const liveOld = await prisma.platformCampaign.create({
      data: {
        type: 'event',
        slug: `cm3b-w-live-old-${ts}`,
        name: { en: 'Live Old' },
        status: 'live',
        minDiscountBps: 1000,
        platformShareBps: 0,
        allowSellerContinue: false,
        applicationsCloseAt: new Date(now.getTime() - 10 * MINUTE),
        startsAt: new Date(now.getTime() - 2 * MINUTE),
        endsAt: new Date(now.getTime() + 60 * MINUTE),
        createdByActor: { connect: { id: adminAccountId } },
      },
    });

    // 2. Live but started only 30s ago -> NOT yet eligible
    const liveFresh = await prisma.platformCampaign.create({
      data: {
        type: 'event',
        slug: `cm3b-w-live-fresh-${ts}`,
        name: { en: 'Live Fresh' },
        status: 'live',
        minDiscountBps: 1000,
        platformShareBps: 0,
        allowSellerContinue: false,
        applicationsCloseAt: new Date(now.getTime() - 10 * MINUTE),
        startsAt: new Date(now.getTime() - 30_000),
        endsAt: new Date(now.getTime() + 60 * MINUTE),
        createdByActor: { connect: { id: adminAccountId } },
      },
    });

    // 3. Cancelled campaign -> skipped
    const cancelled = await prisma.platformCampaign.create({
      data: {
        type: 'event',
        slug: `cm3b-w-cancelled-${ts}`,
        name: { en: 'Cancelled' },
        status: 'cancelled',
        minDiscountBps: 1000,
        platformShareBps: 0,
        allowSellerContinue: false,
        applicationsCloseAt: new Date(now.getTime() - 10 * MINUTE),
        startsAt: new Date(now.getTime() - 2 * MINUTE),
        endsAt: new Date(now.getTime() + 60 * MINUTE),
        createdByActor: { connect: { id: adminAccountId } },
      },
    });

    // 4. Ended campaign -> skipped
    const ended = await prisma.platformCampaign.create({
      data: {
        type: 'event',
        slug: `cm3b-w-ended-${ts}`,
        name: { en: 'Ended' },
        status: 'live',
        minDiscountBps: 1000,
        platformShareBps: 0,
        allowSellerContinue: false,
        applicationsCloseAt: new Date(now.getTime() - 20 * MINUTE),
        startsAt: new Date(now.getTime() - 10 * MINUTE),
        endsAt: new Date(now.getTime() - 1000),
        createdByActor: { connect: { id: adminAccountId } },
      },
    });

    // Create 505 extra active buyers for batching > 500
    const extraBuyerIds: string[] = [];
    for (let i = 0; i < 505; i += 1) {
      extraBuyerIds.push(randomUUID());
    }
    await prisma.account.createMany({
      data: extraBuyerIds.map((id, idx) => ({
        id,
        email: `cm3b-w-batch-${ts}-${idx}@example.com`,
        plane: 'marketplace',
        status: 'active',
        buyerStatus: 'active',
      })),
    });

    await prisma.campaignReminder.createMany({
      data: [
        { campaignId: liveOld.id, accountId: activeBuyerId },
        { campaignId: liveOld.id, accountId: suspendedBuyerId }, // skipped
        { campaignId: liveFresh.id, accountId: activeBuyerId }, // skipped (<60s)
        { campaignId: cancelled.id, accountId: activeBuyerId }, // skipped
        { campaignId: ended.id, accountId: activeBuyerId }, // skipped
        ...extraBuyerIds.map((accountId) => ({ campaignId: liveOld.id, accountId })),
      ],
    });

    // Concurrent sweeps: total sent across both must equal 506 (activeBuyerId + 505 batch)!
    const [sentA, sentB] = await Promise.all([
      sendCampaignReminders({ prisma, logger, now }),
      sendCampaignReminders({ prisma, logger, now }),
    ]);
    expect(sentA + sentB).toBe(506);

    // Outbox events written for liveOld only
    const outbox = await prisma.sellerOutbox.findMany({
      where: {
        aggregateType: 'campaign',
        aggregateId: liveOld.id,
        eventType: DomainEvent.CAMPAIGN_REMINDER_DUE,
      },
    });
    expect(outbox).toHaveLength(506);

    // Suspended buyer reminder still unnotified
    const suspRow = await prisma.campaignReminder.findUnique({
      where: { campaignId_accountId: { campaignId: liveOld.id, accountId: suspendedBuyerId } },
    });
    expect(suspRow?.notifiedAt).toBeNull();

    // Fresh campaign becomes eligible 31s later
    const sentLater = await sendCampaignReminders({
      prisma,
      logger,
      now: new Date(now.getTime() + 31_000),
    });
    expect(sentLater).toBe(1);
  });

  it('dispatches buyer.campaign_started bell + push with TTL cap, skips expired push, never emails, and continues past failed push', async () => {
    const now = new Date('2026-12-20T12:00:00.000Z');
    const transporter = nodemailer.createTransport({ jsonTransport: true });
    const mailSendMock = vi.spyOn(transporter, 'sendMail');
    const redisPub = { publish: vi.fn().mockResolvedValue(1) };
    const queue = { add: vi.fn().mockResolvedValue(undefined) };
    const sms: SmsProvider = { send: vi.fn().mockResolvedValue({ messageId: 'm1' }) };

    const processor = processNotificationDispatchJob({
      prisma,
      logger: logger as never,
      transporter,
      mailFrom: 'noreply@shopnetic.local',
      redisPub,
      dispatchQueue: queue,
      smsProvider: sms,
      vapid: {
        subject: 'mailto:ops@shopnetic.local',
        publicKey: 'B'.repeat(87),
        privateKey: 'C'.repeat(43),
      },
      now: () => now,
    });

    const makeJob = (data: NotificationDispatchJob) => ({ data }) as Job<NotificationDispatchJob>;

    // 1. Active campaign ending in 1800s -> TTL capped at 1800, bell + push, NO email!
    const jobs = buildCampaignDispatchJobs({
      id: randomUUID(),
      sourceSchema: 'seller',
      eventType: DomainEvent.CAMPAIGN_REMINDER_DUE,
      aggregateType: 'campaign',
      aggregateId: randomUUID(),
      createdAt: now.toISOString(),
      payload: {
        accountId: activeBuyerId,
        campaignId: randomUUID(),
        campaignSlug: 'flash-winter',
        campaignName: 'Flash Winter',
        endsAt: new Date(now.getTime() + 1800_000).toISOString(),
      },
    });
    expect(jobs).toHaveLength(1);
    await processor(makeJob(jobs[0]!));

    expect(mailSendMock).not.toHaveBeenCalled();
    expect(sendNotificationMock).toHaveBeenCalledTimes(1);
    expect(sendNotificationMock.mock.calls[0]?.[2]).toMatchObject({ TTL: 1800 });

    const notifs = await prisma.notification.findMany({
      where: { accountId: activeBuyerId, type: 'buyer.campaign_started' },
    });
    expect(notifs.length).toBeGreaterThanOrEqual(1);

    // 2. Buyer with push off & buyer without push sub -> bell only, no push
    await processor(
      makeJob({
        eventId: randomUUID(),
        eventKey: 'buyer.campaign_started',
        accountIds: [pushOffBuyerId, noPushBuyerId],
        pushExpiresAt: new Date(now.getTime() + 1800_000).toISOString(),
        payload: { campaignSlug: 'flash-winter', campaignName: 'Flash Winter' },
      }),
    );
    expect(sendNotificationMock).toHaveBeenCalledTimes(1); // still 1

    // 3. Expired push -> dropped cleanly, not sent
    await processor(
      makeJob({
        eventId: randomUUID(),
        eventKey: 'buyer.campaign_started',
        accountIds: [activeBuyerId],
        pushExpiresAt: new Date(now.getTime() - 1000).toISOString(),
        payload: { campaignSlug: 'flash-winter', campaignName: 'Flash Winter' },
      }),
    );
    expect(sendNotificationMock).toHaveBeenCalledTimes(1); // still 1

    // 4. Another notification without pushExpiresAt -> keeps default TTL 86400
    await processor(
      makeJob({
        eventId: randomUUID(),
        eventKey: 'buyer.parcel_picked_up',
        accountIds: [activeBuyerId],
        payload: { orderNumber: 'SN-123' },
      }),
    );
    expect(sendNotificationMock).toHaveBeenCalledTimes(2);
    expect(sendNotificationMock.mock.calls[1]?.[2]).toMatchObject({ TTL: 86400 });

    // 5. One buyer's failed push does not stop the next buyer's push
    sendNotificationMock.mockReset();
    const failBuyer = await prisma.account.create({
      data: {
        email: `cm3b-w-fail-${Date.now()}@example.com`,
        plane: 'marketplace',
        status: 'active',
        buyerStatus: 'active',
      },
    });
    await prisma.pushSubscription.create({
      data: {
        accountId: failBuyer.id,
        endpoint: `https://push.example.com/fail-${Date.now()}`,
        p256dh: 'B'.repeat(87),
        auth: 'A'.repeat(22),
      },
    });
    sendNotificationMock
      .mockRejectedValueOnce(Object.assign(new Error('Gone'), { statusCode: 410 }))
      .mockResolvedValueOnce({ statusCode: 201 });

    await processor(
      makeJob({
        eventId: randomUUID(),
        eventKey: 'buyer.campaign_started',
        accountIds: [failBuyer.id, activeBuyerId],
        pushExpiresAt: new Date(now.getTime() + 600_000).toISOString(),
        payload: { campaignSlug: 'flash-winter', campaignName: 'Flash Winter' },
      }),
    );
    expect(sendNotificationMock).toHaveBeenCalledTimes(2);
  });
});

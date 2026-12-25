import { randomUUID } from 'node:crypto';
import type { Job } from 'bullmq';
import type { Transporter } from 'nodemailer';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import type { NotificationDispatchJob } from '@shopnetic/events';
import type { Logger } from '@shopnetic/observability';
import { processNotificationDispatchJob } from './notification-dispatch-processor.js';
import type { SmsProvider } from './sms-provider.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

/** plan/53 SD-T45: a shop notice also reaches the members of that area. */
describe.skipIf(!runDb)('shop notices for members', () => {
  let prisma: PrismaClient;
  const sellerId = randomUUID();
  const ownerId = randomUUID();
  const member = {
    orders: randomUUID(),
    finance: randomUUID(),
    removed: randomUUID(),
    banned: randomUUID(),
  };
  const all = [ownerId, ...Object.values(member)];
  const emailOf = (id: string) => `notice-${id}@test.local`;

  const sendMail = vi.fn(async (_mail: { to: string }) => ({ messageId: 'm1' }));
  const queued: { data: NotificationDispatchJob; jobId: string | undefined }[] = [];
  const add = vi.fn(async (_n: string, data: NotificationDispatchJob, o?: { jobId?: string }) => {
    queued.push({ data, jobId: o?.jobId });
  });

  const run = (data: NotificationDispatchJob, name = 'dispatch') =>
    processNotificationDispatchJob({
      prisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
      dispatchQueue: { add },
    })({ name, data } as object as Job<NotificationDispatchJob>);

  const newOrder = (): NotificationDispatchJob => ({
    eventId: randomUUID(),
    eventKey: 'seller.order_new.manual',
    accountIds: [ownerId],
    payload: { orderNumber: 'SN-T45', _inAppPayload: { orderNumber: 'SN-T45' } },
  });

  beforeAll(async () => {
    prisma = getPrismaClient();
    await prisma.account.createMany({
      data: all.map((id) => ({
        id,
        email: emailOf(id),
        plane: 'marketplace' as const,
        status: 'active' as const,
        ...(id === member.banned ? { buyerStatus: 'banned' as const } : {}),
      })),
    });
    await prisma.seller.create({
      data: {
        id: sellerId,
        accountId: ownerId,
        status: 'approved',
        legalName: 'Notice Shop',
        type: 'business',
        country: 'US',
      },
    });
    const row = { sellerId, invitedBy: ownerId };
    const fulfil = ['seller.order:fulfil', 'seller:returns:manage'];
    await prisma.sellerMember.createMany({
      data: [
        { ...row, accountId: member.orders, role: 'orders', permissions: fulfil },
        {
          ...row,
          accountId: member.finance,
          role: 'finance',
          permissions: ['seller:finance:read'],
        },
        {
          ...row,
          accountId: member.removed,
          role: 'orders',
          permissions: fulfil,
          removedAt: new Date(),
        },
        { ...row, accountId: member.banned, role: 'orders', permissions: fulfil },
      ],
    });
  });

  beforeEach(async () => {
    queued.length = 0;
    vi.clearAllMocks();
    await prisma.seller.update({ where: { id: sellerId }, data: { status: 'approved' } });
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { accountId: { in: all } } });
    await prisma.notificationDelivery.deleteMany({ where: { accountId: { in: all } } });
    await prisma.sellerMember.deleteMany({ where: { sellerId } });
    await prisma.seller.delete({ where: { id: sellerId } });
    await prisma.account.deleteMany({ where: { id: { in: all } } });
    await prisma.$disconnect();
  });

  it('the owner is served and only members of the area get an own job, without the owner address', async () => {
    const job = { ...newOrder(), emailTo: 'owner@test.local' };
    await run(job);
    expect(queued).toEqual([
      {
        jobId: `${job.eventId}_member_${member.orders}_seller.order_new.manual`,
        data: {
          eventId: `${job.eventId}_member`,
          eventKey: job.eventKey,
          payload: job.payload,
          accountIds: [member.orders],
          memberOfSellerId: sellerId,
        },
      },
    ]);
    expect(sendMail.mock.calls.map(([m]) => m.to)).toEqual(['owner@test.local']);
  });

  it('the member job writes their bell row and emails them once, and queues nobody else', async () => {
    await run(newOrder());
    const memberJob = queued[0]!.data;
    sendMail.mockClear();
    queued.length = 0;
    await run(memberJob);
    await run(memberJob);
    expect(sendMail.mock.calls.map(([m]) => m.to)).toEqual([emailOf(member.orders)]);
    expect(queued).toEqual([]);
    expect(
      await prisma.notification.count({
        where: { accountId: member.orders, eventId: memberJob.eventId, type: 'seller.order_new' },
      }),
    ).toBe(1);
  });

  it('a member who lost the tick before the job runs gets nothing, also from a deferred job', async () => {
    await run(newOrder());
    const memberJob = queued[0]!.data;
    sendMail.mockClear();
    const where = { accountId: member.orders };
    await prisma.sellerMember.updateMany({ where, data: { permissions: ['shop:manage'] } });
    await run(memberJob);
    await run(memberJob, 'dispatch-deferred');
    expect(sendMail).not.toHaveBeenCalled();
    await prisma.sellerMember.updateMany({
      where,
      data: { permissions: ['seller.order:fulfil', 'seller:returns:manage'] },
    });
  });

  it('a suspended shop: order notices go on, return notices stop, a deferred owner job queues nobody', async () => {
    await prisma.seller.update({ where: { id: sellerId }, data: { status: 'suspended' } });
    await run({ ...newOrder(), eventKey: 'seller.return_coming' });
    expect(queued).toEqual([]);
    await run(newOrder(), 'dispatch-deferred');
    expect(queued).toEqual([]);
    await run(newOrder());
    expect(queued.map((q) => q.data.accountIds)).toEqual([[member.orders]]);
  });

  it('the weekly email and buyer events are never passed on', async () => {
    await run({ ...newOrder(), eventKey: 'seller.weekly_digest' });
    await run({ ...newOrder(), eventKey: 'buyer.order_confirmed' });
    expect(queued).toEqual([]);
  });
});

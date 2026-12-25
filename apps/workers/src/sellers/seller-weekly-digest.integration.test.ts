import { randomUUID } from 'node:crypto';
import type { Job } from 'bullmq';
import type { Transporter } from 'nodemailer';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import type { NotificationDispatchJob } from '@shopnetic/events';
import type { Logger } from '@shopnetic/observability';
import { processNotificationDispatchJob } from '../notifications/notification-dispatch-processor.js';
import type { SmsProvider } from '../notifications/sms-provider.js';
import { sendSellerWeeklyDigests } from './seller-weekly-digest.js';

const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');
const NOW = new Date('2033-05-16T13:00:00Z'); // a Monday
const day = (d: string) => new Date(`${d}T00:00:00Z`);

/** plan/53 SD4: who gets the Monday email, what is in it, and the seller's switch. */
describe.skipIf(!scratch)('Seller weekly digest (integration, plan/53 SD4)', () => {
  const prisma = getPrismaClient();
  const names = ['busy', 'task', 'idle', 'suspended', 'off'] as const;
  type Name = (typeof names)[number];
  const byName = (make: () => string) =>
    Object.fromEntries(names.map((n) => [n, make()])) as Record<Name, string>;
  const owner = byName(randomUUID);
  const shop = byName(randomUUID);
  const buyer = randomUUID();
  const orderId = randomUUID();
  const thread = { open: randomUUID(), locked: randomUUID() };

  const run = async () => {
    const jobs: NotificationDispatchJob[] = [];
    const result = await sendSellerWeeklyDigests({
      prisma,
      sellerWebUrl: 'https://seller.test',
      now: NOW,
      dispatch: (job) => Promise.resolve(jobs.push(job)),
    });
    return { result, of: (n: Name) => jobs.find((j) => j.accountIds[0] === owner[n]) };
  };

  beforeAll(async () => {
    await prisma.account.createMany({
      data: [...Object.values(owner), buyer].map((id) => ({
        id,
        email: `sd4-${id}@sd4.test`,
        plane: 'marketplace' as const,
      })),
    });
    await prisma.seller.createMany({
      data: names.map((n) => ({
        id: shop[n],
        accountId: owner[n],
        legalName: `SD4 ${n}`,
        country: 'US',
        status: n === 'suspended' ? ('suspended' as const) : ('approved' as const),
      })),
    });
    const sold = (sellerId: string, d: string, gross: bigint) => ({
      sellerId,
      day: day(d),
      grossSalesMinor: gross,
      paidParcels: 1,
      units: 2,
    });
    await prisma.dailySellerReport.createMany({
      data: [
        sold(shop.busy, '2033-05-08', 5_000n), // the week before
        sold(shop.busy, '2033-05-09', 4_000n),
        sold(shop.busy, '2033-05-15', 6_000n),
        sold(shop.busy, '2033-05-16', 99_900n), // this week
        sold(shop.suspended, '2033-05-10', 1_000n),
        sold(shop.off, '2033-05-10', 1_000n),
      ],
    });
    await prisma.sellerHealthDay.create({
      data: {
        sellerId: shop.busy,
        day: day('2033-05-16'),
        level: 'at_risk',
        odrDefects: 1,
        odrOrders: 111,
        lsrLate: 0,
        lsrShipped: 20,
        crCancelled: 0,
        crOrders: 0,
        vtrScanned: 0,
        vtrLabels: 0,
        returnRequests: 0,
        returnDelivered: 0,
      },
    });
    const part = (status: 'pending' | 'confirmed' | 'delivered' | 'picked_up') => ({
      sellerId: shop.task,
      sellerNameSnapshot: 'SD4',
      status,
      itemsSubtotalMinor: 100n,
      shippingMinor: 0n,
      taxMinor: 0n,
      totalMinor: 100n,
    });
    await prisma.order.create({
      data: {
        id: orderId,
        orderNumber: `SN-SD4-${orderId.slice(0, 8)}`,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        accountId: buyer,
        status: 'placed',
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 400n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 400n,
        shippingAddress: {},
        subOrders: {
          create: [
            part('pending'),
            part('confirmed'),
            part('confirmed'),
            part('picked_up'),
            part('delivered'),
          ],
        },
      },
    });
    for (const [id, lockedAt] of [
      [thread.open, null],
      [thread.locked, NOW],
    ] as const) {
      await prisma.messageThread.create({
        data: {
          id,
          kind: 'pre_sale',
          buyerAccountId: id === thread.open ? buyer : owner.idle,
          sellerId: shop.task,
          lockedAt,
          replyStats: { create: { buyerMessageAt: day('2033-05-15') } },
        },
      });
    }
    await prisma.notificationPreference.create({
      data: {
        accountId: owner.off,
        eventKey: 'seller.weekly_digest',
        channel: 'email',
        enabled: false,
      },
    });
  });

  afterAll(async () => {
    const sellers = { sellerId: { in: Object.values(shop) } };
    const accounts = { in: [...Object.values(owner), buyer] };
    await prisma.messageThread.deleteMany({ where: sellers });
    await prisma.order.deleteMany({ where: { id: orderId } });
    await prisma.dailySellerReport.deleteMany({ where: sellers });
    await prisma.notificationDelivery.deleteMany({ where: { accountId: accounts } });
    await prisma.seller.deleteMany({ where: { id: { in: Object.values(shop) } } });
    await prisma.account.deleteMany({ where: { id: accounts } });
    await prisma.$disconnect();
  });

  it('goes to approved shops with a sale last week or something to do', async () => {
    const { result, of } = await run();
    expect(result.week).toBe('2033-05-09');
    expect(of('busy')).toBeDefined();
    expect(of('task')).toBeDefined();
    expect(of('idle')).toBeUndefined();
    expect(of('suspended')).toBeUndefined();
  });

  it('also goes to Managers with the reports tick, and to no one else on the team', async () => {
    const [manager, noReports, finance, former] = Array.from({ length: 4 }, () => randomUUID());
    const reports = ['seller.analytics:read'];
    const row = (accountId: string, role: 'manager' | 'finance', permissions: string[]) => ({
      accountId,
      role,
      permissions,
      sellerId: shop.busy,
      invitedBy: owner.busy,
    });
    await prisma.sellerMember.createMany({
      data: [
        row(manager!, 'manager', reports),
        row(noReports!, 'manager', ['shop:manage']),
        row(finance!, 'finance', reports),
        { ...row(former!, 'manager', reports), removedAt: new Date() },
      ],
    });
    expect((await run()).of('busy')!.accountIds).toEqual([owner.busy, manager]);
    await prisma.sellerMember.deleteMany({ where: { sellerId: shop.busy } });
  });

  it('shows last week only, compared with the week before, and the newest health', async () => {
    const p = (await run()).of('busy')!.payload;
    expect(p['salesText']).toBe(
      'Sales: $100.00 (up 100% on the week before)\nPaid parcels: 2\nUnits: 4\nRefunds: $0.00',
    );
    expect(p['healthText']).toBe('At risk\nOrder defect rate: 0.9%\nLate shipment rate: 0.0%');
    expect(p['tasksText']).toBe('Nothing is waiting for you.');
  });

  it('counts open work like the portal, without locked chats', async () => {
    const p = (await run()).of('task')!.payload;
    expect(p['tasksText']).toBe(
      '- 1 order to confirm\n- 2 orders to pack\n- 1 buyer message waiting for a reply',
    );
    expect(p['healthText']).toBe('Not enough orders yet');
  });

  it('sends one email per week, and none when the seller turned it off', async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'x' });
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const send = processNotificationDispatchJob({
      prisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: logger as object as Logger,
      redisPub: { publish: vi.fn().mockResolvedValue(1) },
    });
    for (let i = 0; i < 2; i++) {
      const { of } = await run();
      for (const n of ['busy', 'off'] as const) {
        await send({ data: of(n)! } as Job<NotificationDispatchJob>);
      }
    }
    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0]![0] as { to: string; subject: string; text: string };
    expect(mail.to).toBe(`sd4-${owner.busy}@sd4.test`);
    expect(mail.subject).toBe('Your Shopnetic week: May 9 to May 15');
    expect(mail.text).toContain('Sales: $100.00');
    expect(mail.text).toContain('https://seller.test/en/settings/notifications');
    expect(mail.text).not.toContain('{{');
    expect(await prisma.notification.count({ where: { accountId: owner.busy } })).toBe(0);
  });
});

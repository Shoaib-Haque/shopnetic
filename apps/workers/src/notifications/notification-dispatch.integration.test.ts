import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import type { Transporter } from 'nodemailer';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { documentPdf } from '@shopnetic/documents';
import { documentMessages } from '@shopnetic/i18n';
import { issueDocument } from '@shopnetic/payments';
import { REALTIME_NOTIFICATION_CHANNEL } from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';
import type { Logger } from '@shopnetic/observability';
import { processNotificationDispatchJob } from './notification-dispatch-processor.js';
import type { SmsProvider } from './sms-provider.js';
import { buildOrderDispatchJobs, isOrderDispatchEvent } from '../orders/order-dispatch.js';
import { noticeLinks } from '../orders/order-notices.js';
import { createNoticeReader } from '../orders/notice-reader.js';
import { processDomainEventJob } from '../outbox/domain-event-processor.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

describe.skipIf(!runDb)('NotificationDispatch DB integration (Batch 5)', () => {
  let prisma: PrismaClient;

  const ids = {
    buyerId: randomUUID(),
    sellerAccountId: randomUUID(),
    sellerId: randomUUID(),
    orderId: randomUUID(),
    subOrderId: randomUUID(),
    outboxId: randomUUID(),
  };

  beforeAll(async () => {
    prisma = getPrismaClient();
    await prisma.account.createMany({
      data: [
        {
          id: ids.buyerId,
          email: `buyer-${ids.buyerId.slice(0, 8)}@test.local`,
          plane: 'marketplace',
          status: 'active',
        },
        {
          id: ids.sellerAccountId,
          email: `seller-${ids.sellerAccountId.slice(0, 8)}@test.local`,
          plane: 'marketplace',
          status: 'active',
        },
      ],
    });
    await prisma.seller.create({
      data: {
        id: ids.sellerId,
        accountId: ids.sellerAccountId,
        status: 'approved',
        legalName: 'Dispatch Test Shop',
        type: 'business',
        country: 'US',
      },
    });
    await prisma.order.create({
      data: {
        id: ids.orderId,
        orderNumber: `SN-B5-${ids.orderId.slice(0, 8)}`,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        accountId: ids.buyerId,
        status: 'placed',
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 1500n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1500n,
        shippingAddress: {
          fullName: 'Buyer B5',
          line1: '1 Main',
          city: 'NYC',
          state: 'NY',
          postalCode: '10001',
          country: 'US',
        },
        subOrders: {
          create: {
            id: ids.subOrderId,
            sellerId: ids.sellerId,
            sellerNameSnapshot: 'Dispatch Test Shop',
            status: 'confirmed',
            itemsSubtotalMinor: 1500n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 1500n,
          },
        },
      },
    });
    // Set buyer email pref to false (transactional email must still send!) and in_app to true
    await prisma.notificationPreference.createMany({
      data: [
        {
          accountId: ids.buyerId,
          eventKey: 'buyer.order_confirmed',
          channel: 'email',
          enabled: false,
        },
        {
          accountId: ids.buyerId,
          eventKey: 'buyer.order_confirmed',
          channel: 'in_app',
          enabled: true,
        },
      ],
    });
    await prisma.orderOutbox.create({
      data: {
        id: ids.outboxId,
        aggregateType: 'sub_order',
        aggregateId: ids.subOrderId,
        eventType: DomainEvent.SUBORDER_CONFIRMED,
        payload: { orderId: ids.orderId, subOrderId: ids.subOrderId },
      },
    });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
  });

  it('routes committed outbox row -> dispatch queue -> sends 1 email + 1 in-app row', async () => {
    const outbox = await prisma.orderOutbox.findUniqueOrThrow({ where: { id: ids.outboxId } });
    const enqueued: NotificationDispatchJob[] = [];
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-b5' });
    const redisPublish = vi.fn().mockResolvedValue(1);

    const log: Logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    } as object as Logger;
    const reader = createNoticeReader(prisma);
    const links = noticeLinks({
      APP_WEB_URL: 'https://shopnetic.test',
      SELLER_WEB_URL: 'https://seller.shopnetic.test',
      ADMIN_WEB_URL: 'https://admin.shopnetic.test',
      ADMIN_BASE_PATH: 'x7f2k9t3m1qp',
    });

    const domainProcessor = processDomainEventJob(
      prisma,
      log,
      undefined,
      undefined,
      {
        handles: isOrderDispatchEvent,
        build: (j) => buildOrderDispatchJobs(j, reader, links),
      },
      undefined,
      {
        add: async (_name, data) => {
          enqueued.push(data);
        },
      },
    );

    await domainProcessor({
      id: `job-${outbox.id}`,
      data: {
        id: outbox.id,
        sourceSchema: 'orders',
        aggregateType: outbox.aggregateType,
        aggregateId: outbox.aggregateId,
        eventType: outbox.eventType,
        payload: outbox.payload as Record<string, unknown>,
        createdAt: outbox.createdAt.toISOString(),
      },
    } as Job<DomainEventJob>);

    expect(enqueued).toHaveLength(1);
    // Order emails use case keys since 5f4c928 (card vs cash); the in-app row keeps the parent type.
    expect(enqueued[0]?.eventKey).toBe('buyer.order_confirmed.card');

    const dispatchProcessor = processNotificationDispatchJob({
      prisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: log,
      redisPub: { publish: redisPublish },
    });

    await dispatchProcessor({
      data: enqueued[0]!,
    } as Job<NotificationDispatchJob>);

    expect(sendMail).toHaveBeenCalledTimes(1);
    const inAppRows = await prisma.notification.findMany({ where: { accountId: ids.buyerId } });
    expect(inAppRows).toHaveLength(1);
    expect(inAppRows[0]?.type).toBe('buyer.order_confirmed');
    expect(redisPublish).toHaveBeenCalledWith(REALTIME_NOTIFICATION_CHANNEL, expect.any(String));

    const deliveries = await prisma.notificationDelivery.findMany({
      where: { eventId: ids.outboxId, accountId: ids.buyerId },
    });
    expect(deliveries.filter((d) => d.status === 'sent')).toHaveLength(2);
  });

  it('attaches stored invoice PDF bytes issued by issueDocument to picked_up.card email (plan/46 INV2b)', async () => {
    const auth = await prisma.paymentAuthorization.create({
      data: {
        subOrderId: ids.subOrderId,
        provider: 'fake',
        providerRef: `auth_b5_${ids.subOrderId}`,
        amountMinor: 1500n,
        status: 'captured',
      },
    });
    await prisma.paymentCapture.create({
      data: {
        subOrderId: ids.subOrderId,
        authorizationId: auth.id,
        amountMinor: 1500n,
        idempotencyKey: `cap_b5_${ids.subOrderId}`,
        status: 'succeeded',
        succeededAt: new Date('2026-12-09T10:00:00.000Z'),
      },
    });

    const stored = new Map<string, Buffer>();
    const issued = await issueDocument(
      {
        prisma,
        store: {
          saveFile: async (key, data) => {
            stored.set(key, data);
            return true;
          },
        },
        renderPdf: (s) => documentPdf(s, documentMessages.en),
        platform: {
          legalName: 'Shopnetic Marketplace Inc.',
          address: '1200 Market St, Suite 400, Wilmington, DE 19801, US',
        },
        logger: { info: vi.fn(), warn: vi.fn() },
        now: () => new Date('2026-12-09T10:01:00.000Z'),
      },
      { kind: 'invoice', subOrderId: ids.subOrderId },
    );
    expect(issued.status).toBe('issued');
    if (issued.status !== 'issued') return;

    const reader = createNoticeReader(prisma);
    const jobs = await buildOrderDispatchJobs(
      {
        id: randomUUID(),
        sourceSchema: 'orders',
        aggregateType: 'sub_order',
        aggregateId: ids.subOrderId,
        eventType: DomainEvent.SUBORDER_PICKED_UP,
        payload: { orderId: ids.orderId, subOrderId: ids.subOrderId },
        createdAt: '2026-12-09T10:02:00.000Z',
      },
      reader,
      noticeLinks({
        APP_WEB_URL: 'https://shopnetic.test',
        SELLER_WEB_URL: 'https://seller.shopnetic.test',
        ADMIN_WEB_URL: 'https://admin.shopnetic.test',
        ADMIN_BASE_PATH: 'x7f2k9t3m1qp',
      }),
    );
    expect(jobs).toHaveLength(1);

    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-inv2b-int' });
    const dispatchProcessor = processNotificationDispatchJob({
      prisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
      storage: { readBuffer: async (key) => stored.get(key) ?? null },
    });

    await dispatchProcessor({ data: jobs[0]! } as Job<NotificationDispatchJob>);

    expect(sendMail).toHaveBeenCalledTimes(1);
    const mailArgs = sendMail.mock.calls[0]?.[0];
    expect(mailArgs.attachments).toHaveLength(1);
    expect(mailArgs.attachments[0]?.filename).toBe(`${issued.number}.pdf`);
    expect(mailArgs.attachments[0]?.content).toEqual(stored.get(issued.pdfKey));
  });
});

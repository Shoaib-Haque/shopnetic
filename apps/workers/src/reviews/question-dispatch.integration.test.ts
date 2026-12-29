import { randomUUID } from 'node:crypto';
import type { Job } from 'bullmq';
import type { Transporter } from 'nodemailer';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { DomainEvent, type DomainEventJob, type NotificationDispatchJob } from '@shopnetic/events';
import type { Logger } from '@shopnetic/observability';
import { processNotificationDispatchJob } from '../notifications/notification-dispatch-processor.js';
import type { SmsProvider } from '../notifications/sms-provider.js';
import { buildQuestionDispatchJobs } from './question-dispatch.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

describe.skipIf(!runDb)('bells for product questions and answers', () => {
  let prisma: PrismaClient;
  const productId = randomUUID();
  const slug = `qa-bell-${productId}`;
  const who = {
    asker: randomUUID(),
    otherBuyer: randomUUID(),
    seller: randomUUID(),
    support: randomUUID(),
    packer: randomUUID(),
    suspended: randomUUID(),
    stoppedSelling: randomUUID(),
  };
  const all = Object.values(who);
  const shops = { seller: randomUUID(), suspended: randomUUID(), stoppedSelling: randomUUID() };
  let categoryId = '';

  const sendMail = vi.fn();
  const queue: { name: string; data: NotificationDispatchJob }[] = [];
  const dispatch = (name: string, data: NotificationDispatchJob) =>
    processNotificationDispatchJob({
      prisma,
      transporter: { sendMail } as object as Transporter,
      mailFrom: 'no-reply@shopnetic.test',
      smsProvider: { send: vi.fn() } as object as SmsProvider,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as object as Logger,
      dispatchQueue: {
        add: async (n, d) => {
          queue.push({ name: n, data: d });
        },
      },
    })({ name, data } as object as Job<NotificationDispatchJob>);

  /** One outbox event, and every dispatch job that comes out of it. */
  async function event(eventType: string, aggregateId: string): Promise<void> {
    const job: DomainEventJob = {
      id: randomUUID(),
      sourceSchema: 'review',
      aggregateType: 'product_question',
      aggregateId,
      eventType,
      payload: {},
      createdAt: new Date().toISOString(),
    };
    for (const data of await buildQuestionDispatchJobs(job, prisma))
      await dispatch('dispatch', data);
    for (let next = queue.shift(); next; next = queue.shift()) await dispatch(next.name, next.data);
  }
  const bells = async (): Promise<string[]> => {
    const rows = await prisma.notification.findMany({ where: { accountId: { in: all } } });
    return rows
      .map((r) => `${Object.entries(who).find(([, id]) => id === r.accountId)?.[0]} ${r.type}`)
      .sort();
  };
  const ask = (status: 'published' | 'under_review' = 'published', accountId = who.asker) =>
    prisma.productQuestion.create({
      data: { productId, accountId, questionText: 'Call me on 555-0100?', status },
    });
  const answer = (
    questionId: string,
    accountId: string,
    status: 'published' | 'under_review' = 'published',
  ) =>
    prisma.productAnswer.create({
      data: { questionId, accountId, authorType: 'buyer', answerText: 'Yes it is', status },
    });

  beforeAll(async () => {
    prisma = getPrismaClient();
    await prisma.account.createMany({
      data: all.map((id) => ({
        id,
        email: `qa-bell-${id}@test.local`,
        plane: 'marketplace' as const,
        status: 'active' as const,
      })),
    });
    const category = await prisma.category.create({
      data: { slug, nameI18n: { en: 'Bells' }, brandRequirement: 'none' },
    });
    categoryId = category.id;
    await prisma.product.create({
      data: { id: productId, categoryId, slug, titleI18n: { en: 'Blue Mug' }, status: 'active' },
    });
    const variant = await prisma.variant.create({
      data: { productId, skuCode: slug, comboSignature: slug, status: 'active' },
    });
    for (const [name, id] of Object.entries(shops)) {
      await prisma.seller.create({
        data: {
          id,
          accountId:
            name === 'seller'
              ? who.seller
              : name === 'suspended'
                ? who.suspended
                : who.stoppedSelling,
          legalName: name,
          country: 'US',
          status: name === 'suspended' ? 'suspended' : 'approved',
        },
      });
      await prisma.offer.create({
        data: {
          sellerId: id,
          variantId: variant.id,
          priceMinor: 1000n,
          currency: 'USD',
          status: 'active',
          ...(name === 'stoppedSelling' ? { deletedAt: new Date() } : {}),
        },
      });
    }
    const row = { sellerId: shops.seller, invitedBy: who.seller };
    await prisma.sellerMember.createMany({
      data: [
        { ...row, accountId: who.support, role: 'support', permissions: ['seller:messages:reply'] },
        { ...row, accountId: who.packer, role: 'orders', permissions: ['seller.order:fulfil'] },
      ],
    });
  });

  const clear = async () => {
    await prisma.notification.deleteMany({ where: { accountId: { in: all } } });
    await prisma.notificationDelivery.deleteMany({ where: { accountId: { in: all } } });
    await prisma.productQuestion.deleteMany({ where: { productId } });
  };
  afterAll(async () => {
    await clear();
    const sellerId = { in: Object.values(shops) };
    await prisma.sellerMember.deleteMany({ where: { sellerId } });
    await prisma.offer.deleteMany({ where: { sellerId } });
    await prisma.seller.deleteMany({ where: { id: sellerId } });
    await prisma.variant.deleteMany({ where: { productId } });
    await prisma.product.delete({ where: { id: productId } });
    await prisma.category.delete({ where: { id: categoryId } });
    await prisma.account.deleteMany({ where: { id: { in: all } } });
    await prisma.$disconnect();
  });

  it('rings once for the shops that may answer, without what the buyer wrote', async () => {
    const q = await ask();
    await event(DomainEvent.QUESTION_CREATED, q.id);
    await event(DomainEvent.QUESTION_CREATED, q.id);
    expect(await bells()).toEqual(['seller seller.question_new', 'support seller.question_new']);
    const rows = await prisma.notification.findMany({ where: { accountId: { in: all } } });
    for (const { payload } of rows) {
      expect(payload).toEqual({ questionId: q.id, productTitle: 'Blue Mug' });
    }
    expect(sendMail).not.toHaveBeenCalled();
    await clear();
  });

  it('a held question rings only when it is published, a hidden one never', async () => {
    const q = await ask('under_review');
    await event(DomainEvent.QUESTION_CREATED, q.id);
    expect(await bells()).toEqual([]);
    await prisma.productQuestion.update({ where: { id: q.id }, data: { status: 'hidden' } });
    await event(DomainEvent.QUESTION_CREATED, q.id);
    expect(await bells()).toEqual([]);
    await prisma.productQuestion.update({ where: { id: q.id }, data: { status: 'published' } });
    await event(DomainEvent.QUESTION_CREATED, q.id);
    expect(await bells()).toHaveLength(2);
    await clear();
  });

  it('answers ring once for the buyer who asked, not for their own answer or a held one', async () => {
    const q = await ask();
    const own = await answer(q.id, who.asker);
    const held = await answer(q.id, who.otherBuyer, 'under_review');
    await event(DomainEvent.ANSWER_CREATED, own.id);
    await event(DomainEvent.ANSWER_CREATED, held.id);
    expect(await bells()).toEqual([]);

    const first = await answer(q.id, who.seller);
    const second = await answer(q.id, who.otherBuyer);
    for (const a of [first, second, first]) await event(DomainEvent.ANSWER_CREATED, a.id);
    expect(await bells()).toEqual(['asker buyer.question_answered']);
    const bell = await prisma.notification.findFirstOrThrow({ where: { accountId: who.asker } });
    expect(bell.payload).toEqual({ questionId: q.id, productTitle: 'Blue Mug', productSlug: slug });

    // Read, then a new answer: that is news again. Another question has its own bell.
    await prisma.notification.update({ where: { id: bell.id }, data: { readAt: new Date() } });
    await event(DomainEvent.ANSWER_CREATED, (await answer(q.id, who.seller)).id);
    const other = await ask();
    await event(DomainEvent.ANSWER_CREATED, (await answer(other.id, who.seller)).id);
    expect(await bells()).toHaveLength(3);
    await clear();
  });
});

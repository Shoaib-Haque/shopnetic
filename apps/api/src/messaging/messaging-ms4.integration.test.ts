import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { anonymizedEmail } from '@shopnetic/contracts';
import { FakePaymentProvider } from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { loadApiEnv } from '../config/env.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SearchIndexQueueService } from '../queue/search-index-queue.service.js';
import { ReportsDisputesService } from '../reviews/reports-disputes.service.js';
import { ReviewsService } from '../reviews/reviews.service.js';
import { StorageService } from '../storage/storage.service.js';
import { AdminMessagingService } from './admin-messaging.service.js';
import { MessagingService } from './messaging.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const DAY = 86_400_000;

type StaffRole = typeof Role.SERVICE_ADMIN | typeof Role.ADMIN;
const staffActor = (role: StaffRole, accountId: string): Actor => ({
  accountId,
  plane: 'staff',
  grants: [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
});

describe.skipIf(!hasDb)('Messaging MS4: reports, staff access, lock, restrict (scratch DB)', () => {
  let prisma: PrismaService;
  let messaging: MessagingService;
  let staff: AdminMessagingService;
  let reports: ReportsDisputesService;
  const meta = { correlationId: `ms4-${randomUUID()}` };
  const moderatorId = randomUUID();
  const adminId = randomUUID();
  const moderator = staffActor(Role.SERVICE_ADMIN, moderatorId);
  const admin = staffActor(Role.ADMIN, adminId);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    const env = loadApiEnv({
      NODE_ENV: 'test',
      DATABASE_URL: process.env['DATABASE_URL'],
      STORAGE_HMAC_SECRET: 'test-storage-hmac-secret-32-chars-long',
    });
    const storage = new StorageService(env);
    vi.spyOn(storage, 'createViewUrl').mockImplementation(
      async (key: string) => `https://cdn.test/${key}`,
    );
    messaging = new MessagingService(prisma, storage);
    staff = new AdminMessagingService(prisma, messaging, storage);
    const audit = new AuditService(prisma);
    const provider = new FakePaymentProvider();
    reports = new ReportsDisputesService(
      prisma,
      audit,
      new PaymentOperationsService(prisma, provider),
      new ReviewsService(prisma, storage, audit, new SearchIndexQueueService(env), env),
    );
    await prisma.account.createMany({
      data: [moderatorId, adminId].map((id) => ({
        id,
        email: `ms4-staff-${id}@test.local`,
        plane: 'staff' as const,
      })),
    });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  /** A buyer, a shop, an order thread and one message from each side. */
  async function newThread() {
    const buyerId = randomUUID();
    const sellerAccountId = randomUUID();
    const sellerId = randomUUID();
    const orderNumber = `SN-MS4-${randomUUID().slice(0, 8)}`;
    const buyerEmail = `ms4-buyer-${buyerId}@test.local`;
    await prisma.account.createMany({
      data: [
        { id: buyerId, email: buyerEmail, plane: 'marketplace' },
        {
          id: sellerAccountId,
          email: `ms4-seller-${sellerAccountId}@test.local`,
          plane: 'marketplace',
        },
      ],
    });
    await prisma.seller.create({
      data: {
        id: sellerId,
        accountId: sellerAccountId,
        legalName: `MS4 ${sellerId}`,
        country: 'US',
        status: 'approved',
      },
    });
    const order = await prisma.order.create({
      data: {
        orderNumber,
        accountId: buyerId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: { fullName: 'Sara Buyer' },
        subOrders: {
          create: {
            sellerId,
            sellerNameSnapshot: 'Shop',
            itemsSubtotalMinor: 1000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 1000n,
          },
        },
      },
      include: { subOrders: true },
    });
    const buyer: Actor = {
      accountId: buyerId,
      plane: 'marketplace',
      grants: [
        {
          role: Role.BUYER,
          scopeType: 'self',
          scopeId: null,
          permissions: ROLE_PERMISSIONS.BUYER,
        },
      ],
    };
    const seller: Actor = {
      accountId: sellerAccountId,
      plane: 'marketplace',
      grants: [
        {
          role: Role.SELLER,
          scopeType: 'seller',
          scopeId: sellerId,
          permissions: ROLE_PERMISSIONS.SELLER,
        },
      ],
    };
    const thread = await messaging.startThread('buyer', buyer, {
      subOrderId: order.subOrders[0]!.id,
    });
    const fromBuyer = await messaging.sendMessage('buyer', buyer, thread.id, { body: 'Hello' });
    const fromSeller = await messaging.sendMessage('seller', seller, thread.id, {
      body: 'Rude answer',
    });
    return { thread, buyer, seller, fromBuyer, fromSeller, buyerEmail, orderNumber };
  }

  const report = (t: Awaited<ReturnType<typeof newThread>>) =>
    messaging.reportMessage('buyer', t.buyer, t.thread.id, {
      messageId: t.fromSeller.id,
      reasonCategory: 'offensive',
      evidenceText: 'rude',
    });

  const views = (threadId: string) =>
    prisma.auditEvent.findMany({
      where: { action: 'messaging.thread_viewed', targetId: threadId },
      orderBy: { createdAt: 'asc' },
    });

  it('a moderator opens a reported thread; an unreported one is 404 for every call', async () => {
    const t = await newThread();
    await expect(staff.viewThread(moderator, t.thread.id, {}, meta)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      staff.viewThread(moderator, t.thread.id, { reason: 'I want to look' }, meta),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      staff.lock(moderator, t.thread.id, { reason: 'abusive chat' }, meta),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      staff.warn(moderator, t.thread.id, { targetSide: 'buyer', reason: 'be polite' }, meta),
    ).rejects.toMatchObject({ status: 404 });
    expect(await views(t.thread.id)).toHaveLength(0);

    await report(t);
    const view = await staff.viewThread(moderator, t.thread.id, {}, meta);
    expect(view.reportedMessageIds).toEqual([t.fromSeller.id]);
    expect(view.messages.map((m) => m.id)).toEqual([t.fromSeller.id, t.fromBuyer.id]);
    expect(view.thread).toMatchObject({ buyerEmail: t.buyerEmail, buyerName: 'Sara Buyer' });
    expect(await views(t.thread.id)).toHaveLength(1);
  });

  it('an investigator needs a reason (422) and every open writes one audit row', async () => {
    const t = await newThread();
    await expect(staff.viewThread(admin, t.thread.id, {}, meta)).rejects.toMatchObject({
      status: 422,
    });
    await expect(
      staff.viewThread(admin, t.thread.id, { reason: 'abc' }, meta),
    ).rejects.toMatchObject({ status: 422 });
    expect(await views(t.thread.id)).toHaveLength(0);

    await staff.viewThread(admin, t.thread.id, { reason: 'Fraud case 12' }, meta);
    await staff.viewThread(admin, t.thread.id, { reason: 'Second look' }, meta);
    const rows = await views(t.thread.id);
    expect(rows.map((r) => r.reason)).toEqual(['Fraud case 12', 'Second look']);
    expect(rows[0]).toMatchObject({ actorAccountId: adminId, targetType: 'messaging_thread' });
    // No message text in the audit log.
    expect(JSON.stringify(rows.map((r) => r.after))).not.toContain('Rude');
  });

  it('files follow the same rule and the thread view carries no file links', async () => {
    const t = await newThread();
    const att = await prisma.messageAttachment.create({
      data: {
        messageId: t.fromSeller.id,
        storageKey: `messages/${t.thread.id}/a.png`,
        mime: 'image/png',
        bytes: 10,
        originalName: 'a.png',
      },
    });
    await expect(
      staff.viewAttachment(moderator, t.thread.id, att.id, {}, meta),
    ).rejects.toMatchObject({ status: 404 });
    await expect(staff.viewAttachment(admin, t.thread.id, att.id, {}, meta)).rejects.toMatchObject({
      status: 422,
    });
    const view = await staff.viewThread(admin, t.thread.id, { reason: 'Check file' }, meta);
    expect(view.messages[0]?.attachments[0]?.viewUrl).toBe('');
    const file = await staff.viewAttachment(
      admin,
      t.thread.id,
      att.id,
      { reason: 'Check file' },
      meta,
    );
    expect(file.url).toContain(att.storageKey);
    expect(await views(t.thread.id)).toHaveLength(2);
  });

  it('search finds by email, shop and order, shows no text, and blank finds nothing', async () => {
    const t = await newThread();
    for (const q of [t.buyerEmail, t.orderNumber, `MS4 ${t.thread.sellerId}`]) {
      const res = await staff.search({ q });
      expect(res.items.map((i) => i.id)).toEqual([t.thread.id]);
      expect(JSON.stringify(res)).not.toContain('Rude');
    }
    expect(await staff.search({ q: '  ' })).toEqual({ items: [], nextCursor: null });
    expect(await staff.search({})).toEqual({ items: [], nextCursor: null });
  });

  it('only received messages can be reported, once, and only from the conversation', async () => {
    const t = await newThread();
    const other = await newThread();
    const first = await report(t);
    const second = await report(t);
    expect(second.id).toBe(first.id);
    const body = (messageId: string) => ({ messageId, reasonCategory: 'scam' });
    await expect(
      messaging.reportMessage('buyer', t.buyer, t.thread.id, body(t.fromBuyer.id)),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      messaging.reportMessage('buyer', t.buyer, t.thread.id, body(other.fromSeller.id)),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      messaging.reportMessage('buyer', other.buyer, t.thread.id, body(t.fromSeller.id)),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      reports.createReport(other.buyer.accountId, {
        targetType: 'message',
        targetId: t.fromSeller.id,
        reasonCategory: 'scam',
        evidenceText: 'trying the general endpoint',
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('a lock stops both sides (409), reads still work, unlock opens it again', async () => {
    const t = await newThread();
    await staff.lock(admin, t.thread.id, { reason: 'Buyer threatens the seller' }, meta);
    for (const [side, actor] of [
      ['buyer', t.buyer],
      ['seller', t.seller],
    ] as const) {
      await expect(
        messaging.sendMessage(side, actor, t.thread.id, { body: 'hi' }),
      ).rejects.toMatchObject({ code: 'THREAD_LOCKED', status: 409 });
      const list = await messaging.listMessages(side, actor, t.thread.id, {});
      expect(list.items).toHaveLength(2);
      expect(list.thread?.lockedAt).toBeTruthy();
      // The staff reason is not for the two parties.
      expect(JSON.stringify(list)).not.toContain('threatens');
    }
    await expect(
      staff.lock(admin, t.thread.id, { reason: 'again please' }, meta),
    ).rejects.toMatchObject({ status: 409 });
    await staff.unlock(admin, t.thread.id, { reason: 'Settled now' }, meta);
    await expect(
      messaging.sendMessage('buyer', t.buyer, t.thread.id, { body: 'hi' }),
    ).resolves.toBeTruthy();
  });

  it('a 7-day restriction ends by itself, a new one replaces it, and lift works', async () => {
    const t = await newThread();
    const accountId = t.buyer.accountId;
    const send = () => messaging.sendMessage('buyer', t.buyer, t.thread.id, { body: 'hi' });
    const { active } = await staff.restrict(
      moderator,
      { accountId, duration: '7d', reason: 'Rude messages' },
      meta,
    );
    const days = (new Date(active!.until!).getTime() - Date.now()) / DAY;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThanOrEqual(7);
    await expect(send()).rejects.toMatchObject({ code: 'MESSAGING_RESTRICTED', status: 403 });
    await expect(messaging.listMessages('buyer', t.buyer, t.thread.id, {})).resolves.toBeTruthy();

    await prisma.messagingRestriction.update({
      where: { id: active!.id },
      data: { until: new Date(Date.now() - 1000) },
    });
    await expect(send()).resolves.toBeTruthy();
    expect((await staff.getRestriction(accountId)).active).toBeNull();

    await staff.restrict(
      moderator,
      { accountId, duration: 'until_lifted', reason: 'Again rude' },
      meta,
    );
    await staff.restrict(
      moderator,
      { accountId, duration: '30d', reason: 'Shorter instead' },
      meta,
    );
    expect(await prisma.messagingRestriction.count({ where: { accountId, liftedAt: null } })).toBe(
      2,
    ); // the expired one and the 30-day one
    await staff.liftRestriction(moderator, accountId, { reason: 'Said sorry' }, meta);
    await expect(send()).resolves.toBeTruthy();
    await expect(
      staff.liftRestriction(moderator, accountId, { reason: 'Said sorry' }, meta),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      staff.restrict(admin, { accountId: adminId, duration: '7d', reason: 'not a user' }, meta),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('a warning is a system line only the warned side sees', async () => {
    const t = await newThread();
    await staff.warn(admin, t.thread.id, { targetSide: 'seller', reason: 'Stay polite' }, meta);
    const seller = await messaging.listMessages('seller', t.seller, t.thread.id, {});
    expect(seller.items[0]).toMatchObject({
      senderKind: 'system',
      systemKind: 'staff_warning_seller',
      body: 'Stay polite',
    });
    expect(seller.thread?.unreadCount).toBe(1);

    const buyer = await messaging.listMessages('buyer', t.buyer, t.thread.id, {});
    expect(JSON.stringify(buyer)).not.toContain('Stay polite');
    expect(buyer.thread).toMatchObject({ lastMessagePreview: 'Rude answer', unreadCount: 1 });
  });

  it('resolving a report warns, locks or restricts the sender, once, with its own audit row', async () => {
    const t = await newThread();
    const { id } = await report(t);
    const listed = (await reports.listAdminReports({})).items.find((r) => r.id === id);
    expect(listed).toMatchObject({
      threadId: t.thread.id,
      highlightMessageId: t.fromSeller.id,
      contactAttempts: false,
    });
    await expect(
      reports.resolveReport(
        moderator,
        id,
        {
          status: 'actioned',
          actionTaken: 'review_hidden',
          resolutionNote: 'wrong action',
        },
        meta,
      ),
    ).rejects.toMatchObject({ status: 422 });

    // RV-91: report work alone is not enough to act on a sender.
    await expect(
      reports.resolveReport(
        { ...moderator, grants: [] },
        id,
        { status: 'actioned', actionTaken: 'sender_restricted', resolutionNote: 'Insults' },
        meta,
      ),
    ).rejects.toMatchObject({ status: 403 });

    const restrict = () =>
      reports.resolveReport(
        moderator,
        id,
        {
          status: 'actioned',
          actionTaken: 'sender_restricted',
          restrictionDuration: '30d',
          resolutionNote: 'Insults',
        },
        meta,
      );
    const settled = await Promise.allSettled([restrict(), restrict()]);
    expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const { active } = await staff.getRestriction(t.seller.accountId);
    expect(active).toMatchObject({ reason: 'Insults' });
    expect(
      await prisma.auditEvent.count({
        where: { action: 'messaging.account_restricted', targetId: t.seller.accountId },
      }),
    ).toBe(1);

    const t2 = await newThread();
    await reports.resolveReport(
      moderator,
      (await report(t2)).id,
      {
        status: 'actioned',
        actionTaken: 'message_warned',
        resolutionNote: 'Please stay polite',
      },
      meta,
    );
    const list = await messaging.listMessages('seller', t2.seller, t2.thread.id, {});
    expect(list.items[0]?.systemKind).toBe('staff_warning_seller');

    const t3 = await newThread();
    await reports.resolveReport(
      moderator,
      (await report(t3)).id,
      {
        status: 'actioned',
        actionTaken: 'thread_locked',
        resolutionNote: 'Threats',
      },
      meta,
    );
    await expect(
      messaging.sendMessage('buyer', t3.buyer, t3.thread.id, { body: 'hi' }),
    ).rejects.toMatchObject({ code: 'THREAD_LOCKED' });
  });

  it('a contact-attempts flag opens only the thread where the tries were made', async () => {
    const t = await newThread();
    const quiet = await newThread();
    // Same buyer, second conversation without any tries.
    await prisma.messageThread.update({
      where: { id: quiet.thread.id },
      data: { buyerAccountId: t.buyer.accountId },
    });
    for (let i = 0; i < 3; i++) {
      await expect(
        messaging.sendMessage('buyer', t.buyer, t.thread.id, { body: 'Call me 0300 1234567' }),
      ).rejects.toMatchObject({ code: 'CONTACT_DETAILS_NOT_ALLOWED' });
    }
    const flag = (await reports.listAdminReports({})).items.find(
      (r) => r.contactAttempts && r.threadId === t.thread.id,
    );
    expect(flag).toMatchObject({ highlightMessageId: null });
    await expect(staff.viewThread(moderator, t.thread.id, {}, meta)).resolves.toBeTruthy();
    await expect(staff.viewThread(moderator, quiet.thread.id, {}, meta)).rejects.toMatchObject({
      status: 404,
    });
    await reports.resolveReport(
      moderator,
      flag!.id,
      {
        status: 'actioned',
        actionTaken: 'message_warned',
        resolutionNote: 'Keep contact here',
      },
      meta,
    );
    const list = await messaging.listMessages('buyer', t.buyer, t.thread.id, {});
    expect(list.items[0]?.systemKind).toBe('staff_warning_buyer');
  });

  it('an anonymized buyer is "Former customer" in the thread and the text stays', async () => {
    const t = await newThread();
    await prisma.account.update({
      where: { id: t.buyer.accountId },
      data: { email: anonymizedEmail(t.buyer.accountId), buyerStatus: 'anonymized' },
    });
    const list = await messaging.listMessages('seller', t.seller, t.thread.id, {});
    expect(list.thread?.otherPartyName).toBe('Former customer');
    expect(list.items.map((m) => m.body)).toContain('Hello');
  });
});

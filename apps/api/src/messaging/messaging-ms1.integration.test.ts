import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import type { ApiEnv } from '../config/env.js';
import { MessagingService } from './messaging.service.js';

const hasDb = Boolean(process.env.DATABASE_URL);

function makeBuyerActor(accountId: string): Actor {
  return {
    accountId,
    plane: 'marketplace',
    grants: [
      { role: Role.BUYER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.BUYER },
    ],
  };
}

function makeSellerActor(accountId: string, sellerId: string): Actor {
  return {
    accountId,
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
}

describe.skipIf(!hasDb)('Messaging MS1 integration (scratch DB)', () => {
  let prisma: PrismaService;
  let service: MessagingService;
  const mockFiles = new Map<string, Buffer>();

  const buyer1Id = randomUUID();
  const buyer2Id = randomUUID();
  const seller1AccountId = randomUUID();
  const seller2AccountId = randomUUID();
  const seller1Id = randomUUID();
  const seller2Id = randomUUID();
  const order1Id = randomUUID();
  const subOrder1Id = randomUUID();
  const return1Id = randomUUID();
  const replacementOrderId = randomUUID();
  const replacementSubOrderId = randomUUID();

  let buyer1: Actor;
  let buyer2: Actor;
  let seller1: Actor;
  let seller2: Actor;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();

    const storage = new StorageService({
      NODE_ENV: 'test',
      STORAGE_PROVIDER: 'local',
      STORAGE_BUCKET: 'test',
      STORAGE_REGION: 'us-east-1',
      STORAGE_FORCE_PATH_STYLE: true,
      STORAGE_PUBLIC_BASE_URL: 'http://localhost:4000/uploads',
      STORAGE_UPLOAD_BASE_URL: 'http://localhost:4000',
      STORAGE_HMAC_SECRET: 'test-storage-hmac-secret-32-chars-long',
      REKOGNITION_ENABLED: false,
    } as ApiEnv);
    vi.spyOn(storage, 'createMessageAttachmentUploadUrl').mockImplementation(
      async (threadId: string, fileName: string) => ({
        uploadUrl: `http://localhost:4000/admin/v1/storage/upload?key=messages/${threadId}/${fileName}`,
        fileKey: `messages/${threadId}/${fileName}`,
        publicUrl: '',
      }),
    );
    vi.spyOn(storage, 'createViewUrl').mockImplementation(
      async (key: string, _expiresIn = 300, downloadName?: string) =>
        `https://cdn.test/view?key=${encodeURIComponent(key)}${downloadName ? `&download=${encodeURIComponent(downloadName)}` : ''}`,
    );
    vi.spyOn(storage, 'readFileBuffer').mockImplementation(async (key: string) => {
      const buf = mockFiles.get(key);
      if (!buf) throw new Error('Missing mock file');
      return buf;
    });

    service = new MessagingService(prisma, storage);

    buyer1 = makeBuyerActor(buyer1Id);
    buyer2 = makeBuyerActor(buyer2Id);
    seller1 = makeSellerActor(seller1AccountId, seller1Id);
    seller2 = makeSellerActor(seller2AccountId, seller2Id);

    await prisma.account.createMany({
      data: [
        { id: buyer1Id, email: `ms1-b1-${buyer1Id.slice(0, 8)}@test.local`, plane: 'marketplace' },
        { id: buyer2Id, email: `ms1-b2-${buyer2Id.slice(0, 8)}@test.local`, plane: 'marketplace' },
        {
          id: seller1AccountId,
          email: `ms1-s1-${seller1AccountId.slice(0, 8)}@test.local`,
          plane: 'marketplace',
        },
        {
          id: seller2AccountId,
          email: `ms1-s2-${seller2AccountId.slice(0, 8)}@test.local`,
          plane: 'marketplace',
        },
      ],
    });

    await prisma.seller.createMany({
      data: [
        {
          id: seller1Id,
          accountId: seller1AccountId,
          legalName: 'MS1 Legal Seller 1',
          country: 'US',
          status: 'approved',
        },
        {
          id: seller2Id,
          accountId: seller2AccountId,
          legalName: 'MS1 Legal Seller 2',
          country: 'US',
          status: 'approved',
        },
      ],
    });

    await prisma.shop.create({
      data: {
        id: randomUUID(),
        sellerId: seller1Id,
        slug: `ms1-shop-${seller1Id.slice(0, 8)}`,
        displayName: 'Apex Test Shop',
      },
    });

    await prisma.order.create({
      data: {
        id: order1Id,
        orderNumber: `SN-MS1-${order1Id.slice(0, 8)}`,
        accountId: buyer1Id,
        checkoutSessionId: randomUUID(),
        idempotencyKey: order1Id,
        currency: 'USD',
        itemsSubtotalMinor: 2000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 2000n,
        paymentMethodType: 'card',
        shippingAddress: { fullName: 'Sara Buyer' },
      },
    });

    await prisma.subOrder.create({
      data: {
        id: subOrder1Id,
        orderId: order1Id,
        sellerId: seller1Id,
        sellerNameSnapshot: 'Apex Test Shop',
        itemsSubtotalMinor: 2000n,
        shippingMinor: 0n,
        taxMinor: 0n,
        totalMinor: 2000n,
      },
    });

    await prisma.returnRequest.create({
      data: {
        id: return1Id,
        returnNumber: `RT-261215-${return1Id.slice(0, 6).toUpperCase()}`,
        orderId: order1Id,
        subOrderId: subOrder1Id,
        buyerAccountId: buyer1Id,
        sellerId: seller1Id,
        resolution: 'replace',
        reasonKind: 'seller_fault',
      },
    });

    await prisma.order.create({
      data: {
        id: replacementOrderId,
        orderNumber: `SN-MS1-R-${replacementOrderId.slice(0, 8)}`,
        accountId: buyer1Id,
        checkoutSessionId: randomUUID(),
        idempotencyKey: replacementOrderId,
        currency: 'USD',
        itemsSubtotalMinor: 0n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 0n,
        paymentMethodType: 'card',
        shippingAddress: { fullName: 'Sara Buyer' },
      },
    });

    await prisma.subOrder.create({
      data: {
        id: replacementSubOrderId,
        orderId: replacementOrderId,
        sellerId: seller1Id,
        sellerNameSnapshot: 'Apex Test Shop',
        itemsSubtotalMinor: 0n,
        shippingMinor: 0n,
        taxMinor: 0n,
        totalMinor: 0n,
        replacementOfReturnId: return1Id,
      },
    });
  });

  afterAll(async () => {
    await prisma.misinformationReport.deleteMany({
      where: { targetId: { in: [buyer1Id, buyer2Id, seller1AccountId, seller2AccountId] } },
    });
    await prisma.messagingRestriction.deleteMany({
      where: { accountId: { in: [buyer1Id, buyer2Id, seller1AccountId, seller2AccountId] } },
    });
    await prisma.messagingSavedReply.deleteMany({
      where: { sellerId: { in: [seller1Id, seller2Id] } },
    });
    await prisma.messageThread.deleteMany({
      where: { buyerAccountId: { in: [buyer1Id, buyer2Id] } },
    });
    await prisma.subOrder.deleteMany({
      where: { id: { in: [replacementSubOrderId, subOrder1Id] } },
    });
    await prisma.returnRequest.deleteMany({ where: { id: return1Id } });
    await prisma.order.deleteMany({ where: { id: { in: [replacementOrderId, order1Id] } } });
    await prisma.shop.deleteMany({ where: { sellerId: { in: [seller1Id, seller2Id] } } });
    await prisma.seller.deleteMany({ where: { id: { in: [seller1Id, seller2Id] } } });
    await prisma.account.deleteMany({
      where: { id: { in: [buyer1Id, buyer2Id, seller1AccountId, seller2AccountId] } },
    });
    await prisma.$disconnect();
  });

  it('happy path: buyer & seller order thread, names, attachments, read forward-only, reply_stat, replacement parcel', async () => {
    const thread = await service.startOrderThread('buyer', buyer1, subOrder1Id);
    expect(thread.otherPartyName).toBe('Apex Test Shop');

    // Replacement parcel resolves to the original parcel's thread (MS-T17)
    const viaReplacement = await service.startOrderThread('buyer', buyer1, replacementSubOrderId);
    expect(viaReplacement.id).toBe(thread.id);

    // Seller sees shipping name (MS-P5)
    const sellerList = await service.listSellerThreads(seller1, { tab: 'all' });
    expect(sellerList.items.find((t) => t.id === thread.id)?.otherPartyName).toBe('Sara Buyer');

    // Upload & send PDF attachment
    const pdfKey = `messages/${thread.id}/receipt.pdf`;
    mockFiles.set(pdfKey, Buffer.from('%PDF-1.4\nhello\n%%EOF'));
    const m1 = await service.sendMessage('buyer', buyer1, thread.id, {
      body: 'Does M fit a 40 inch chest?',
      attachmentKeys: [pdfKey],
    });
    expect(m1.attachments[0]?.mime).toBe('application/pdf');
    expect(m1.attachments[0]?.viewUrl).toContain('download=receipt.pdf');

    // Open reply_stat created
    const openStat = await prisma.messagingReplyStat.findFirst({
      where: { threadId: thread.id, sellerReplyAt: null },
    });
    expect(openStat).not.toBeNull();

    // Seller replies -> closes reply_stat turn
    const m2 = await service.sendMessage('seller', seller1, thread.id, {
      body: 'Yes, it fits true to size.',
    });
    const closedStat = await prisma.messagingReplyStat.findUnique({ where: { id: openStat!.id } });
    expect(closedStat?.sellerReplyAt).not.toBeNull();

    // Forward-only read rule
    await service.markThreadRead('buyer', buyer1, thread.id, m2.id);
    const backAttempt = await service.markThreadRead('buyer', buyer1, thread.id, m1.id);
    expect(backAttempt.lastReadMessageId).toBe(m2.id);

    // Attachment view for member works
    const attView = await service.getAttachmentViewUrl(
      'buyer',
      buyer1,
      thread.id,
      m1.attachments[0]!.id,
    );
    expect(attView.url).toContain('download=receipt.pdf');

    // IDOR: buyer2 & seller2 get 404 on every endpoint incl. attachment view and start on other's parcel
    await expect(service.listMessages('buyer', buyer2, thread.id, {})).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      service.sendMessage('buyer', buyer2, thread.id, { body: 'hi' }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(service.markThreadRead('buyer', buyer2, thread.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(service.toggleBuyerMute(buyer2Id, thread.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      service.createUploadUrl('buyer', buyer2, thread.id, 'a.pdf', 'application/pdf'),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.getAttachmentViewUrl('buyer', buyer2, thread.id, m1.attachments[0]!.id),
    ).rejects.toMatchObject({ status: 404 });

    await expect(service.listMessages('seller', seller2, thread.id, {})).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      service.getAttachmentViewUrl('seller', seller2, thread.id, m1.attachments[0]!.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(service.startOrderThread('seller', seller2, subOrder1Id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(service.listMessages('buyer', buyer1, 'not-a-uuid', {})).rejects.toMatchObject({
      status: 404,
    });
  });

  it('enforces MS-T7 send checks order: restriction 403 before screening, lock 409, 2001->422, contact->422 + 3 attempts report, rate limit 429', async () => {
    const thread = await service.startOrderThread('buyer', buyer1, subOrder1Id);

    // 1. Restriction (403) MUST fire BEFORE screening (422) even when body has a phone number!
    const restriction = await prisma.messagingRestriction.create({
      data: {
        accountId: buyer1Id,
        reason: 'Repeated violations',
        createdBy: seller1AccountId,
      },
    });
    await expect(
      service.sendMessage('buyer', buyer1, thread.id, { body: 'Call me 0300 1234567' }),
    ).rejects.toMatchObject({ code: 'MESSAGING_RESTRICTED', status: 403 });
    await prisma.messagingRestriction.delete({ where: { id: restriction.id } });

    // 2. Lock (409)
    await prisma.messageThread.update({
      where: { id: thread.id },
      data: { lockedAt: new Date(), lockedReason: 'Abuse' },
    });
    await expect(
      service.sendMessage('buyer', buyer1, thread.id, { body: 'hello' }),
    ).rejects.toMatchObject({ code: 'THREAD_LOCKED', status: 409 });
    await prisma.messageThread.update({
      where: { id: thread.id },
      data: { lockedAt: null, lockedReason: null },
    });

    // 3. Length 2,001 -> 422
    await expect(
      service.sendMessage('buyer', buyer1, thread.id, { body: 'a'.repeat(2001) }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 422 });

    // 4. Contact detail -> 422 + blocked_attempt; 3 attempts -> 1 report; 4th -> still 1 open report
    for (let i = 0; i < 4; i++) {
      await expect(
        service.sendMessage('buyer', buyer1, thread.id, { body: 'Email me test@example.com' }),
      ).rejects.toMatchObject({ code: 'CONTACT_DETAILS_NOT_ALLOWED', status: 422 });
    }
    const attempts = await prisma.messagingBlockedAttempt.count({ where: { accountId: buyer1Id } });
    expect(attempts).toBe(4);
    const reports = await prisma.misinformationReport.count({
      where: {
        targetType: 'message',
        targetId: buyer1Id,
        status: { in: ['pending', 'investigating'] },
      },
    });
    expect(reports).toBe(1);

    // 5. Rate limit: 21st message in a minute -> 429
    for (let i = 0; i < 20; i++) {
      await service.sendMessage(
        'seller',
        seller2,
        (
          await prisma.messageThread.create({
            data: {
              kind: 'order',
              buyerAccountId: buyer2Id,
              sellerId: seller2Id,
              subOrderId: (
                await prisma.subOrder.create({
                  data: {
                    id: randomUUID(),
                    orderId: (
                      await prisma.order.create({
                        data: {
                          id: randomUUID(),
                          orderNumber: `SN-RL-${i}-${randomUUID().slice(0, 6)}`,
                          accountId: buyer2Id,
                          checkoutSessionId: randomUUID(),
                          idempotencyKey: randomUUID(),
                          currency: 'USD',
                          itemsSubtotalMinor: 100n,
                          shippingTotalMinor: 0n,
                          taxTotalMinor: 0n,
                          grandTotalMinor: 100n,
                          paymentMethodType: 'card',
                          shippingAddress: { fullName: 'RL Buyer' },
                        },
                      })
                    ).id,
                    sellerId: seller2Id,
                    sellerNameSnapshot: 'Seller 2',
                    itemsSubtotalMinor: 100n,
                    shippingMinor: 0n,
                    taxMinor: 0n,
                    totalMinor: 100n,
                  },
                })
              ).id,
            },
          })
        ).id,
        { body: `msg ${i}` },
      );
    }
    const rlThread = await prisma.messageThread.findFirstOrThrow({
      where: { sellerId: seller2Id },
    });
    await expect(
      service.sendMessage('seller', seller2, rlThread.id, { body: '21st message' }),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429 });
  });

  it('enforces max 20 saved replies and updated_at 409 guard', async () => {
    for (let i = 0; i < 20; i++) {
      await service.createSavedReply(seller1, { text: `Template ${i}` });
    }
    await expect(service.createSavedReply(seller1, { text: 'Template 21' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
    });

    const list = await service.listSavedReplies(seller1);
    const first = list[0]!;
    await expect(
      service.updateSavedReply(seller1, first.id, {
        text: 'Updated',
        expectedUpdatedAt: new Date(0).toISOString(),
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
  });
});

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import type { ApiEnv } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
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

describe.skipIf(!hasDb)('Messaging MS2 pre-sale, blocks & daily limit (scratch DB)', () => {
  let prisma: PrismaService;
  let service: MessagingService;

  const buyerId = randomUUID();
  const buyer2Id = randomUUID();
  const sellerIds: string[] = [];
  const sellerAccIds: string[] = [];
  const catId = randomUUID();
  const prod1Id = randomUUID();
  const prod2Id = randomUUID();
  const var1Id = randomUUID();
  const var2Id = randomUUID();
  const orderId = randomUUID();
  const subOrderId = randomUUID();

  let buyer: Actor;
  let buyer2: Actor;
  let seller1Actor: Actor;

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

    service = new MessagingService(prisma, storage);

    buyer = makeBuyerActor(buyerId);
    buyer2 = makeBuyerActor(buyer2Id);

    await prisma.account.createMany({
      data: [
        { id: buyerId, email: `ms2-b1-${buyerId.slice(0, 8)}@test.local`, plane: 'marketplace' },
        { id: buyer2Id, email: `ms2-b2-${buyer2Id.slice(0, 8)}@test.local`, plane: 'marketplace' },
      ],
    });

    await prisma.address.create({
      data: {
        accountId: buyerId,
        fullName: 'Sara Khan',
        line1: '1 Main St',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
        country: 'US',
        phone: '+15551234567',
        isDefault: true,
      },
    });

    // Create 11 approved sellers so we can test the 10/day pre-sale limit
    for (let i = 0; i < 11; i++) {
      const sAcc = randomUUID();
      const sId = randomUUID();
      sellerAccIds.push(sAcc);
      sellerIds.push(sId);
      await prisma.account.create({
        data: { id: sAcc, email: `ms2-s${i}-${sAcc.slice(0, 6)}@test.local`, plane: 'marketplace' },
      });
      await prisma.seller.create({
        data: {
          id: sId,
          accountId: sAcc,
          legalName: `MS2 Seller ${i}`,
          country: 'US',
          status: 'approved',
        },
      });
      await prisma.shop.create({
        data: {
          id: randomUUID(),
          sellerId: sId,
          slug: `ms2-shop-${i}-${sId.slice(0, 6)}`,
          displayName: `MS2 Shop ${i}`,
        },
      });
    }

    seller1Actor = makeSellerActor(sellerAccIds[0]!, sellerIds[0]!);

    await prisma.category.create({
      data: {
        id: catId,
        slug: `ms2-cat-${catId.slice(0, 6)}`,
        nameI18n: { en: 'MS2 Cat' },
      },
    });

    await prisma.product.createMany({
      data: [
        {
          id: prod1Id,
          slug: `ms2-p1-${prod1Id.slice(0, 6)}`,
          categoryId: catId,
          titleI18n: { en: 'Classic Cotton Tee' },
          descriptionI18n: { en: { type: 'doc', content: [] } },
          status: 'active',
        },
        {
          id: prod2Id,
          slug: `ms2-p2-${prod2Id.slice(0, 6)}`,
          categoryId: catId,
          titleI18n: { en: 'Denim Jacket' },
          descriptionI18n: { en: { type: 'doc', content: [] } },
          status: 'active',
        },
      ],
    });

    await prisma.variant.createMany({
      data: [
        {
          id: var1Id,
          productId: prod1Id,
          skuCode: `MS2-V1-${var1Id.slice(0, 6)}`,
          comboSignature: `ms2-1-${var1Id.slice(0, 6)}`,
          status: 'active',
        },
        {
          id: var2Id,
          productId: prod2Id,
          skuCode: `MS2-V2-${var2Id.slice(0, 6)}`,
          comboSignature: `ms2-2-${var2Id.slice(0, 6)}`,
          status: 'active',
        },
      ],
    });

    await prisma.offer.createMany({
      data: [
        {
          id: randomUUID(),
          variantId: var1Id,
          sellerId: sellerIds[0]!,
          priceMinor: 1999n,
          currency: 'USD',
          status: 'active',
        },
        {
          id: randomUUID(),
          variantId: var2Id,
          sellerId: sellerIds[0]!,
          priceMinor: 4999n,
          currency: 'USD',
          status: 'active',
        },
      ],
    });

    await prisma.order.create({
      data: {
        id: orderId,
        orderNumber: `SN-MS2-${orderId.slice(0, 8)}`,
        accountId: buyerId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: orderId,
        currency: 'USD',
        itemsSubtotalMinor: 1999n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1999n,
        paymentMethodType: 'card',
        shippingAddress: { fullName: 'Sara Khan' },
      },
    });
    await prisma.subOrder.create({
      data: {
        id: subOrderId,
        orderId,
        sellerId: sellerIds[0]!,
        sellerNameSnapshot: 'MS2 Shop 0',
        itemsSubtotalMinor: 1999n,
        shippingMinor: 0n,
        taxMinor: 0n,
        totalMinor: 1999n,
      },
    });
  });

  afterAll(async () => {
    await prisma.messagingBlock.deleteMany({ where: { sellerId: { in: sellerIds } } });
    await prisma.messageThread.deleteMany({
      where: { buyerAccountId: { in: [buyerId, buyer2Id] } },
    });
    await prisma.subOrder.deleteMany({ where: { id: subOrderId } });
    await prisma.order.deleteMany({ where: { id: orderId } });
    await prisma.offer.deleteMany({ where: { sellerId: { in: sellerIds } } });
    await prisma.variant.deleteMany({ where: { id: { in: [var1Id, var2Id] } } });
    await prisma.product.deleteMany({ where: { id: { in: [prod1Id, prod2Id] } } });
    await prisma.category.deleteMany({ where: { id: catId } });
    await prisma.shop.deleteMany({ where: { sellerId: { in: sellerIds } } });
    await prisma.seller.deleteMany({ where: { id: { in: sellerIds } } });
    await prisma.address.deleteMany({ where: { accountId: { in: [buyerId, buyer2Id] } } });
    await prisma.account.deleteMany({
      where: { id: { in: [buyerId, buyer2Id, ...sellerAccIds] } },
    });
    await prisma.$disconnect();
  });

  it('one pre-sale thread per pair, product card de-dup, pre-sale name format, seller start -> 403', async () => {
    const t1 = await service.startThread('buyer', buyer, {
      sellerId: sellerIds[0]!,
      productId: prod1Id,
    });
    expect(t1.kind).toBe('pre_sale');

    // Reopening from same product does NOT duplicate card
    const t1Again = await service.startThread('buyer', buyer, {
      sellerId: sellerIds[0]!,
      productId: prod1Id,
    });
    expect(t1Again.id).toBe(t1.id);

    // Opening from shop page (no productId) returns same thread
    const t1Shop = await service.startThread('buyer', buyer, { sellerId: sellerIds[0]! });
    expect(t1Shop.id).toBe(t1.id);

    // Opening from a second product appends a second card
    await service.startThread('buyer', buyer, {
      sellerId: sellerIds[0]!,
      productId: prod2Id,
    });
    const msgs = await service.listMessages('buyer', buyer, t1.id, {});
    const cardIds = msgs.items.filter((m) => m.product !== null).map((m) => m.product!.id);
    expect(cardIds).toEqual([prod2Id, prod1Id]);

    // Seller sees First Name + Last Initial (no email) in pre-sale list
    const sList = await service.listSellerThreads(seller1Actor, { tab: 'pre_sale' });
    expect(sList.items.find((t) => t.id === t1.id)?.otherPartyName).toBe('Sara K.');

    // Seller cannot start a pre-sale thread -> 403 SELLER_CANNOT_START
    await expect(
      service.startThread('seller', seller1Actor, { sellerId: sellerIds[0]! }),
    ).rejects.toMatchObject({ code: 'SELLER_CANNOT_START', status: 403 });
  });

  it('block refuses pre-sale send and start, order thread still sends, unblock restores', async () => {
    const preSale = await service.startThread('buyer', buyer, { sellerId: sellerIds[0]! });
    const orderThread = await service.startThread('buyer', buyer, { subOrderId });

    await service.blockBuyer(seller1Actor, { buyerAccountId: buyerId });

    // Pre-sale send refused with 409 BLOCKED
    await expect(
      service.sendMessage('buyer', buyer, preSale.id, { body: 'Still blocked?' }),
    ).rejects.toMatchObject({ code: 'BLOCKED', status: 409 });

    // Pre-sale start refused with 409 BLOCKED
    await expect(
      service.startThread('buyer', buyer, { sellerId: sellerIds[0]! }),
    ).rejects.toMatchObject({ code: 'BLOCKED', status: 409 });

    // Order thread with same seller still works!
    const orderMsg = await service.sendMessage('buyer', buyer, orderThread.id, {
      body: 'Order question while blocked in pre-sale',
    });
    expect(orderMsg.body).toBe('Order question while blocked in pre-sale');

    // Unblock restores pre-sale send & start
    await service.unblockBuyer(seller1Actor, buyerId);
    const restored = await service.sendMessage('buyer', buyer, preSale.id, {
      body: 'Now unblocked',
    });
    expect(restored.body).toBe('Now unblocked');
  });

  it('enforces 10 new pre-sale threads per UTC day (11th -> 429, reopening existing -> 200)', async () => {
    for (let i = 0; i < 10; i++) {
      const th = await service.startThread('buyer', buyer2, { sellerId: sellerIds[i]! });
      expect(th.kind).toBe('pre_sale');
    }

    // 11th NEW pre-sale thread -> 429 PRE_SALE_LIMIT
    await expect(
      service.startThread('buyer', buyer2, { sellerId: sellerIds[10]! }),
    ).rejects.toMatchObject({ code: 'PRE_SALE_LIMIT', status: 429 });

    // Reopening an existing thread on the 11th try succeeds
    const existing = await service.startThread('buyer', buyer2, { sellerId: sellerIds[0]! });
    expect(existing.kind).toBe('pre_sale');
  });

  it('shows the price of the seller in the conversation and keeps absolute picture links', async () => {
    await prisma.offer.create({
      data: {
        variantId: var1Id,
        sellerId: sellerIds[1]!,
        priceMinor: 999n,
        currency: 'USD',
        status: 'active',
      },
    });
    const media = await prisma.mediaAsset.create({
      data: {
        ownerType: 'product',
        ownerId: prod1Id,
        kind: 'image',
        fileKey: 'http://cdn.test/tee.webp',
        position: 0,
        status: 'active',
      },
    });
    const thread = await service.startPreSaleThread(buyer2Id, sellerIds[0]!, prod1Id);
    const { items } = await service.listMessages('buyer', buyer2, thread.id, {});
    expect(items[0]?.product).toMatchObject({
      priceMinor: 1999,
      imageUrl: 'http://cdn.test/tee.webp',
    });
    expect(thread).toMatchObject({ lastMessagePreview: null, lastMessageContent: 'product' });
    await prisma.mediaAsset.delete({ where: { id: media.id } });
  });

  it('a restricted buyer cannot start a conversation; a locked one opens without a new card', async () => {
    const thread = await service.startPreSaleThread(buyer2Id, sellerIds[0]!, prod1Id);
    await prisma.messageThread.update({
      where: { id: thread.id },
      data: { lockedAt: new Date() },
    });
    const before = await prisma.message.count({ where: { threadId: thread.id } });
    await service.startPreSaleThread(buyer2Id, sellerIds[0]!, prod2Id);
    expect(await prisma.message.count({ where: { threadId: thread.id } })).toBe(before);

    const restriction = await prisma.messagingRestriction.create({
      data: { accountId: buyer2Id, reason: 'test', createdBy: buyerId },
    });
    await expect(service.startPreSaleThread(buyer2Id, sellerIds[2]!)).rejects.toMatchObject({
      code: 'MESSAGING_RESTRICTED',
      status: 403,
    });
    await prisma.messagingRestriction.delete({ where: { id: restriction.id } });
  });

  it('parallel starts stay within the daily limit, make one card, and page without gaps', async () => {
    const accountId = randomUUID();
    const racer = makeBuyerActor(accountId);
    await prisma.account.create({
      data: { id: accountId, email: `ms2-r-${accountId}@test.local`, plane: 'marketplace' },
    });
    const results = await Promise.allSettled(
      sellerIds.map((id) => service.startPreSaleThread(accountId, id)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    expect(await prisma.messageThread.count({ where: { buyerAccountId: accountId } })).toBe(10);

    const withShop = await prisma.messageThread.findFirst({
      where: { buyerAccountId: accountId, sellerId: sellerIds[0]! },
    });
    if (withShop) {
      await Promise.all(
        [1, 2, 3].map(() => service.startPreSaleThread(accountId, sellerIds[0]!, prod1Id)),
      );
      expect(await prisma.message.count({ where: { threadId: withShop.id } })).toBe(1);
    }

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await service.listBuyerThreads(accountId, {
        limit: 3,
        ...(cursor ? { cursor } : {}),
      });
      seen.push(...page.items.map((t) => t.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toHaveLength(10);
    expect(new Set(seen).size).toBe(10);

    await prisma.messageThread.deleteMany({ where: { buyerAccountId: accountId } });
    await prisma.account.delete({ where: { id: racer.accountId } });
  });

  it('counts unread over the whole inbox on a one-row page, and search matches the shown name', async () => {
    const accountId = randomUUID();
    const other = makeBuyerActor(accountId);
    await prisma.account.create({
      data: { id: accountId, email: `ms2-u-${accountId}@test.local`, plane: 'marketplace' },
    });
    const t1 = await service.startPreSaleThread(accountId, sellerIds[3]!);
    const t2 = await service.startPreSaleThread(accountId, sellerIds[4]!);
    for (const [thread, idx] of [
      [t1, 3],
      [t2, 4],
    ] as const) {
      await service.sendMessage(
        'seller',
        makeSellerActor(sellerAccIds[idx]!, sellerIds[idx]!),
        thread.id,
        { body: 'Hello from the shop' },
      );
    }
    const page = await service.listBuyerThreads(accountId, { limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.totalUnread).toBe(2);

    await prisma.notification.create({
      data: { accountId, type: 'buyer.message_new', payload: { threadId: t1.id } },
    });
    await service.markThreadRead('buyer', other, t1.id);
    expect(await prisma.notification.count({ where: { accountId, readAt: null } })).toBe(0);
    expect((await service.listBuyerThreads(accountId, { limit: 1 })).totalUnread).toBe(1);
    const unread = await service.listBuyerThreads(accountId, { unreadOnly: 'true' });
    expect(unread.items.map((t) => t.id)).toEqual([t2.id]);

    const found = await service.listSellerThreads(seller1Actor, { q: 'sara' });
    expect(found.items.length).toBeGreaterThan(0);
    expect(found.items.every((t) => t.otherPartyName.startsWith('Sara'))).toBe(true);
    // The seller sees "Sara K.", so the full surname must not confirm who it is.
    expect(
      (await service.listSellerThreads(seller1Actor, { q: 'khan', tab: 'pre_sale' })).items,
    ).toHaveLength(0);

    await prisma.notification.deleteMany({ where: { accountId } });
    await prisma.messageThread.deleteMany({ where: { buyerAccountId: accountId } });
    await prisma.account.delete({ where: { id: accountId } });
  });

  it('parallel saved replies stop at 20 and contact attempts raise one report with a staff event', async () => {
    const saved = await Promise.allSettled(
      Array.from({ length: 24 }, (_, i) =>
        service.createSavedReply(seller1Actor, { text: `Reply ${i}` }),
      ),
    );
    expect(saved.filter((r) => r.status === 'fulfilled')).toHaveLength(20);
    const positions = (await service.listSavedReplies(seller1Actor)).map((r) => r.position);
    expect(new Set(positions).size).toBe(20);
    await prisma.messagingSavedReply.deleteMany({ where: { sellerId: sellerIds[0]! } });

    const thread = await service.startOrderThread('buyer', buyer, subOrderId);
    await Promise.allSettled(
      [1, 2, 3, 4].map(() =>
        service.sendMessage('buyer', buyer, thread.id, { body: 'mail me@gmail.com' }),
      ),
    );
    const reports = await prisma.misinformationReport.findMany({
      where: { targetType: 'message', targetId: buyerId },
    });
    expect(reports).toHaveLength(1);
    expect(
      await prisma.reviewOutbox.count({
        where: { aggregateId: reports[0]!.id, eventType: 'review.report_submitted' },
      }),
    ).toBe(1);
    await prisma.reviewOutbox.deleteMany({ where: { aggregateId: reports[0]!.id } });
    await prisma.misinformationReport.deleteMany({ where: { targetId: buyerId } });
  });
});

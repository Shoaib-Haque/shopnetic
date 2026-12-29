import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RedisService } from '../redis/redis.service.js';
import type { StorageService } from '../storage/storage.service.js';
import { MessagingService } from './messaging.service.js';

describe('MessagingService typing members cache refresh (RV-97)', () => {
  const threadId = randomUUID();
  const buyerId = randomUUID();
  const sellerAccountId = randomUUID();
  const sellerId = randomUUID();
  const messageId = randomUUID();
  const buyer: Actor = {
    accountId: buyerId,
    plane: 'marketplace',
    grants: [
      {
        role: Role.BUYER,
        scopeType: 'self',
        scopeId: null,
        permissions: ROLE_PERMISSIONS[Role.BUYER],
      },
    ],
  };

  function makeThread() {
    return {
      id: threadId,
      kind: 'order',
      buyerAccountId: buyerId,
      sellerId,
      subOrderId: randomUUID(),
      productId: null,
      offerId: null,
      subject: null,
      buyerLastReadMessageId: messageId,
      sellerLastReadMessageId: null,
      lastMessageAt: new Date('2026-12-29T08:00:00Z'),
      closedAt: null,
      lockedAt: null,
      lockedByAccountId: null,
      lockedReason: null,
      createdAt: new Date('2026-12-29T08:00:00Z'),
      updatedAt: new Date('2026-12-29T08:00:00Z'),
      seller: {
        id: sellerId,
        accountId: sellerAccountId,
        legalName: 'Shop',
        shop: { displayName: 'Shop', slug: 'shop' },
      },
      buyer: { id: buyerId, email: 'buyer@test.local', buyerStatus: 'active' },
      subOrder: null,
      product: null,
    };
  }

  it('refreshes thread members TTL on markThreadRead and sendMessage', async () => {
    const sadd = vi.fn().mockResolvedValue(2);
    const expire = vi.fn().mockResolvedValue(1);
    const redis = { client: { sadd, expire } } as object as RedisService;
    const thread = makeThread();
    const createdMessage = {
      id: randomUUID(),
      threadId,
      senderKind: 'buyer',
      senderAccountId: buyerId,
      body: 'Hello',
      systemKind: null,
      hiddenAt: null,
      attachments: [],
      createdAt: new Date('2026-12-29T08:01:00Z'),
    };
    const tx = {
      message: { create: vi.fn().mockResolvedValue(createdMessage) },
      messageThread: { update: vi.fn().mockResolvedValue(thread), updateMany: vi.fn() },
      messagingReplyStat: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
      sellerMember: { findMany: vi.fn().mockResolvedValue([]) },
      outbox: { create: vi.fn() },
    };
    const prisma = {
      messageThread: {
        findUnique: vi.fn().mockResolvedValue(thread),
      },
      message: {
        findFirst: vi.fn().mockResolvedValue({ id: messageId }),
      },
      notification: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      messagingRestriction: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      sellerMember: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      sellerBuyerBlock: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as object as PrismaService;
    const storage = {} as object as StorageService;

    const svc = new MessagingService(prisma, storage, redis);

    await svc.markThreadRead('buyer', buyer, threadId, messageId);
    expect(sadd).toHaveBeenCalledWith(
      `messaging:thread:${threadId}:members`,
      `buyer:${buyerId}`,
      `seller:${sellerAccountId}`,
    );
    expect(expire).toHaveBeenCalledWith(`messaging:thread:${threadId}:members`, 3600);

    sadd.mockClear();
    expire.mockClear();

    await svc.sendMessage('buyer', buyer, threadId, { body: 'Ping' });
    expect(sadd).toHaveBeenCalledWith(
      `messaging:thread:${threadId}:members`,
      `buyer:${buyerId}`,
      `seller:${sellerAccountId}`,
    );
    expect(expire).toHaveBeenCalledWith(`messaging:thread:${threadId}:members`, 3600);
  });
});

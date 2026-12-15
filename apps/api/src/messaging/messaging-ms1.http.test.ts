import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { BuyerMessagingController } from './buyer-messaging.controller.js';
import { MessagingService } from './messaging.service.js';
import { SellerMessagingController } from './seller-messaging.controller.js';

const buyer: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    { role: Role.BUYER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.BUYER },
  ],
};

const seller: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    {
      role: Role.SELLER,
      scopeType: 'self',
      scopeId: null,
      permissions: ROLE_PERMISSIONS.SELLER,
    },
  ],
};

const noPermBuyer: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [],
};

const threadId = randomUUID();
const subOrderId = randomUUID();

const mockThread = {
  id: threadId,
  kind: 'order' as const,
  buyerAccountId: buyer.accountId,
  sellerId: seller.grants[0]!.scopeId!,
  subOrderId,
  orderNumber: 'SN-261215-ABC123',
  otherPartyName: 'Apex Shop',
  product: null,
  lastMessageAt: null,
  lastMessagePreview: null,
  unreadCount: 0,
  buyerMuted: false,
  lockedAt: null,
  lockedReason: null,
  updatedAt: new Date().toISOString(),
};

const mockMessaging = {
  listBuyerThreads: vi.fn(async () => ({ items: [mockThread], nextCursor: null, totalUnread: 0 })),
  listSellerThreads: vi.fn(async () => ({ items: [mockThread], nextCursor: null, totalUnread: 0 })),
  startOrderThread: vi.fn(async () => mockThread),
  listMessages: vi.fn(async () => ({ items: [], nextCursor: null, thread: mockThread })),
  sendMessage: vi.fn(async () => ({
    id: randomUUID(),
    threadId,
    senderKind: 'buyer',
    senderAccountId: buyer.accountId,
    body: 'Hello',
    product: null,
    returnRef: null,
    systemKind: null,
    attachments: [],
    createdAt: new Date().toISOString(),
  })),
  markThreadRead: vi.fn(async () => ({ lastReadMessageId: null })),
  toggleBuyerMute: vi.fn(async () => ({ buyerMuted: true })),
  createUploadUrl: vi.fn(async () => ({
    uploadUrl: 'https://cdn.test/upload',
    fileKey: `messages/${threadId}/file.pdf`,
    publicUrl: '',
  })),
  getAttachmentViewUrl: vi.fn(async () => ({
    url: 'https://cdn.test/view',
    mime: 'application/pdf',
    originalName: 'file.pdf',
  })),
  listSavedReplies: vi.fn(async () => []),
  createSavedReply: vi.fn(async () => ({
    id: randomUUID(),
    sellerId: seller.grants[0]!.scopeId!,
    text: 'Thanks!',
    position: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  })),
};

describe('Messaging MS1 HTTP guards & status codes', () => {
  let app: HttpApp;

  beforeAll(async () => {
    app = await startHttpApp([
      {
        controller: BuyerMessagingController,
        deps: [{ token: MessagingService, value: mockMessaging }],
      },
      {
        controller: SellerMessagingController,
        deps: [{ token: MessagingService, value: mockMessaging }],
      },
    ]);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await app.request('GET', '/messaging/v1/threads');
    expect(res.status).toBe(401);

    const sellerRes = await app.request('GET', '/seller/v1/messaging/threads');
    expect(sellerRes.status).toBe(401);
  });

  it('rejects missing permission with 403', async () => {
    const res = await app.request('GET', '/messaging/v1/threads', {
      actor: noPermBuyer,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(res.status).toBe(403);

    const sellerRes = await app.request('GET', '/seller/v1/messaging/threads', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(sellerRes.status).toBe(403);
  });

  it('allows buyer and seller routes with valid permissions', async () => {
    const listRes = await app.request('GET', '/messaging/v1/threads', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(listRes.status).toBe(200);

    const sendRes = await app.request('POST', `/messaging/v1/threads/${threadId}/messages`, {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      body: { body: 'Hello' },
    });
    expect(sendRes.status).toBe(201);

    const sListRes = await app.request('GET', '/seller/v1/messaging/threads', {
      actor: seller,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(sListRes.status).toBe(200);

    const replyRes = await app.request('POST', '/seller/v1/messaging/saved-replies', {
      actor: seller,
      audience: STOREFRONT_AUDIENCE,
      body: { text: 'Thanks!' },
    });
    expect(replyRes.status).toBe(201);
  });
});

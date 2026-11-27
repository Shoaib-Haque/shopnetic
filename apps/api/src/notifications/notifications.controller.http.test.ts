import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Permission, ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { AdminNotificationsController } from './admin-notifications.controller.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

const buyer: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    { role: Role.BUYER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.BUYER },
  ],
};

const staffAdmin: Actor = {
  accountId: randomUUID(),
  plane: 'staff',
  grants: [
    { role: Role.ADMIN, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS.ADMIN },
  ],
};

const staffWithoutCms: Actor = {
  accountId: randomUUID(),
  plane: 'staff',
  grants: [
    {
      role: Role.SERVICE_ADMIN,
      scopeType: 'global',
      scopeId: null,
      permissions: ROLE_PERMISSIONS.SERVICE_ADMIN.filter((p) => p !== Permission.CMS_MANAGE),
    },
  ],
};

const notifications = {
  list: vi.fn(async () => ({ data: [], meta: { nextCursor: null, unreadCount: 2 } })),
  unreadCount: vi.fn(async () => ({ unreadCount: 2 })),
  markRead: vi.fn(async () => ({ updated: 1, unreadCount: 1 })),
  getPreferences: vi.fn(async () => ({ catalog: [], marketingOptOut: false })),
  updatePreferences: vi.fn(async () => ({ catalog: [], marketingOptOut: false })),
  setMarketingOptOut: vi.fn(async () => ({ catalog: [], marketingOptOut: true })),
  registerPushSubscription: vi.fn(async () => ({
    id: randomUUID(),
    endpoint: 'https://push.test/1',
  })),
  revokePushSubscription: vi.fn(async () => ({ revoked: true })),
  listTemplates: vi.fn(async () => []),
  upsertTemplate: vi.fn(async () => ({ id: randomUUID(), version: 1 })),
  previewTemplate: vi.fn(() => ({ subject: 'S', body: 'B' })),
  testSendTemplate: vi.fn(async () => ({ sent: true })),
};

let app: HttpApp;

beforeAll(async () => {
  app = await startHttpApp([
    {
      controller: NotificationsController,
      deps: [{ token: NotificationsService, value: notifications }],
    },
    {
      controller: AdminNotificationsController,
      deps: [{ token: NotificationsService, value: notifications }],
    },
  ]);
});

afterAll(async () => {
  await app.close();
});

describe('Notifications endpoints over HTTP', () => {
  it('rejects unauthenticated and staff tokens, and allows marketplace users', async () => {
    expect((await app.request('GET', '/notifications/v1/unread-count')).status).toBe(401);
    expect(
      (await app.request('GET', '/notifications/v1/unread-count', { actor: staffAdmin })).status,
    ).toBe(401);

    const unread = await app.request('GET', '/notifications/v1/unread-count', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(unread.status).toBe(200);

    const list = await app.request('GET', '/notifications/v1', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(list.status).toBe(200);

    const badRead = await app.request('POST', '/notifications/v1/read', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      body: {},
    });
    expect(badRead.status).toBe(422);

    const goodRead = await app.request('POST', '/notifications/v1/read', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      body: { all: true },
    });
    expect(goodRead.status).toBe(200);
  });

  it('guards preferences, push subscribe validation, and admin template CMS permissions', async () => {
    const prefs = await app.request('GET', '/notifications/v1/preferences', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(prefs.status).toBe(200);

    const pubKeyRes = await app.request('GET', '/notifications/v1/push/public-key', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(pubKeyRes.status).toBe(200);

    const badPush = await app.request('POST', '/notifications/v1/push/subscribe', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      body: { endpoint: 'http://bad.example.com', keys: { p256dh: 'a', auth: 'b' } },
    });
    expect(badPush.status).toBe(422);

    const fakeKeysPush = await app.request('POST', '/notifications/v1/push/subscribe', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      body: {
        endpoint: 'https://fcm.googleapis.com/sub/1',
        keys: { p256dh: 'webpush-client-key', auth: 'webpush-client-auth' },
      },
    });
    expect(fakeKeysPush.status).toBe(422);

    const validP256dh = Buffer.alloc(65, 4).toString('base64url');
    const validAuth = Buffer.alloc(16, 7).toString('base64url');
    const goodPush = await app.request('POST', '/notifications/v1/push/subscribe', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      body: {
        endpoint: 'https://fcm.googleapis.com/sub/1',
        keys: { p256dh: validP256dh, auth: validAuth },
      },
    });
    expect(goodPush.status).toBe(200);

    // Admin template CMS endpoints
    expect(
      (
        await app.request('GET', '/admin/v1/notification-templates', {
          actor: buyer,
          audience: STOREFRONT_AUDIENCE,
        })
      ).status,
    ).toBe(401);

    expect(
      (
        await app.request('GET', '/admin/v1/notification-templates', {
          actor: staffWithoutCms,
          audience: 'admin',
        })
      ).status,
    ).toBe(403);

    expect(
      (
        await app.request('GET', '/admin/v1/notification-templates', {
          actor: staffAdmin,
          audience: 'admin',
        })
      ).status,
    ).toBe(200);
  });
});

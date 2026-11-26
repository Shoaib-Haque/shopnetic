import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

const buyer: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    { role: Role.BUYER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.BUYER },
  ],
};

const staff: Actor = {
  accountId: randomUUID(),
  plane: 'staff',
  grants: [
    { role: Role.ADMIN, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS.ADMIN },
  ],
};

const notifications = {
  list: vi.fn(async () => ({ data: [], meta: { nextCursor: null, unreadCount: 2 } })),
  unreadCount: vi.fn(async () => ({ unreadCount: 2 })),
  markRead: vi.fn(async () => ({ updated: 1, unreadCount: 1 })),
};

let app: HttpApp;

beforeAll(async () => {
  app = await startHttpApp([
    {
      controller: NotificationsController,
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
      (await app.request('GET', '/notifications/v1/unread-count', { actor: staff })).status,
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
});

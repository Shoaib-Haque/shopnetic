import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { AdminMessagingController } from './admin-messaging.controller.js';
import { AdminMessagingService } from './admin-messaging.service.js';
import { BuyerMessagingController } from './buyer-messaging.controller.js';
import { MessagingService } from './messaging.service.js';

const staff = (role?: typeof Role.SERVICE_ADMIN | typeof Role.ADMIN): Actor => ({
  accountId: randomUUID(),
  plane: 'staff',
  grants: role
    ? [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }]
    : [],
});
const buyer: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    { role: Role.BUYER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.BUYER },
  ],
};

const service = {
  search: vi.fn(async () => ({ items: [], nextCursor: null })),
  viewThread: vi.fn(async () => ({})),
  lock: vi.fn(async () => ({})),
  getRestriction: vi.fn(async () => ({ active: null })),
};
const messaging = { reportMessage: vi.fn(async () => ({ id: 'r', status: 'pending' })) };

describe('Messaging MS4 HTTP guards', () => {
  let app: HttpApp;
  const id = randomUUID();

  beforeAll(async () => {
    app = await startHttpApp([
      {
        controller: AdminMessagingController,
        deps: [{ token: AdminMessagingService, value: service }],
      },
      {
        controller: BuyerMessagingController,
        deps: [{ token: MessagingService, value: messaging }],
      },
    ]);
  });
  afterAll(() => app.close());

  it('staff routes refuse no token, buyers and staff without the permission', async () => {
    const path = `/admin/v1/messaging/threads/${id}/view`;
    expect((await app.request('POST', path, { body: {} })).status).toBe(401);
    const asBuyer = await app.request('POST', path, { actor: buyer, body: {} });
    expect([401, 403]).toContain(asBuyer.status);
    expect((await app.request('POST', path, { actor: staff(), body: {} })).status).toBe(403);
    expect(service.viewThread).not.toHaveBeenCalled();
  });

  it('a Service Admin opens threads but cannot search; an Admin can do both', async () => {
    const view = `/admin/v1/messaging/threads/${id}/view`;
    const search = '/admin/v1/messaging/threads?q=shop';
    const serviceAdmin = staff(Role.SERVICE_ADMIN);
    const admin = staff(Role.ADMIN);
    expect((await app.request('POST', view, { actor: serviceAdmin, body: {} })).status).toBe(200);
    expect((await app.request('GET', search, { actor: serviceAdmin })).status).toBe(403);
    expect((await app.request('GET', search, { actor: admin })).status).toBe(200);
    expect((await app.request('POST', view, { actor: admin, body: {} })).status).toBe(200);
  });

  it('reporting messages is rate limited (15 a minute)', async () => {
    const send = () =>
      app.request('POST', `/messaging/v1/threads/${id}/report`, {
        actor: buyer,
        audience: STOREFRONT_AUDIENCE,
        ip: '10.1.2.3',
        body: { messageId: id, reasonCategory: 'scam' },
      });
    for (let i = 0; i < 15; i++) expect((await send()).status).toBe(201);
    expect((await send()).status).toBe(429);
  });
});

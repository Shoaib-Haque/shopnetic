import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { AppError } from '../common/app-error.js';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { AdminSellerHealthController, SellerHealthController } from './seller-health.controller.js';
import { SellerHealthService } from './seller-health.service.js';

const sellerActor: Actor = { accountId: randomUUID(), plane: 'marketplace', grants: [] };
const buyerActor: Actor = { accountId: randomUUID(), plane: 'marketplace', grants: [] };
const staff = (role: Role): Actor => ({
  accountId: randomUUID(),
  plane: 'staff',
  grants: [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
});
const noPermStaff: Actor = { accountId: randomUUID(), plane: 'staff', grants: [] };
const SELLER_ID = randomUUID();

const health = {
  asOf: '2026-12-24',
  level: 'good' as const,
  minOrders: 10,
  metrics: [],
  returnRate: { num: 0, den: 0, ratePct: null, windowDays: 30 },
  rating: { avg: 4.5, count: 3 },
  replyBucket: null,
  history: [],
};

const service = {
  sellerIdOf: vi.fn(async (actor: Actor) => {
    if (actor.accountId === buyerActor.accountId) {
      throw new AppError('SELLER_NOT_APPROVED', 403, { detail: 'Seller is not approved' });
    }
    return SELLER_ID;
  }),
  forSeller: vi.fn(async () => health),
};

let app: HttpApp;
beforeAll(async () => {
  app = await startHttpApp([
    { controller: SellerHealthController, deps: [{ token: SellerHealthService, value: service }] },
    {
      controller: AdminSellerHealthController,
      deps: [{ token: SellerHealthService, value: service }],
    },
  ]);
});
afterAll(async () => {
  await app.close();
});
beforeEach(() => {
  service.sellerIdOf.mockClear();
  service.forSeller.mockClear();
});

describe('Seller health over HTTP (plan/53 SD0)', () => {
  it('seller route: 401 signed out or staff token, 403 for a buyer, 200 for the seller', async () => {
    expect((await app.request('GET', '/seller/v1/health')).status).toBe(401);
    expect(
      (await app.request('GET', '/seller/v1/health', { actor: staff(Role.ADMIN) })).status,
    ).toBe(401);
    expect(
      (
        await app.request('GET', '/seller/v1/health', {
          actor: buyerActor,
          audience: STOREFRONT_AUDIENCE,
        })
      ).status,
    ).toBe(403);
    const res = await app.request('GET', '/seller/v1/health', {
      actor: sellerActor,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(res.status).toBe(200);
    expect(service.forSeller).toHaveBeenCalledWith(SELLER_ID);
  });

  it('admin route: needs seller:approve and a uuid', async () => {
    const path = `/admin/v1/sellers/${SELLER_ID}/health`;
    expect((await app.request('GET', path)).status).toBe(401);
    expect((await app.request('GET', path, { actor: noPermStaff })).status).toBe(403);
    expect(
      (await app.request('GET', path, { actor: sellerActor, audience: STOREFRONT_AUDIENCE }))
        .status,
    ).toBe(401);
    expect((await app.request('GET', path, { actor: staff(Role.ADMIN) })).status).toBe(200);
    expect(
      (
        await app.request('GET', '/admin/v1/sellers/not-a-uuid/health', {
          actor: staff(Role.ADMIN),
        })
      ).status,
    ).toBe(400);
  });
});

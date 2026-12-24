import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { AppError } from '../common/app-error.js';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import {
  AdminSellerAppealsController,
  AdminSellerHealthController,
  AdminSellerHealthListController,
  SellerHealthController,
} from './seller-health.controller.js';
import { SellerHealthCaseService } from './seller-health-case.service.js';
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

const cases = {
  adminDetail: vi.fn(async () => ({ ...health, case: null, canManage: true })),
  standing: vi.fn(async () => ({ case: null, appeal: null, appealable: null })),
  appealUploadUrl: vi.fn(async () => ({ uploadUrl: 'u', fileKey: 'k' })),
  createAppeal: vi.fn(async () => ({ case: null, appeal: null, appealable: null })),
  list: vi.fn(async () => ({ rows: [], nextCursor: null, counts: {} })),
  caseAction: vi.fn(async () => ({ ...health, case: null, canManage: true })),
  listAppeals: vi.fn(async () => ({ rows: [], nextCursor: null })),
  appealFileUrl: vi.fn(async () => ({ viewUrl: 'v' })),
  decideAppeal: vi.fn(async () => ({})),
};
// Constructor arguments follow the order of each list.
const sellerDeps = [
  { token: SellerHealthService, value: service },
  { token: SellerHealthCaseService, value: cases },
];
const staffDeps = [{ token: SellerHealthCaseService, value: cases }];

let app: HttpApp;
beforeAll(async () => {
  app = await startHttpApp([
    { controller: SellerHealthController, deps: sellerDeps },
    { controller: AdminSellerHealthController, deps: staffDeps },
    { controller: AdminSellerHealthListController, deps: staffDeps },
    { controller: AdminSellerAppealsController, deps: staffDeps },
  ]);
});
afterAll(async () => {
  await app.close();
});
beforeEach(() => {
  service.sellerIdOf.mockClear();
  service.forSeller.mockClear();
  for (const fn of Object.values(cases)) fn.mockClear();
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

  it('appeal routes: buyer 403, body checked (422), seller 201', async () => {
    const seller = { actor: sellerActor, audience: STOREFRONT_AUDIENCE };
    expect(
      (
        await app.request('POST', '/seller/v1/health/appeals', {
          actor: buyerActor,
          audience: STOREFRONT_AUDIENCE,
          body: { kind: 'offers_hidden', text: 'x'.repeat(30) },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('POST', '/seller/v1/health/appeals', {
          ...seller,
          body: { kind: 'offers_hidden', text: 'too short' },
        })
      ).status,
    ).toBe(422);
    const res = await app.request('POST', '/seller/v1/health/appeals', {
      ...seller,
      body: { kind: 'offers_hidden', text: 'We fixed the late parcels this week.' },
    });
    expect(res.status).toBe(201);
    expect(cases.createAppeal).toHaveBeenCalledTimes(1);
    expect((await app.request('GET', '/seller/v1/health/standing', seller)).status).toBe(200);
  });

  it('staff: Service Admin reads the list and appeals; only Admin acts', async () => {
    const sa = staff(Role.SERVICE_ADMIN);
    const admin = staff(Role.ADMIN);
    expect(
      (await app.request('GET', '/admin/v1/seller-health?tab=poor', { actor: sa })).status,
    ).toBe(200);
    expect((await app.request('GET', '/admin/v1/seller-appeals', { actor: sa })).status).toBe(200);
    const caseId = randomUUID();
    const body = { action: 'restore', reason: 'Not their fault', expectedUpdatedAt: 'x' };
    const path = `/admin/v1/seller-health/cases/${caseId}/actions`;
    expect((await app.request('POST', path, { actor: sa, body })).status).toBe(403);
    expect((await app.request('POST', path, { actor: admin, body })).status).toBe(200);
    expect(
      (await app.request('POST', path, { actor: admin, body: { action: 'nope', reason: 'x' } }))
        .status,
    ).toBe(422);
    const decide = `/admin/v1/seller-appeals/${randomUUID()}/decide`;
    const dBody = { decision: 'reject', note: 'Late parcels go on.', expectedUpdatedAt: 'x' };
    expect((await app.request('POST', decide, { actor: sa, body: dBody })).status).toBe(403);
    expect((await app.request('POST', decide, { actor: admin, body: dBody })).status).toBe(200);
  });
});

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { isRecord } from '../common/is-record.js';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { AdminDeliveriesService } from './admin-deliveries.service.js';
import { AdminReturnsController } from './admin-returns.controller.js';
import { BuyerReturnsController } from './buyer-returns.controller.js';
import { DeliveryReturnsController } from './delivery-returns.controller.js';
import { DeliveryReturnsService } from './delivery-returns.service.js';
import { ReturnsService } from './returns.service.js';

/** plan/47 RT5 endpoints over HTTP: guards, pipes and status codes (RT-T17, RT-T22, RT-D12). */
function staff(role: Role): Actor {
  return {
    accountId: randomUUID(),
    plane: 'staff',
    grants: [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
  };
}

const admin = staff(Role.ADMIN);
const superAdmin = staff(Role.SUPER_ADMIN);
const serviceAdmin = staff(Role.SERVICE_ADMIN);
const courier = staff(Role.DELIVERY_STAFF);
const buyer: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    { role: Role.BUYER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.BUYER },
  ],
};

const returns = {
  listAdminReturns: vi.fn(async () => ({ data: [], nextCursor: null })),
  getAdminReturn: vi.fn(async () => ({})),
  adminReturnId: vi.fn(async () => randomUUID()),
  adminCancelReturn: vi.fn(async () => ({})),
  adminForceAcceptReturn: vi.fn(async () => ({})),
  escalateBuyerReturn: vi.fn(async () => ({})),
};
const deliveries = {
  staff: vi.fn(async () => []),
  reassignReturn: vi.fn(async () => undefined),
};
const tripService = {
  collectFromSeller: vi.fn(async () => ({})),
  deliverToBuyer: vi.fn(async () => ({})),
};

let app: HttpApp;
beforeAll(async () => {
  app = await startHttpApp([
    {
      controller: AdminReturnsController,
      deps: [
        { token: ReturnsService, value: returns },
        { token: AdminDeliveriesService, value: deliveries },
      ],
    },
    { controller: BuyerReturnsController, deps: [{ token: ReturnsService, value: returns }] },
    {
      controller: DeliveryReturnsController,
      deps: [{ token: DeliveryReturnsService, value: tripService }],
    },
  ]);
});
afterAll(async () => {
  await app.close();
});
beforeEach(() => {
  vi.clearAllMocks();
});

const rn = 'RT-261214-ABC123';
const v = '2026-12-14T08:00:00.000Z';
const code = (body: unknown): unknown =>
  isRecord(body) && isRecord(body['error']) ? body['error']['code'] : undefined;

describe('admin returns console actions (RT-T22)', () => {
  it.each([
    ['cancel', { expectedUpdatedAt: v, reason: 'Buyer asked by phone' }],
    ['force-accept', { expectedUpdatedAt: v, note: 'Lost by the courier' }],
    ['reassign', { staffAccountId: null, expectedAssignedTo: null }],
  ] as const)(
    '%s: Admin and Super Admin may act, Service Admin (read only) may not',
    async (action, body) => {
      const path = `/admin/v1/returns/${rn}/${action}`;
      for (const actor of [admin, superAdmin]) {
        const res = await app.request('POST', path, { actor, body });
        expect(res.status).toBe(200);
      }
      for (const actor of [serviceAdmin, courier]) {
        const res = await app.request('POST', path, { actor, body });
        expect([res.status, code(res.body)]).toEqual([403, 'FORBIDDEN']);
      }
      expect(returns.adminCancelReturn.mock.calls.length).toBeLessThanOrEqual(2);
    },
  );

  it('Service Admin can read the list and the detail', async () => {
    expect((await app.request('GET', '/admin/v1/returns', { actor: serviceAdmin })).status).toBe(
      200,
    );
    expect(
      (await app.request('GET', `/admin/v1/returns/${rn}`, { actor: serviceAdmin })).status,
    ).toBe(200);
  });

  it('bodies and the date filter are checked before the service runs', async () => {
    const bad: [string, unknown][] = [
      ['cancel', { expectedUpdatedAt: v, reason: 'ab' }],
      ['cancel', { reason: 'No version given' }],
      ['force-accept', { expectedUpdatedAt: v, note: 'x'.repeat(501) }],
      ['force-accept', { expectedUpdatedAt: v }],
    ];
    for (const [action, body] of bad) {
      const res = await app.request('POST', `/admin/v1/returns/${rn}/${action}`, {
        actor: admin,
        body,
      });
      expect([res.status, code(res.body)]).toEqual([422, 'VALIDATION_ERROR']);
    }
    for (const q of ['from=2026-1-01', 'to=yesterday', 'status=lost', 'reasonKind=other']) {
      const res = await app.request('GET', `/admin/v1/returns?${q}`, { actor: admin });
      expect(res.status).toBe(422);
    }
    expect(returns.adminCancelReturn).not.toHaveBeenCalled();
    expect(returns.adminForceAcceptReturn).not.toHaveBeenCalled();
  });

  it('passes the actor, the return number and the parsed body on', async () => {
    const res = await app.request('POST', `/admin/v1/returns/${rn}/cancel`, {
      actor: admin,
      body: { expectedUpdatedAt: v, reason: '  Buyer asked by phone  ' },
    });
    expect(res.status).toBe(200);
    expect(returns.adminCancelReturn).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: admin.accountId }),
      rn,
      { expectedUpdatedAt: v, reason: 'Buyer asked by phone' },
      expect.any(Object),
    );
  });
});

describe('buyer escalation (RT-T17)', () => {
  const path = `/orders/v1/returns/${rn}/escalate`;

  it('needs a buyer token; staff are refused', async () => {
    expect((await app.request('POST', path)).status).toBe(401);
    const res = await app.request('POST', path, {
      actor: admin,
      body: { expectedUpdatedAt: v, message: 'Please look again at it.' },
    });
    expect([401, 403]).toContain(res.status);
  });

  it('a message of 10 to 2000 characters; the service gets the buyer id', async () => {
    for (const message of ['too short', 'x'.repeat(2001)]) {
      const res = await app.request('POST', path, {
        actor: buyer,
        audience: STOREFRONT_AUDIENCE,
        body: { expectedUpdatedAt: v, message },
      });
      expect(res.status).toBe(422);
    }
    expect(returns.escalateBuyerReturn).not.toHaveBeenCalled();
    const ok = await app.request('POST', path, {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      body: { expectedUpdatedAt: v, message: 'The seller photos show another item.' },
      ip: '10.9.0.1',
    });
    expect(ok.status).toBe(200);
    expect(returns.escalateBuyerReturn).toHaveBeenCalledWith(buyer.accountId, rn, {
      expectedUpdatedAt: v,
      message: 'The seller photos show another item.',
    });
  });
});

describe('send-back trips (RT-D12)', () => {
  const id = randomUUID();

  it('only delivery staff collect from the seller and deliver to the buyer', async () => {
    const collect = `/delivery/v1/returns/${id}/collect-from-seller`;
    const deliver = `/delivery/v1/returns/${id}/deliver-to-buyer`;
    for (const actor of [admin, serviceAdmin]) {
      expect((await app.request('POST', collect, { actor, body: {} })).status).toBe(403);
    }
    expect(tripService.collectFromSeller).not.toHaveBeenCalled();
    expect(tripService.deliverToBuyer).not.toHaveBeenCalled();
    const res = await app.request('POST', deliver, { actor: courier, body: { code: 'abc' } });
    expect(res.status).toBe(422);
  });
});

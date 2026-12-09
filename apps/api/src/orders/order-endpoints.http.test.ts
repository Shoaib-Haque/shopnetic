import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { isRecord } from '../common/is-record.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { AdminDeliveriesController } from './admin-deliveries.controller.js';
import { AdminDeliveriesService } from './admin-deliveries.service.js';
import { AdminOrdersController } from './admin-orders.controller.js';
import { AdminOrdersService } from './admin-orders.service.js';
import { OrderDocumentsService } from './order-documents.service.js';
import { AdminCashController, CodBlocksController, MyCashController } from './cash.controller.js';
import { CashService } from './cash.service.js';
import { CodBlocksService } from './cod-blocks.service.js';
import { DeliveryController } from './delivery.controller.js';
import { DeliveryService } from './delivery.service.js';

/** Guards, pipes and status codes of the order endpoints over HTTP (plan/42 section 7). */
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

const orders = {
  list: vi.fn(async () => ({ data: [], nextCursor: null })),
  get: vi.fn(async () => ({})),
  cancel: vi.fn(async () => ({})),
  sendBack: vi.fn(async () => ({})),
};
const deliveries = {
  list: vi.fn(async () => ({
    data: [],
    nextCursor: null,
    counts: { active: 0, attention: 0, waiting_pickup: 0, overdue: 0 },
  })),
  staff: vi.fn(async () => []),
  get: vi.fn(async () => ({})),
  reassign: vi.fn(async () => ({})),
  retryRefund: vi.fn(async () => ({})),
  checkFlag: vi.fn(async () => ({})),
};
const cash = {
  mine: vi.fn(async () => ({})),
  holders: vi.fn(async () => []),
  holder: vi.fn(async () => ({})),
  handins: vi.fn(async () => ({ data: [], nextCursor: null })),
  receive: vi.fn(async () => ({})),
};
const blocks = { list: vi.fn(async () => []), clear: vi.fn(async () => undefined) };
const delivery = {
  list: vi.fn(async () => ({ data: [], nextCursor: null, counts: {} })),
  get: vi.fn(async () => ({})),
};

let app: HttpApp;
beforeAll(async () => {
  app = await startHttpApp([
    {
      controller: AdminOrdersController,
      deps: [
        { token: AdminOrdersService, value: orders },
        { token: OrderDocumentsService, value: {} },
      ],
    },
    {
      controller: AdminDeliveriesController,
      deps: [{ token: AdminDeliveriesService, value: deliveries }],
    },
    { controller: AdminCashController, deps: [{ token: CashService, value: cash }] },
    { controller: MyCashController, deps: [{ token: CashService, value: cash }] },
    { controller: CodBlocksController, deps: [{ token: CodBlocksService, value: blocks }] },
    { controller: DeliveryController, deps: [{ token: DeliveryService, value: delivery }] },
  ]);
});
afterAll(async () => {
  await app.close();
});

const id = randomUUID();
const cancelBody = {
  expectedUpdatedAt: '2026-11-26T08:00:00.000Z',
  reason: 'buyer_request',
  note: 'Buyer called',
};
const code = (body: unknown): unknown =>
  isRecord(body) && isRecord(body['error']) ? body['error']['code'] : undefined;

describe('order endpoints over HTTP', () => {
  it.each([
    ['GET', '/admin/v1/orders'],
    ['GET', `/admin/v1/orders/${id}`],
    ['POST', `/admin/v1/orders/parcels/${id}/cancel`],
    ['POST', `/admin/v1/orders/parcels/${id}/send-back`],
    ['POST', `/admin/v1/deliveries/${id}/flag-check`],
    ['GET', '/admin/v1/cash/holders'],
    ['GET', '/admin/v1/cod-blocks'],
    ['GET', '/delivery/v1/cash'],
    ['GET', '/delivery/v1/parcels'],
  ])('%s %s: no token 401, a buyer token 401 or 403', async (method, path) => {
    expect((await app.request(method, path)).status).toBe(401);
    expect((await app.request(method, path, { token: 'not-a-token' })).status).toBe(401);
    const asBuyer = await app.request(method, path, { actor: buyer });
    expect(code(asBuyer.body)).toBe('STAFF_PLANE_REQUIRED');
    expect(asBuyer.status).toBe(403);
  });

  it.each([
    ['GET', '/admin/v1/orders', [admin, superAdmin], [serviceAdmin, courier]],
    ['POST', `/admin/v1/deliveries/${id}/flag-check`, [admin, superAdmin], [serviceAdmin, courier]],
    ['GET', '/admin/v1/cod-blocks', [admin, superAdmin], [serviceAdmin, courier]],
    ['GET', '/admin/v1/cash/holders', [admin, superAdmin], [serviceAdmin, courier]],
    ['GET', '/delivery/v1/cash', [courier], [admin, serviceAdmin]],
    ['GET', '/delivery/v1/parcels', [courier], [admin, serviceAdmin]],
  ] as const)('%s %s: only the right roles', async (method, path, allowed, refused) => {
    for (const actor of allowed) {
      expect((await app.request(method, path, { actor })).status).toBe(200);
    }
    for (const actor of refused) {
      const res = await app.request(method, path, { actor });
      expect(res.status).toBe(403);
      expect(code(res.body)).toBe('FORBIDDEN');
    }
  });

  it('a wrong id is 404, never 500', async () => {
    const order = await app.request('GET', '/admin/v1/orders/not-a-uuid', { actor: admin });
    expect([order.status, code(order.body)]).toEqual([404, 'ORDER_NOT_FOUND']);
    const parcel = await app.request('POST', '/admin/v1/orders/parcels/1/cancel', {
      actor: admin,
      body: cancelBody,
    });
    expect([parcel.status, code(parcel.body)]).toEqual([404, 'ORDER_NOT_FOUND']);
    const flag = await app.request('POST', '/admin/v1/deliveries/x/flag-check', { actor: admin });
    expect([flag.status, code(flag.body)]).toEqual([404, 'PARCEL_NOT_FOUND']);
    expect(orders.cancel).not.toHaveBeenCalled();
  });

  it('bodies and queries are checked before the service runs', async () => {
    const bad = [
      { ...cancelBody, note: 'ab' },
      { ...cancelBody, reason: 'hold_expired' },
      { ...cancelBody, extra: 1 },
      { reason: 'other', note: 'No version' },
    ];
    for (const body of bad) {
      const res = await app.request('POST', `/admin/v1/orders/parcels/${id}/cancel`, {
        actor: admin,
        body,
      });
      expect([res.status, code(res.body)]).toEqual([422, 'VALIDATION_ERROR']);
    }
    const sendBack = await app.request('POST', `/admin/v1/orders/parcels/${id}/send-back`, {
      actor: admin,
      body: { ...cancelBody, reason: 'late' },
    });
    expect(sendBack.status).toBe(422);
    for (const query of ['limit=999', 'status=lost', `q=${'x'.repeat(101)}`, 'cursor=abc']) {
      const res = await app.request('GET', `/admin/v1/orders?${query}`, { actor: admin });
      expect(res.status).toBe(422);
    }
    expect(orders.cancel).not.toHaveBeenCalled();
    expect(orders.sendBack).not.toHaveBeenCalled();
  });

  it('passes the actor, the id and the parsed body on', async () => {
    const res = await app.request('POST', `/admin/v1/orders/parcels/${id}/cancel`, {
      actor: admin,
      body: { ...cancelBody, note: '  Buyer called  ' },
    });
    expect(res.status).toBe(200);
    expect(orders.cancel).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: admin.accountId }),
      id,
      cancelBody,
      expect.any(Object),
    );
  });

  it('send back is limited to 30 a minute per address, with Retry-After', async () => {
    const actor = staff(Role.ADMIN);
    const path = `/admin/v1/orders/parcels/${id}/send-back`;
    const send = (ip: string) =>
      app.request('POST', path, { actor, body: { ...cancelBody, reason: 'damaged' }, ip });
    const before = orders.sendBack.mock.calls.length;
    let last = await send('10.0.0.1');
    for (let i = 1; i < 30; i++) last = await send('10.0.0.1');
    expect(last.status).toBe(200);
    expect(last.headers.get('x-ratelimit-remaining')).toBe('0');
    const over = await send('10.0.0.1');
    expect([over.status, code(over.body)]).toEqual([429, 'RATE_LIMITED']);
    expect(over.headers.get('retry-after')).toBe('60');
    expect(orders.sendBack.mock.calls.length - before).toBe(30);
    // Another address is not affected.
    expect((await send('10.0.0.2')).status).toBe(200);
  });
});

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Role, ROLE_PERMISSIONS, type Actor, type Permission as Perm } from '@shopnetic/auth';
import { STAFF_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { AdminFraudController } from './admin-fraud.controller.js';
import { AdminFraudService } from './admin-fraud.service.js';

const staff = (role: Role, permissions: readonly Perm[]): Actor => ({
  accountId: randomUUID(),
  plane: 'staff',
  grants: [{ role, scopeType: 'global', scopeId: null, permissions: [...permissions] }],
});
const admin = staff(Role.ADMIN, ROLE_PERMISSIONS.ADMIN);
const service = staff(Role.SERVICE_ADMIN, ROLE_PERMISSIONS.SERVICE_ADMIN);
const delivery = staff(Role.DELIVERY_STAFF, ROLE_PERMISSIONS.DELIVERY_STAFF);

const BASE = '/admin/v1/fraud';
const id = randomUUID();
const change = { enabled: true, value: 5, expectedUpdatedAt: null };

/** plan/55 FR-D4, FR-T14: who decides and who changes limits. */
describe('order checks over HTTP (plan/55 FR2)', () => {
  let app: HttpApp;
  const fraud = {
    list: vi.fn(),
    get: vi.fn(),
    approve: vi.fn(),
    cancel: vi.fn(),
    settings: vi.fn(),
    salesJumps: vi.fn(),
    setSetting: vi.fn(),
  };
  beforeAll(async () => {
    app = await startHttpApp([
      { controller: AdminFraudController, deps: [{ token: AdminFraudService, value: fraud }] },
    ]);
  });
  afterAll(() => app.close());
  beforeEach(() => {
    for (const fn of Object.values(fraud)) fn.mockReset().mockResolvedValue({});
  });
  const send = async (method: string, path: string, actor?: Actor, body?: unknown) =>
    (
      await app.request(method, path, {
        ...(actor ? { actor, audience: STAFF_AUDIENCE } : {}),
        ...(body ? { body } : {}),
      })
    ).status;

  const review: [string, string, unknown?][] = [
    ['GET', `${BASE}/checks`],
    ['GET', `${BASE}/sales-jumps`],
    ['GET', `${BASE}/checks/${id}`],
    ['POST', `${BASE}/checks/${id}/approve`, {}],
    ['POST', `${BASE}/checks/${id}/cancel`, { note: 'not the card owner' }],
  ];
  it.each(review)('%s %s: Service Admin and Admin', async (method, path, body) => {
    expect(await send(method, path, undefined, body)).toBe(401);
    expect(await send(method, path, delivery, body)).toBe(403);
    expect(await send(method, path, service, body)).toBe(200);
    expect(await send(method, path, admin, body)).toBe(200);
  });

  const manage: [string, string, unknown?][] = [
    ['GET', `${BASE}/settings`],
    ['PUT', `${BASE}/settings/many_orders`, change],
  ];
  it.each(manage)('%s %s: not for a Service Admin', async (method, path, body) => {
    expect(await send(method, path, undefined, body)).toBe(401);
    expect(await send(method, path, service, body)).toBe(403);
    expect(fraud.settings).not.toHaveBeenCalled();
    expect(fraud.setSetting).not.toHaveBeenCalled();
    expect(await send(method, path, admin, body)).toBe(200);
  });

  it('refuses bad input before the service', async () => {
    expect(await send('GET', `${BASE}/checks?tab=nope`, admin)).toBe(422);
    expect(await send('GET', `${BASE}/checks?q=${'x'.repeat(101)}`, admin)).toBe(422);
    expect(await send('GET', `${BASE}/checks?cursor=nope`, admin)).toBe(422);
    expect(await send('GET', `${BASE}/checks/nope`, admin)).toBe(404);
    for (const note of [undefined, '', '  a ', 'x'.repeat(501)]) {
      expect(await send('POST', `${BASE}/checks/${id}/cancel`, admin, { note })).toBe(422);
    }
    const long = { note: 'x'.repeat(501) };
    expect(await send('POST', `${BASE}/checks/${id}/approve`, admin, long)).toBe(422);
    for (const key of ['nope', 'toString']) {
      expect(await send('PUT', `${BASE}/settings/${key}`, admin, change)).toBe(404);
    }
    const noVersion = { enabled: true, value: 5 };
    expect(await send('PUT', `${BASE}/settings/many_orders`, admin, noVersion)).toBe(422);
    for (const fn of Object.values(fraud)) expect(fn).not.toHaveBeenCalled();
  });

  it('an empty note is no note, and suspending is off by default', async () => {
    await send('POST', `${BASE}/checks/${id}/approve`, service, { note: '  ' });
    expect(fraud.approve.mock.calls[0]?.slice(1, 3)).toEqual([id, null]);
    await send('POST', `${BASE}/checks/${id}/cancel`, service, { note: ' stolen card ' });
    expect(fraud.cancel.mock.calls[0]?.[2]).toEqual({ note: 'stolen card', suspendBuyer: false });
  });
});

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Role, ROLE_PERMISSIONS, type Actor, type Permission as Perm } from '@shopnetic/auth';
import { STAFF_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { AdminRecoController } from './reco-admin.controller.js';
import { RecoAdminService } from './reco-admin.service.js';
import { RecoRailsService } from './reco-rails.service.js';

const staff = (role: Role, permissions: readonly Perm[]): Actor => ({
  accountId: randomUUID(),
  plane: 'staff',
  grants: [{ role, scopeType: 'global', scopeId: null, permissions: [...permissions] }],
});
const admin = staff(Role.ADMIN, ROLE_PERMISSIONS.ADMIN);
const service = staff(Role.SERVICE_ADMIN, ROLE_PERMISSIONS.SERVICE_ADMIN);
const delivery = staff(Role.DELIVERY_STAFF, ROLE_PERMISSIONS.DELIVERY_STAFF);

const BASE = '/admin/v1/reco';
const productId = randomUUID();
const version = { expectedUpdatedAt: '2027-01-01T00:00:00.000Z' };

/** plan/52 RC5: who may read and change the Suggestions page (RC-T38, RC-T39). */
describe('admin suggestions over HTTP (plan/52 RC5)', () => {
  let app: HttpApp;
  const admins = {
    settings: vi.fn(),
    setRail: vi.fn(),
    hiddenList: vi.fn(),
    hiddenOne: vi.fn(),
    hide: vi.fn(),
    unhide: vi.fn(),
    jobRuns: vi.fn(),
  };
  const rails = { lookup: vi.fn() };

  beforeAll(async () => {
    app = await startHttpApp([
      {
        controller: AdminRecoController,
        deps: [
          { token: RecoAdminService, value: admins },
          { token: RecoRailsService, value: rails },
        ],
      },
    ]);
  });
  afterAll(() => app.close());
  beforeEach(() => {
    for (const fn of [...Object.values(admins), ...Object.values(rails)]) {
      fn.mockReset().mockResolvedValue({});
    }
  });

  const send = async (
    method: string,
    path: string,
    actor?: Actor,
    body?: unknown,
  ): Promise<number> =>
    (
      await app.request(method, path, {
        ...(actor ? { actor, audience: STAFF_AUDIENCE } : {}),
        ...(body ? { body } : {}),
      })
    ).status;

  const reads: [string, string][] = [
    ['GET', `${BASE}/settings`],
    ['GET', `${BASE}/hidden`],
    ['GET', `${BASE}/hidden/${productId}`],
    ['GET', `${BASE}/lookup?productId=${productId}`],
    ['GET', `${BASE}/job-runs`],
  ];
  it.each(reads)('%s %s: Service Admin and Admin may read', async (method, path) => {
    expect(await send(method, path)).toBe(401);
    expect(await send(method, path, delivery)).toBe(403);
    expect(await send(method, path, service)).toBe(200);
    expect(await send(method, path, admin)).toBe(200);
  });

  const writes: [string, string, unknown?][] = [
    ['PUT', `${BASE}/settings/also_viewed`, { enabled: false, ...version }],
    ['POST', `${BASE}/hidden`, { productId, note: 'Recalled batch' }],
    ['DELETE', `${BASE}/hidden/${productId}`],
  ];
  it.each(writes)('%s %s: only reco:manage may change', async (method, path, body) => {
    expect(await send(method, path, undefined, body)).toBe(401);
    expect(await send(method, path, service, body)).toBe(403);
    for (const fn of Object.values(admins)) expect(fn).not.toHaveBeenCalled();
    expect([200, 201]).toContain(await send(method, path, admin, body));
  });

  it('refuses bad input before the service', async () => {
    expect(await send('PUT', `${BASE}/settings/nope`, admin, { enabled: true, ...version })).toBe(
      404,
    );
    expect(await send('PUT', `${BASE}/settings/trending`, admin, { enabled: true })).toBe(422);
    for (const note of ['', 'ab', 'x'.repeat(501)]) {
      expect(await send('POST', `${BASE}/hidden`, admin, { productId, note })).toBe(422);
    }
    expect(await send('POST', `${BASE}/hidden`, admin, { productId: 'x', note: 'abc' })).toBe(422);
    expect(await send('DELETE', `${BASE}/hidden/nope`, admin)).toBe(404);
    expect(await send('GET', `${BASE}/lookup?productId=nope`, service)).toBe(422);
    expect(admins.setRail).not.toHaveBeenCalled();
    expect(admins.hide).not.toHaveBeenCalled();
  });

  it('a product that does not exist → 404 on the lookup', async () => {
    rails.lookup.mockResolvedValue(null);
    expect(await send('GET', `${BASE}/lookup?productId=${productId}`, service)).toBe(404);
  });

  it('trims the note and passes the actor', async () => {
    await send('POST', `${BASE}/hidden`, admin, { productId, note: '  Recalled  ' });
    expect(admins.hide).toHaveBeenCalledWith(
      { productId, note: 'Recalled' },
      expect.objectContaining({ accountId: admin.accountId }),
      expect.any(Object),
    );
  });
});

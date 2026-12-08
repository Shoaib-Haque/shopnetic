import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { CheckoutController } from '../checkout/checkout.controller.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { AdminBuyersController } from './admin-buyers.controller.js';
import { AdminBuyersService } from './admin-buyers.service.js';

function staff(role: Role): Actor {
  return {
    accountId: randomUUID(),
    plane: 'staff',
    grants: [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
  };
}

const buyer: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    { role: Role.BUYER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.BUYER },
  ],
};
const blockedSeller: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    { role: Role.BUYER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.BUYER },
    { role: Role.SELLER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.SELLER },
  ],
};

const buyers = {
  list: vi.fn(async () => ({ data: [], nextCursor: null })),
  get: vi.fn(async () => ({ id: 'x' })),
  act: vi.fn(async () => ({ id: 'x' })),
  anonymize: vi.fn(async () => ({ id: 'x' })),
  setTaxExempt: vi.fn(async () => ({ id: 'x' })),
  removeTaxExempt: vi.fn(async () => ({ id: 'x' })),
};
const checkout = { createSession: vi.fn(async () => ({ id: 's' })) };

const ID = randomUUID();
const body = {
  action: 'suspend',
  reason: 'Chargeback fraud',
  expectedUpdatedAt: '2026-12-01T10:00:00.000Z',
};

let app: HttpApp;

beforeAll(async () => {
  app = await startHttpApp([
    { controller: AdminBuyersController, deps: [{ token: AdminBuyersService, value: buyers }] },
    { controller: CheckoutController, deps: [{ token: CheckoutService, value: checkout }] },
  ]);
  app.blockBuyer(blockedSeller.accountId);
});

afterAll(async () => {
  await app.close();
});

describe('Admin buyers over HTTP (plan/43 BM1)', () => {
  it('needs buyer:read: Service Admin, Admin and Super Admin; not buyers or delivery staff', async () => {
    expect((await app.request('GET', '/admin/v1/buyers')).status).toBe(401);
    // A buyer's token is not a staff token.
    expect((await app.request('GET', '/admin/v1/buyers', { actor: buyer })).status).toBe(403);
    expect(
      (await app.request('GET', '/admin/v1/buyers', { actor: staff(Role.DELIVERY_STAFF) })).status,
    ).toBe(403);
    for (const role of [Role.SERVICE_ADMIN, Role.ADMIN, Role.SUPER_ADMIN]) {
      expect((await app.request('GET', '/admin/v1/buyers', { actor: staff(role) })).status).toBe(
        200,
      );
    }
  });

  it('checks the list query and the buyer id', async () => {
    const admin = staff(Role.ADMIN);
    expect(
      (await app.request('GET', '/admin/v1/buyers?status=nope', { actor: admin })).status,
    ).toBe(422);
    expect(
      (await app.request('GET', '/admin/v1/buyers/not-a-uuid', { actor: admin })).body,
    ).toEqual(
      expect.objectContaining({ error: expect.objectContaining({ code: 'BUYER_NOT_FOUND' }) }),
    );
  });

  it('validates the action body: a reason of 3+ characters, a known action, a date', async () => {
    const admin = staff(Role.ADMIN);
    const post = (b: unknown) =>
      app.request('POST', `/admin/v1/buyers/${ID}/status`, { actor: admin, body: b });
    expect((await post({ ...body, reason: 'no' })).status).toBe(422);
    expect((await post({ ...body, action: 'delete' })).status).toBe(422);
    expect((await post({ ...body, expectedUpdatedAt: 'yesterday' })).status).toBe(422);
    expect(buyers.act).not.toHaveBeenCalled();

    const ok = await post({ ...body, noteToBuyer: '  ', cancelOpenParcels: true });
    expect(ok.status).toBe(200);
    expect(buyers.act).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: admin.accountId }),
      ID,
      expect.objectContaining({
        action: 'suspend',
        cancelOpenParcels: true,
        noteToBuyer: undefined,
      }),
      expect.anything(),
    );
  });

  it('a blocked account that owns a seller is signed in but cannot start a checkout (BM-D7)', async () => {
    const res = await app.request('POST', '/checkout/v1/sessions', {
      actor: blockedSeller,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(res.status).toBe(403);
    expect(res.body).toEqual(
      expect.objectContaining({ error: expect.objectContaining({ code: 'BUYER_BLOCKED' }) }),
    );
    expect(checkout.createSession).not.toHaveBeenCalled();

    const fine = await app.request('POST', '/checkout/v1/sessions', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(fine.status).toBe(201);
  });

  it('anonymize: a staff route; reason, typed email and date are checked (BM3)', async () => {
    const path = `/admin/v1/buyers/${ID}/anonymize`;
    const good = {
      reason: 'GDPR request',
      confirmEmail: '  ana@example.test ',
      expectedUpdatedAt: '2026-12-01T10:00:00.000Z',
    };
    expect((await app.request('POST', path, { actor: buyer, body: good })).status).toBe(403);
    const superAdmin = staff(Role.SUPER_ADMIN);
    const post = (b: unknown) => app.request('POST', path, { actor: superAdmin, body: b });
    expect((await post({ ...good, reason: 'no' })).status).toBe(422);
    expect((await post({ ...good, confirmEmail: '   ' })).status).toBe(422);
    expect((await post({ ...good, expectedUpdatedAt: 'now' })).status).toBe(422);
    expect(buyers.anonymize).not.toHaveBeenCalled();

    expect((await post(good)).status).toBe(200);
    expect(buyers.anonymize).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: superAdmin.accountId }),
      ID,
      {
        reason: 'GDPR request',
        confirmEmail: 'ana@example.test',
        expectedUpdatedAt: good.expectedUpdatedAt,
      },
      expect.anything(),
    );
  });

  it('tax exempt: staff only; reason 3–200, a YYYY-MM-DD end date, an edit guard (plan/33 TX-T18)', async () => {
    const path = `/admin/v1/buyers/${ID}/tax-exempt`;
    const good = { reason: ' Resale certificate ', expectedUpdatedAt: '2026-12-01T10:00:00.000Z' };
    expect((await app.request('POST', path, { actor: buyer, body: good })).status).toBe(403);
    const admin = staff(Role.ADMIN);
    const post = (b: unknown) => app.request('POST', path, { actor: admin, body: b });
    expect((await post({ ...good, reason: 'no' })).status).toBe(422);
    expect((await post({ ...good, reason: 'x'.repeat(201) })).status).toBe(422);
    expect((await post({ ...good, until: '31/12/2027' })).status).toBe(422);
    expect((await post({ reason: 'Nonprofit' })).status).toBe(422);
    expect(buyers.setTaxExempt).not.toHaveBeenCalled();

    expect((await post({ ...good, until: '2027-12-31' })).status).toBe(200);
    expect(buyers.setTaxExempt).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: admin.accountId }),
      ID,
      {
        reason: 'Resale certificate',
        until: '2027-12-31',
        expectedUpdatedAt: good.expectedUpdatedAt,
      },
      expect.anything(),
    );

    const remove = `${path}/remove`;
    expect((await app.request('POST', remove, { actor: admin, body: {} })).status).toBe(422);
    expect(
      (
        await app.request('POST', remove, {
          actor: admin,
          body: { expectedUpdatedAt: good.expectedUpdatedAt },
        })
      ).status,
    ).toBe(200);
    expect(buyers.removeTaxExempt).toHaveBeenCalledTimes(1);
  });
});

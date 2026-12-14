import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import {
  AdminBuyerWalletController,
  AdminWalletCashoutsController,
  BuyerWalletController,
} from './wallet.controller.js';
import { WalletService } from './wallet.service.js';

function staff(role: Role): Actor {
  return {
    accountId: randomUUID(),
    plane: 'staff',
    grants: [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
  };
}
const buyer: Actor = { accountId: randomUUID(), plane: 'marketplace', grants: [] };
const asBuyer = { actor: buyer, audience: STOREFRONT_AUDIENCE };

const cashoutId = randomUUID();
const BASE = '/admin/v1/wallet/cashouts';
const paidBody = {
  reference: 'TRX-1',
  paidOn: '2026-12-01',
  expectedUpdatedAt: '2026-12-01T10:00:00.000Z',
};

const service = {
  summary: vi.fn(async () => ({ balanceMinor: 0, minCashoutMinor: 100, cashout: null })),
  entries: vi.fn(async () => ({ data: [], meta: { nextCursor: null } })),
  requestCashout: vi.fn(async () => ({ balanceMinor: 0, minCashoutMinor: 100, cashout: null })),
  listCashouts: vi.fn(async () => ({ data: [], meta: { nextCursor: null } })),
  getCashout: vi.fn(async () => ({ id: cashoutId })),
  markPaid: vi.fn(async () => ({ id: cashoutId })),
  cancel: vi.fn(async () => ({ id: cashoutId })),
  buyerWallet: vi.fn(async () => ({ balanceMinor: 0, openCashout: null, entries: [] })),
};

let app: HttpApp;

beforeAll(async () => {
  const deps = [{ token: WalletService, value: service }];
  app = await startHttpApp([
    { controller: BuyerWalletController, deps },
    { controller: AdminWalletCashoutsController, deps },
    { controller: AdminBuyerWalletController, deps },
  ]);
});
afterAll(async () => {
  await app.close();
});
beforeEach(() => {
  for (const fn of Object.values(service)) fn.mockClear();
});

describe('Wallet controllers over HTTP (plan/47 RT4)', () => {
  it('cash-outs need wallet:manage: Service Admin and delivery 403, Admin and Super Admin 200', async () => {
    expect((await app.request('GET', BASE)).status).toBe(401);
    for (const role of [Role.SERVICE_ADMIN, Role.DELIVERY_STAFF]) {
      expect((await app.request('GET', BASE, { actor: staff(role) })).status).toBe(403);
      const paid = await app.request('POST', `${BASE}/${cashoutId}/paid`, {
        actor: staff(role),
        body: paidBody,
      });
      expect(paid.status).toBe(403);
    }
    expect(service.markPaid).not.toHaveBeenCalled();
    for (const role of [Role.ADMIN, Role.SUPER_ADMIN]) {
      expect((await app.request('GET', BASE, { actor: staff(role) })).status).toBe(200);
    }
    const ok = await app.request('POST', `${BASE}/${cashoutId}/paid`, {
      actor: staff(Role.ADMIN),
      body: paidBody,
    });
    expect(ok.status).toBe(200);
    expect(service.markPaid).toHaveBeenCalledTimes(1);
  });

  it('mark paid validates the reference (≤ 100), the day and the id; never reaches the service', async () => {
    const admin = staff(Role.ADMIN);
    for (const body of [
      { ...paidBody, reference: ' ' },
      { ...paidBody, reference: 'x'.repeat(101) },
      { ...paidBody, paidOn: '01/12/2026' },
      { ...paidBody, iban: 'DE00' },
    ]) {
      const res = await app.request('POST', `${BASE}/${cashoutId}/paid`, { actor: admin, body });
      expect(res.status).toBe(422);
    }
    const badId = await app.request('POST', `${BASE}/nope/paid`, { actor: admin, body: paidBody });
    expect(badId.status).toBe(404);
    const cancel = await app.request('POST', `${BASE}/${cashoutId}/cancel`, {
      actor: admin,
      body: { reason: '', expectedUpdatedAt: paidBody.expectedUpdatedAt },
    });
    expect(cancel.status).toBe(422);
    expect(service.markPaid).not.toHaveBeenCalled();
    expect(service.cancel).not.toHaveBeenCalled();
  });

  it('buyer: own wallet and a cash-out (amount ≥ $1.00, no other fields); staff refused', async () => {
    expect((await app.request('GET', '/payment/v1/me/wallet', asBuyer)).status).toBe(200);
    const small = await app.request('POST', '/payment/v1/me/wallet/cashouts', {
      ...asBuyer,
      body: { amountMinor: 99 },
    });
    expect(small.status).toBe(422);
    const bank = await app.request('POST', '/payment/v1/me/wallet/cashouts', {
      ...asBuyer,
      body: { accountNumber: '123' },
    });
    expect(bank.status).toBe(422);
    const all = await app.request('POST', '/payment/v1/me/wallet/cashouts', {
      ...asBuyer,
      body: {},
    });
    expect(all.status).toBe(201);
    expect(service.requestCashout).toHaveBeenCalledWith(buyer.accountId, {}, expect.anything());
    const staffTry = await app.request('GET', '/payment/v1/me/wallet', {
      actor: staff(Role.ADMIN),
    });
    expect(staffTry.status).toBe(401);
  });

  it('a blocked buyer cannot ask for a cash-out', async () => {
    const b: Actor = { accountId: randomUUID(), plane: 'marketplace', grants: [] };
    app.blockBuyer(b.accountId);
    const res = await app.request('POST', '/payment/v1/me/wallet/cashouts', {
      actor: b,
      audience: STOREFRONT_AUDIENCE,
      body: {},
    });
    expect(res.status).toBe(403);
  });

  it('admin buyer page wallet: buyer:read (Service Admin yes)', async () => {
    const res = await app.request('GET', `/admin/v1/buyers/${randomUUID()}/wallet`, {
      actor: staff(Role.SERVICE_ADMIN),
    });
    expect(res.status).toBe(200);
  });
});

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { SellerOwnPayoutsController } from './seller-own-payouts.controller.js';
import { SellerOwnPayoutsService } from './seller-own-payouts.service.js';
import { SellerStatementsService } from './seller-statements.service.js';

const seller: Actor = { accountId: randomUUID(), plane: 'marketplace', grants: [] };
const admin: Actor = {
  accountId: randomUUID(),
  plane: 'staff',
  grants: [
    {
      role: Role.ADMIN,
      scopeType: 'global',
      scopeId: null,
      permissions: ROLE_PERMISSIONS[Role.ADMIN],
    },
  ],
};
const as = { actor: seller, audience: STOREFRONT_AUDIENCE };

const service = {
  overview: vi.fn(async () => ({ eligible: true })),
  list: vi.fn(async () => ({ items: [], nextCursor: null })),
  terms: vi.fn(async () => ({ version: 1 })),
  acceptTerms: vi.fn(async () => ({ version: 1, accepted: true })),
  sellerIdOf: vi.fn(async () => SELLER_ID),
};
const SELLER_ID = randomUUID();
const statements = {
  list: vi.fn(async () => []),
  download: vi.fn(async () => ({ url: 'http://x/file', expiresAt: '2026-12-01T00:01:00.000Z' })),
};

let app: HttpApp;
beforeAll(async () => {
  app = await startHttpApp([
    {
      controller: SellerOwnPayoutsController,
      deps: [
        { token: SellerOwnPayoutsService, value: service },
        { token: SellerStatementsService, value: statements },
      ],
    },
  ]);
});
afterAll(async () => {
  await app.close();
});
beforeEach(() => {
  for (const fn of Object.values(service)) fn.mockClear();
  for (const fn of Object.values(statements)) fn.mockClear();
});

describe('SellerOwnPayoutsController over HTTP (plan/45 P4)', () => {
  it('needs a marketplace session; a staff token is refused', async () => {
    expect((await app.request('GET', '/seller/v1/payouts/overview')).status).toBe(401);
    expect((await app.request('GET', '/seller/v1/payouts/overview', { actor: admin })).status).toBe(
      401,
    );
    for (const path of ['overview', 'list', 'terms']) {
      expect((await app.request('GET', `/seller/v1/payouts/${path}`, as)).status).toBe(200);
    }
  });

  it('list validates the cursor and limit', async () => {
    expect((await app.request('GET', '/seller/v1/payouts/list?cursor=nope', as)).status).toBe(422);
    expect((await app.request('GET', '/seller/v1/payouts/list?limit=500', as)).status).toBe(422);
    expect(service.list).not.toHaveBeenCalled();
  });

  it('accept needs a positive version; valid → 200', async () => {
    const bad = await app.request('POST', '/seller/v1/payouts/terms/accept', { ...as, body: {} });
    expect(bad.status).toBe(422);
    const ok = await app.request('POST', '/seller/v1/payouts/terms/accept', {
      ...as,
      body: { version: 1 },
    });
    expect(ok.status).toBe(200);
    expect(service.acceptTerms).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: seller.accountId }),
      { version: 1 },
    );
  });

  it('statements (P5): seller session; own seller id passed on; format checked', async () => {
    expect((await app.request('GET', '/seller/v1/payouts/statements')).status).toBe(401);
    expect((await app.request('GET', '/seller/v1/payouts/statements', as)).status).toBe(200);
    expect(statements.list).toHaveBeenCalledWith(SELLER_ID);
    const id = randomUUID();
    const base = `/seller/v1/payouts/statements/${id}/download`;
    expect((await app.request('GET', `${base}?format=xls`, as)).status).toBe(422);
    expect(
      (await app.request('GET', `/seller/v1/payouts/statements/x/download?format=pdf`, as)).status,
    ).toBe(404);
    expect((await app.request('GET', `${base}?format=pdf`, as)).status).toBe(200);
    expect(statements.download).toHaveBeenCalledWith(id, 'pdf', {
      sellerId: SELLER_ID,
      owner: 'seller',
    });
  });
});

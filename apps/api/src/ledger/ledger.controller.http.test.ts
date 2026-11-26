import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { AdminLedgerController } from './admin-ledger.controller.js';
import { LedgerReadService } from './ledger-read.service.js';
import { SellerBalanceController } from './seller-balance.controller.js';

const seller: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    { role: Role.SELLER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.SELLER },
  ],
};

const serviceAdmin: Actor = {
  accountId: randomUUID(),
  plane: 'staff',
  grants: [
    {
      role: Role.SERVICE_ADMIN,
      scopeType: 'global',
      scopeId: null,
      permissions: ROLE_PERMISSIONS.SERVICE_ADMIN,
    },
  ],
};

const admin: Actor = {
  accountId: randomUUID(),
  plane: 'staff',
  grants: [
    { role: Role.ADMIN, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS.ADMIN },
  ],
};

const ledger = {
  sellerBalance: vi.fn(async () => ({
    currency: 'USD',
    pendingMinor: 1000,
    availableMinor: 500,
    totalMinor: 1500,
  })),
  sellerEntries: vi.fn(async () => ({ data: [], meta: { nextCursor: null } })),
  adminLedger: vi.fn(async () => ({
    data: { accounts: [], journals: [] },
    meta: { nextCursor: null },
  })),
};

let app: HttpApp;

beforeAll(async () => {
  app = await startHttpApp([
    {
      controller: SellerBalanceController,
      deps: [{ token: LedgerReadService, value: ledger }],
    },
    {
      controller: AdminLedgerController,
      deps: [{ token: LedgerReadService, value: ledger }],
    },
  ]);
});

afterAll(async () => {
  await app.close();
});

describe('Ledger & Balance endpoints over HTTP', () => {
  it('guards /seller/v1/balance for marketplace sellers and /admin/v1/ledger for ledger:read staff', async () => {
    expect((await app.request('GET', '/seller/v1/balance')).status).toBe(401);
    expect(
      (
        await app.request('GET', '/seller/v1/balance', {
          actor: seller,
          audience: STOREFRONT_AUDIENCE,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request('GET', '/seller/v1/balance/entries', {
          actor: seller,
          audience: STOREFRONT_AUDIENCE,
        })
      ).status,
    ).toBe(200);

    expect((await app.request('GET', '/admin/v1/ledger')).status).toBe(401);
    expect((await app.request('GET', '/admin/v1/ledger', { actor: serviceAdmin })).status).toBe(
      403,
    );
    expect((await app.request('GET', '/admin/v1/ledger', { actor: admin })).status).toBe(200);
  });
});

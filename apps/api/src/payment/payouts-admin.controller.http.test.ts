import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { PayoutsAdminController } from './payouts-admin.controller.js';
import { PayoutsAdminService } from './payouts-admin.service.js';
import { SellerStatementsService } from './seller-statements.service.js';

function staff(role: Role): Actor {
  return {
    accountId: randomUUID(),
    plane: 'staff',
    grants: [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
  };
}

const sellerId = randomUUID();
const BASE = '/admin/v1/payments/payouts';
const overview = {
  control: {
    paused: false,
    pausedReason: null,
    pausedByName: null,
    pausedAt: null,
    updatedAt: null,
  },
  can: { manage: true, pause: false },
  nextRunAt: '2026-12-14T03:00:00.000Z',
};

const service = {
  overview: vi.fn(async () => overview),
  listRuns: vi.fn(async () => ({ items: [], nextCursor: null })),
  runDetail: vi.fn(async () => ({ run: {}, payouts: [], skippedSellers: [] })),
  retryRun: vi.fn(async () => ({ open: 1 })),
  listPayouts: vi.fn(async () => ({ items: [], nextCursor: null })),
  setPaused: vi.fn(async () => overview),
  sellerSummary: vi.fn(async () => ({ sellerId })),
  setHold: vi.fn(async () => ({ sellerId })),
  setReserve: vi.fn(async () => ({ sellerId })),
  recordOutside: vi.fn(async () => ({ sellerId })),
};

const statements = {
  list: vi.fn(async () => []),
  download: vi.fn(async () => ({ url: 'http://x/file', expiresAt: '2026-12-01T00:01:00.000Z' })),
};

let app: HttpApp;

beforeAll(async () => {
  app = await startHttpApp([
    {
      controller: PayoutsAdminController,
      deps: [
        { token: PayoutsAdminService, value: service },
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

describe('PayoutsAdminController over HTTP (plan/45 P3)', () => {
  it('reading needs payout:read: Admin and Super Admin yes, Service Admin and delivery no', async () => {
    expect((await app.request('GET', `${BASE}/overview`)).status).toBe(401);
    for (const role of [Role.SERVICE_ADMIN, Role.DELIVERY_STAFF]) {
      const res = await app.request('GET', `${BASE}/runs`, { actor: staff(role) });
      expect(res.status).toBe(403);
    }
    for (const role of [Role.ADMIN, Role.SUPER_ADMIN]) {
      const res = await app.request('GET', `${BASE}/list`, { actor: staff(role) });
      expect(res.status).toBe(200);
    }
  });

  it('pause and resume need payout:pause: Admin 403, Super Admin 200', async () => {
    const body = { reason: 'Bank holiday', expectedUpdatedAt: null };
    const admin = await app.request('POST', `${BASE}/pause`, { actor: staff(Role.ADMIN), body });
    expect(admin.status).toBe(403);
    const sup = await app.request('POST', `${BASE}/pause`, {
      actor: staff(Role.SUPER_ADMIN),
      body,
    });
    expect(sup.status).toBe(200);
    const resume = await app.request('POST', `${BASE}/resume`, {
      actor: staff(Role.SUPER_ADMIN),
      body,
    });
    expect(resume.status).toBe(200);
    expect(service.setPaused).toHaveBeenNthCalledWith(
      1,
      true,
      body,
      expect.anything(),
      expect.anything(),
    );
    expect(service.setPaused).toHaveBeenNthCalledWith(
      2,
      false,
      body,
      expect.anything(),
      expect.anything(),
    );
  });

  it('a pause without a reason is a 422 and never reaches the service', async () => {
    const res = await app.request('POST', `${BASE}/pause`, {
      actor: staff(Role.SUPER_ADMIN),
      body: { reason: ' ', expectedUpdatedAt: null },
    });
    expect(res.status).toBe(422);
    expect(service.setPaused).not.toHaveBeenCalled();
  });

  it('retry is 202 for a real day, 404 for a bad week; Service Admin 403', async () => {
    const ok = await app.request('POST', `${BASE}/runs/2026-11-30/retry`, {
      actor: staff(Role.ADMIN),
    });
    expect(ok.status).toBe(202);
    const bad = await app.request('POST', `${BASE}/runs/not-a-week/retry`, {
      actor: staff(Role.ADMIN),
    });
    expect(bad.status).toBe(404);
    const svc = await app.request('POST', `${BASE}/runs/2026-11-30/retry`, {
      actor: staff(Role.SERVICE_ADMIN),
    });
    expect(svc.status).toBe(403);
    expect(service.retryRun).toHaveBeenCalledTimes(1);
  });

  it('seller actions validate the body and the seller id', async () => {
    const admin = staff(Role.ADMIN);
    const badId = await app.request('GET', `${BASE}/sellers/not-a-uuid`, { actor: admin });
    expect(badId.status).toBe(404);

    const reserveNoDays = await app.request('PUT', `${BASE}/sellers/${sellerId}/reserve`, {
      actor: admin,
      body: { percent: 10, days: null, reason: 'Many returns', expectedUpdatedAt: null },
    });
    expect(reserveNoDays.status).toBe(422);
    const reserveOff = await app.request('PUT', `${BASE}/sellers/${sellerId}/reserve`, {
      actor: admin,
      body: { percent: 0, days: null, reason: 'Back to normal', expectedUpdatedAt: null },
    });
    expect(reserveOff.status).toBe(200);
    const tooHigh = await app.request('PUT', `${BASE}/sellers/${sellerId}/reserve`, {
      actor: admin,
      body: { percent: 51, days: 30, reason: 'Too much', expectedUpdatedAt: null },
    });
    expect(tooHigh.status).toBe(422);

    const outsideShortRef = await app.request('POST', `${BASE}/sellers/${sellerId}/outside`, {
      actor: admin,
      body: { amountMinor: 500, reference: 'ab', note: null, expectedUpdatedAt: null },
    });
    expect(outsideShortRef.status).toBe(422);
    const outside = await app.request('POST', `${BASE}/sellers/${sellerId}/outside`, {
      actor: admin,
      body: { amountMinor: 500, reference: 'WIRE-123', note: null, expectedUpdatedAt: null },
    });
    expect(outside.status).toBe(201);

    const hold = await app.request('POST', `${BASE}/sellers/${sellerId}/hold`, {
      actor: admin,
      body: { reason: 'Checking returns', expectedUpdatedAt: null },
    });
    expect(hold.status).toBe(200);
    const release = await app.request('POST', `${BASE}/sellers/${sellerId}/release-hold`, {
      actor: admin,
      body: { reason: 'Checked', expectedUpdatedAt: null },
    });
    expect(release.status).toBe(200);
    expect(service.setHold).toHaveBeenNthCalledWith(
      1,
      sellerId,
      true,
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
    expect(service.setHold).toHaveBeenNthCalledWith(
      2,
      sellerId,
      false,
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );

    const svc = await app.request('POST', `${BASE}/sellers/${sellerId}/hold`, {
      actor: staff(Role.SERVICE_ADMIN),
      body: { reason: 'Checking returns', expectedUpdatedAt: null },
    });
    expect(svc.status).toBe(403);
  });

  it('statements (P5): payout:read; format pdf or csv; bad ids are 404', async () => {
    const id = randomUUID();
    const url = `${BASE}/sellers/${sellerId}/statements`;
    expect((await app.request('GET', url, { actor: staff(Role.SERVICE_ADMIN) })).status).toBe(403);
    expect((await app.request('GET', url, { actor: staff(Role.ADMIN) })).status).toBe(200);
    const dl = `${url}/${id}/download`;
    expect(
      (await app.request('GET', `${dl}?format=doc`, { actor: staff(Role.ADMIN) })).status,
    ).toBe(422);
    expect(
      (await app.request('GET', `${url}/nope/download?format=pdf`, { actor: staff(Role.ADMIN) }))
        .status,
    ).toBe(404);
    const ok = await app.request('GET', `${dl}?format=csv`, { actor: staff(Role.ADMIN) });
    expect(ok.status).toBe(200);
    expect(statements.download).toHaveBeenCalledWith(id, 'csv', { sellerId, owner: 'admin' });
  });
});

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { AdminReportsController } from './admin-reports.controller.js';
import { AdminReportsService } from './admin-reports.service.js';

function staffActor(role: Role): Actor {
  return {
    accountId: randomUUID(),
    plane: 'staff',
    grants: [
      {
        role,
        scopeType: 'global',
        scopeId: null,
        permissions: ROLE_PERMISSIONS[role],
      },
    ],
  };
}

const serviceAdmin = staffActor(Role.SERVICE_ADMIN);
const staffWithoutFinance: Actor = {
  accountId: randomUUID(),
  plane: 'staff',
  grants: [
    {
      role: Role.SERVICE_ADMIN,
      scopeType: 'global',
      scopeId: null,
      permissions: [Permission.REPORT_READ],
    },
  ],
};
const superAdmin = staffActor(Role.SUPER_ADMIN);
const buyerActor: Actor = { accountId: randomUUID(), plane: 'marketplace', grants: [] };

const emptyMeta = {
  range: { from: '2026-12-01', to: '2026-12-04' },
  granularity: 'day' as const,
  currency: 'USD' as const,
  timezone: 'UTC' as const,
  provisional: false,
};

const service = {
  getSales: vi.fn(async () => ({ tiles: [], series: [], meta: emptyMeta })),
  getSellers: vi.fn(async () => ({ rows: [], nextCursor: null, meta: emptyMeta })),
  getCategories: vi.fn(async () => ({ rows: [], nextCursor: null, meta: emptyMeta })),
  getProducts: vi.fn(async () => ({ rows: [], nextCursor: null, meta: emptyMeta })),
  getOperations: vi.fn(async () => ({
    tiles: [],
    series: [],
    rightNow: {
      kycPending: 0,
      proposalsPending: 0,
      fraudReportsOpen: 0,
      disputesOpen: 0,
      parcelsLate: 0,
    },
    meta: emptyMeta,
  })),
  getMoney: vi.fn(async () => ({ tiles: [], series: [], meta: emptyMeta })),
  streamSalesCsv: vi.fn(async (_q: unknown, write: (c: string) => void) => {
    write('bucket,currency\n2026-12-01,USD\n');
  }),
  streamSellersCsv: vi.fn(async (_q: unknown, write: (c: string) => void) => {
    write('sellerId,shopName\n');
  }),
  streamCategoriesCsv: vi.fn(async (_q: unknown, write: (c: string) => void) => {
    write('categoryId,name\n');
  }),
  streamProductsCsv: vi.fn(async (_q: unknown, write: (c: string) => void) => {
    write('sellerId,shopName\n');
  }),
  streamOperationsCsv: vi.fn(async (_q: unknown, write: (c: string) => void) => {
    write('bucket,sellersApplied\n');
  }),
  streamMoneyCsv: vi.fn(async (_q: unknown, write: (c: string) => void) => {
    write('bucket,currency\n');
  }),
};

let app: HttpApp;
beforeAll(async () => {
  app = await startHttpApp([
    {
      controller: AdminReportsController,
      deps: [{ token: AdminReportsService, value: service }],
    },
  ]);
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  for (const fn of Object.values(service)) fn.mockClear();
});

const READ_ROUTES = ['sales', 'sellers', 'categories', 'products', 'operations'] as const;

describe('AdminReportsController over HTTP (plan/30 RP3)', () => {
  it('returns 401 when unauthenticated or using a marketplace token', async () => {
    for (const r of [...READ_ROUTES, 'money']) {
      expect(
        (await app.request('GET', `/admin/v1/reports/${r}?from=2026-12-01&to=2026-12-04`)).status,
      ).toBe(401);
      expect(
        (
          await app.request('GET', `/admin/v1/reports/${r}?from=2026-12-01&to=2026-12-04`, {
            actor: buyerActor,
            audience: STOREFRONT_AUDIENCE,
          })
        ).status,
      ).toBe(401);
    }
  });

  it('returns 403 for SERVICE_ADMIN on all 6 reports and all 6 exports', async () => {
    for (const r of [...READ_ROUTES, 'money']) {
      expect(
        (
          await app.request('GET', `/admin/v1/reports/${r}?from=2026-12-01&to=2026-12-04`, {
            actor: serviceAdmin,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request('GET', `/admin/v1/reports/${r}/export?from=2026-12-01&to=2026-12-04`, {
            actor: serviceAdmin,
          })
        ).status,
      ).toBe(403);
    }
  });

  it('allows staff with report:read on the 5 endpoints + exports, and returns 403 on money + money/export without report:finance:read', async () => {
    for (const r of READ_ROUTES) {
      const res = await app.request('GET', `/admin/v1/reports/${r}?from=2026-12-01&to=2026-12-04`, {
        actor: staffWithoutFinance,
      });
      expect(res.status).toBe(200);

      const exp = await app.request(
        'GET',
        `/admin/v1/reports/${r}/export?from=2026-12-01&to=2026-12-04`,
        { actor: staffWithoutFinance },
      );
      expect(exp.status).toBe(200);
      expect(exp.headers.get('content-type')).toContain('text/csv');
      expect(exp.headers.get('content-disposition')).toContain(
        `shopnetic-${r}-2026-12-01-2026-12-04.csv`,
      );
    }

    expect(
      (
        await app.request('GET', '/admin/v1/reports/money?from=2026-12-01&to=2026-12-04', {
          actor: staffWithoutFinance,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request('GET', '/admin/v1/reports/money/export?from=2026-12-01&to=2026-12-04', {
          actor: staffWithoutFinance,
        })
      ).status,
    ).toBe(403);
  });

  it('allows SUPER_ADMIN on money + money/export and returns 422 on invalid range', async () => {
    const res = await app.request('GET', '/admin/v1/reports/money?from=2026-12-01&to=2026-12-04', {
      actor: superAdmin,
    });
    expect(res.status).toBe(200);

    const exp = await app.request(
      'GET',
      '/admin/v1/reports/money/export?from=2026-12-01&to=2026-12-04',
      { actor: superAdmin },
    );
    expect(exp.status).toBe(200);
    expect(exp.headers.get('content-type')).toContain('text/csv');

    const bad = await app.request('GET', '/admin/v1/reports/sales?from=2026-12-10&to=2026-12-01', {
      actor: superAdmin,
    });
    expect(bad.status).toBe(422);
  });
});

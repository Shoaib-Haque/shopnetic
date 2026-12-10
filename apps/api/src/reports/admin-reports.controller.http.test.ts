import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import {
  REPORT_CSV_COLUMNS,
  adminSalesReportSchema,
  adminSellersReportSchema,
} from '@shopnetic/contracts';
import { z } from 'zod';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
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
  streamSalesCsv: vi.fn(async (_q: unknown, _opts: unknown, write: (c: string) => void) => {
    write('bucket,currency\n2026-12-01,USD\n');
  }),
  streamSellersCsv: vi.fn(async (_q: unknown, _opts: unknown, write: (c: string) => void) => {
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

  it('passes canReadFinance=false for report:read only and omits all finance keys/columns from real AdminReportsService', async () => {
    const stubPrisma = new PrismaService();
    vi.spyOn(stubPrisma.reportRollupDay, 'count').mockResolvedValue(4);
    vi.spyOn(stubPrisma.dailyPlatformReport, 'findMany').mockResolvedValue([
      {
        day: new Date('2026-12-02T00:00:00.000Z'),
        orders: 1,
        placedOrders: 1,
        paidParcels: 1,
        units: 1,
        placedParcels: 1,
        itemSalesMinor: 5000n,
        shippingChargedMinor: 500n,
        grossSalesMinor: 5500n,
        sellerDiscountMinor: 0n,
        platformDiscountMinor: 200n,
        taxCollectedMinor: 300n,
        buyerPaidMinor: 5600n,
        commissionMinor: 500n,
        commissionReversalMinor: 0n,
        refundsCount: 0,
        refundsMinor: 0n,
        refundedWithoutTaxMinor: 0n,
        refundedTaxMinor: 0n,
        refundedUnits: 0,
        netSalesMinor: 5500n,
        cardFeesMinor: 150n,
        chargebackOpenedCount: 0,
        chargebackOpenedMinor: 0n,
        chargebackFeeMinor: 0n,
        chargebackLostCount: 0,
        chargebackLostMinor: 0n,
        payoutsSentMinor: 1000n,
        platformNetMinor: 150n,
        cancelledBuyer: 0,
        cancelledSeller: 0,
        cancelledAdmin: 0,
        cancelledSystem: 0,
        currency: 'USD',
      },
    ]);
    vi.spyOn(stubPrisma.reportRollupDay, 'count').mockResolvedValue(0);
    vi.spyOn(stubPrisma, '$queryRaw').mockResolvedValue([
      {
        seller_id: randomUUID(),
        shop_name: 'Alpha Shop',
        paid_parcels: 1n,
        units: 1n,
        gross_sales_minor: 5500n,
        seller_discount_minor: 0n,
        refunds_minor: 0n,
        net_sales_minor: 5500n,
        commission_minor: 500n,
      },
    ]);

    const realService = new AdminReportsService(stubPrisma);
    const realApp = await startHttpApp([
      {
        controller: AdminReportsController,
        deps: [{ token: AdminReportsService, value: realService }],
      },
    ]);

    try {
      const salesEnv = z.object({ data: adminSalesReportSchema });
      const sellersEnv = z.object({ data: adminSellersReportSchema });

      const noFinSalesRes = await realApp.request(
        'GET',
        '/admin/v1/reports/sales?from=2026-12-01&to=2026-12-04',
        { actor: staffWithoutFinance },
      );
      expect(noFinSalesRes.status).toBe(200);
      const noFinSales = salesEnv.parse(noFinSalesRes.body);
      expect(noFinSales.data.tiles.map((t) => t.key)).not.toContain('commission');
      expect(noFinSales.data.tiles.map((t) => t.key)).not.toContain('platformNet');
      const pt = noFinSales.data.series[0]!;
      expect(pt).not.toHaveProperty('buyerPaidMinor');
      expect(pt).not.toHaveProperty('commissionMinor');
      expect(pt).not.toHaveProperty('platformNetMinor');
      expect(pt).not.toHaveProperty('cardFeesMinor');
      expect(pt).not.toHaveProperty('payoutsSentMinor');
      expect(pt).not.toHaveProperty('platformDiscountMinor');
      expect(pt).not.toHaveProperty('taxCollectedMinor');
      expect(pt).not.toHaveProperty('refundedWithoutTaxMinor');
      expect(pt).not.toHaveProperty('refundedTaxMinor');

      const noFinSellersRes = await realApp.request(
        'GET',
        '/admin/v1/reports/sellers?from=2026-12-01&to=2026-12-04',
        { actor: staffWithoutFinance },
      );
      expect(noFinSellersRes.status).toBe(200);
      const noFinSellers = sellersEnv.parse(noFinSellersRes.body);
      expect(noFinSellers.data.rows[0]).not.toHaveProperty('commissionMinor');

      const noFinSalesCsvRes = await realApp.request(
        'GET',
        '/admin/v1/reports/sales/export?from=2026-12-01&to=2026-12-04',
        { actor: staffWithoutFinance },
      );
      expect(String(noFinSalesCsvRes.body).split('\n')[0]).toBe(
        REPORT_CSV_COLUMNS.adminSalesNoFinance.join(','),
      );

      const noFinSellersCsvRes = await realApp.request(
        'GET',
        '/admin/v1/reports/sellers/export?from=2026-12-01&to=2026-12-04',
        { actor: staffWithoutFinance },
      );
      expect(String(noFinSellersCsvRes.body).split('\n')[0]).toBe(
        REPORT_CSV_COLUMNS.adminSellersNoFinance.join(','),
      );

      // With finance permission -> included
      const finSalesRes = await realApp.request(
        'GET',
        '/admin/v1/reports/sales?from=2026-12-01&to=2026-12-04',
        { actor: superAdmin },
      );
      const finSales = salesEnv.parse(finSalesRes.body);
      expect(finSales.data.tiles.map((t) => t.key)).toContain('commission');
      expect(finSales.data.tiles.map((t) => t.key)).toContain('platformNet');
      expect(finSales.data.series[0]).toHaveProperty('commissionMinor');
      expect(finSales.data.series[0]).toHaveProperty('platformNetMinor');

      const finSellersRes = await realApp.request(
        'GET',
        '/admin/v1/reports/sellers?from=2026-12-01&to=2026-12-04',
        { actor: superAdmin },
      );
      const finSellers = sellersEnv.parse(finSellersRes.body);
      expect(finSellers.data.rows[0]).toHaveProperty('commissionMinor', '500');

      const finSalesCsvRes = await realApp.request(
        'GET',
        '/admin/v1/reports/sales/export?from=2026-12-01&to=2026-12-04',
        { actor: superAdmin },
      );
      expect(String(finSalesCsvRes.body).split('\n')[0]).toBe(
        REPORT_CSV_COLUMNS.adminSales.join(','),
      );
    } finally {
      await realApp.close();
    }
  });
});

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { AppError } from '../common/app-error.js';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { SellerReportsController } from './seller-reports.controller.js';
import { SellerReportsService } from './seller-reports.service.js';
import { SellerTrafficService } from './seller-traffic.service.js';

const sellerActor: Actor = { accountId: randomUUID(), plane: 'marketplace', grants: [] };
const buyerActor: Actor = { accountId: randomUUID(), plane: 'marketplace', grants: [] };
const adminActor: Actor = {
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

const asSeller = { actor: sellerActor, audience: STOREFRONT_AUDIENCE };
const asBuyer = { actor: buyerActor, audience: STOREFRONT_AUDIENCE };
const SELLER_ID = randomUUID();

const emptyMeta = {
  range: { from: '2026-12-01', to: '2026-12-04' },
  granularity: 'day' as const,
  currency: 'USD' as const,
  daysInUtc: true as const,
  provisional: false,
};

const service = {
  approvedSellerIdOf: vi.fn(async (actor: Actor) => {
    if (actor.accountId === buyerActor.accountId) {
      throw new AppError('SELLER_NOT_APPROVED', 403, { detail: 'Seller is not approved' });
    }
    return SELLER_ID;
  }),
  getSales: vi.fn(async () => ({ tiles: [], series: [], meta: emptyMeta })),
  getProducts: vi.fn(async () => ({ rows: [], nextCursor: null, meta: emptyMeta })),
  getMoney: vi.fn(async () => ({
    tiles: [],
    series: [],
    closingBalances: { pendingMinor: '0', availableMinor: '0', reserveMinor: '0' },
    meta: emptyMeta,
  })),
  streamSalesCsv: vi.fn(async (_s: string, _q: unknown, write: (c: string) => void) => {
    write('bucket,currency\n2026-12-01,USD\n');
  }),
  streamProductsCsv: vi.fn(async (_s: string, _q: unknown, write: (c: string) => void) => {
    write('productId,variantId\n');
  }),
  streamMoneyCsv: vi.fn(async (_s: string, _q: unknown, write: (c: string) => void) => {
    write('bucket,currency\n');
  }),
};

const traffic = {
  getTraffic: vi.fn(async () => ({
    tiles: [],
    series: [],
    rows: [],
    nextCursor: null,
    coverage: null,
    meta: emptyMeta,
  })),
  getTerms: vi.fn(async () => ({ terms: [] })),
  streamTrafficCsv: vi.fn(async (_s: string, _q: unknown, write: (c: string) => void) => {
    write('day,productId\n');
  }),
};

let app: HttpApp;
beforeAll(async () => {
  app = await startHttpApp([
    {
      controller: SellerReportsController,
      deps: [
        { token: SellerReportsService, value: service },
        { token: SellerTrafficService, value: traffic },
      ],
    },
  ]);
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  for (const fn of Object.values(service)) fn.mockClear();
});

describe('SellerReportsController over HTTP (plan/30 RP2)', () => {
  it('returns 401 when unauthenticated or using a staff token, and 403 for non-seller marketplace buyer', async () => {
    expect(
      (await app.request('GET', '/seller/v1/reports/sales?from=2026-12-01&to=2026-12-04')).status,
    ).toBe(401);
    expect(
      (
        await app.request('GET', '/seller/v1/reports/sales?from=2026-12-01&to=2026-12-04', {
          actor: adminActor,
        })
      ).status,
    ).toBe(401);
    expect(
      (await app.request('GET', '/seller/v1/reports/sales?from=2026-12-01&to=2026-12-04', asBuyer))
        .status,
    ).toBe(403);
  });

  it('serves traffic, terms and the traffic CSV to the seller only (plan/53 SD3)', async () => {
    const range = 'from=2026-12-01&to=2026-12-04';
    const paths = [`traffic?${range}`, 'traffic/terms', `traffic/export?${range}`];
    for (const path of paths) {
      const url = `/seller/v1/reports/${path}`;
      expect((await app.request('GET', url)).status).toBe(401);
      expect((await app.request('GET', url, asBuyer)).status).toBe(403);
      expect((await app.request('GET', url, asSeller)).status).toBe(200);
    }
    expect(traffic.getTraffic).toHaveBeenCalledTimes(1);
    expect(traffic.getTraffic).toHaveBeenCalledWith(SELLER_ID, expect.anything());
    expect(traffic.getTerms).toHaveBeenCalledWith(SELLER_ID);
    const tooLong = await app.request(
      'GET',
      '/seller/v1/reports/traffic?from=2025-01-01&to=2026-01-02',
      asSeller,
    );
    expect(tooLong.status).toBe(422);
  });

  it('validates date ranges (422 on > 366 days or inverted range)', async () => {
    const tooLong = await app.request(
      'GET',
      '/seller/v1/reports/sales?from=2025-01-01&to=2026-01-02',
      asSeller,
    );
    expect(tooLong.status).toBe(422);

    const inverted = await app.request(
      'GET',
      '/seller/v1/reports/products?from=2026-12-10&to=2026-12-01',
      asSeller,
    );
    expect(inverted.status).toBe(422);
    expect(service.getSales).not.toHaveBeenCalled();
    expect(service.getProducts).not.toHaveBeenCalled();
  });

  it('returns 200 JSON for sales, products, money and 200 text/csv for exports, ignoring any ?sellerId=', async () => {
    const otherSellerId = randomUUID();
    for (const tab of ['sales', 'products', 'money']) {
      const res = await app.request(
        'GET',
        `/seller/v1/reports/${tab}?from=2026-12-01&to=2026-12-04&granularity=day&sellerId=${otherSellerId}`,
        asSeller,
      );
      expect(res.status).toBe(200);
    }
    expect(service.getSales).toHaveBeenCalledWith(SELLER_ID, expect.anything());
    expect(service.getProducts).toHaveBeenCalledWith(SELLER_ID, expect.anything());
    expect(service.getMoney).toHaveBeenCalledWith(SELLER_ID, expect.anything());

    for (const tab of ['sales', 'products', 'money']) {
      const csvRes = await app.request(
        'GET',
        `/seller/v1/reports/${tab}/export?from=2026-12-01&to=2026-12-04`,
        asSeller,
      );
      expect(csvRes.status).toBe(200);
      expect(csvRes.headers.get('content-type')).toContain('text/csv');
      expect(csvRes.headers.get('content-disposition')).toContain(
        `shopnetic-${tab}-2026-12-01-2026-12-04.csv`,
      );
    }
  });

  it('gives a workbook for format=xlsx and refuses other formats (plan/53 SD4)', async () => {
    const auth = {
      actor: { accountId: randomUUID(), plane: 'marketplace', grants: [] } satisfies Actor,
      audience: STOREFRONT_AUDIENCE,
    };
    const url = '/seller/v1/reports/sales/export?from=2026-12-01&to=2026-12-04&format=';
    const xlsx = await app.request('GET', `${url}xlsx`, auth);
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers.get('content-type')).toContain('spreadsheetml.sheet');
    expect(xlsx.headers.get('content-disposition')).toContain(
      'shopnetic-sales-2026-12-01-2026-12-04.xlsx',
    );
    expect((await app.request('GET', `${url}pdf`, auth)).status).toBe(422);
  });

  it('enforces 10/min rate limit on CSV export endpoints (11th returns 429)', async () => {
    const rateActor: Actor = { accountId: randomUUID(), plane: 'marketplace', grants: [] };
    const auth = { actor: rateActor, audience: STOREFRONT_AUDIENCE };
    for (let i = 0; i < 10; i++) {
      const okRes = await app.request(
        'GET',
        '/seller/v1/reports/sales/export?from=2026-12-01&to=2026-12-04',
        auth,
      );
      expect(okRes.status).toBe(200);
    }
    const blocked = await app.request(
      'GET',
      '/seller/v1/reports/sales/export?from=2026-12-01&to=2026-12-04',
      auth,
    );
    expect(blocked.status).toBe(429);
  });
});

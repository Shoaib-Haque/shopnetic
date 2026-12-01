import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, Role, ROLE_PERMISSIONS, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import {
  AdminVolumePricesController,
  PublicVolumePricesController,
  SellerVolumePricesController,
} from './volume-price.controller.js';
import { VolumePriceService } from './volume-price.service.js';

const SELLER = '01a22c12-0000-7000-8000-0000000000aa';
const PRODUCT = '01a22c12-0000-7000-8000-0000000000b1';

const admin: Actor = {
  accountId: '01a22c12-0000-7000-8000-0000000000ad',
  plane: 'staff',
  grants: [
    {
      role: Role.ADMIN,
      scopeType: 'global',
      scopeId: null,
      permissions: [Permission.COUPON_MANAGE],
    },
  ],
};

/** A marketplace session; the service checks it is an approved seller (not faked here). */
const buyer: Actor = {
  accountId: '01a22c12-0000-7000-8000-0000000000bb',
  plane: 'marketplace',
  grants: [
    { role: Role.BUYER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.BUYER },
  ],
};

describe('C5 volume prices over HTTP (VP7)', () => {
  let app: HttpApp;
  const created: unknown[] = [];
  const optionCalls: unknown[] = [];

  beforeAll(async () => {
    const fake = {
      getPublic: async () => ({ sellerId: SELLER, productId: PRODUCT, steps: [], endsAt: null }),
      listAdmin: async () => ({ data: [], meta: { nextCursor: null, count: 0 } }),
      createSeller: async (_a: Actor, input: unknown) => {
        created.push(input);
        return {};
      },
      listSellerProductOptions: async (_a: Actor, query: unknown) => {
        optionCalls.push(query);
        return [];
      },
    };
    const deps = [{ token: VolumePriceService, value: fake }];
    app = await startHttpApp([
      { controller: PublicVolumePricesController, deps },
      { controller: AdminVolumePricesController, deps },
      { controller: SellerVolumePricesController, deps },
    ]);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('the public rule is cacheable for 60 seconds and needs both ids', async () => {
    const ok = await app.request(
      'GET',
      `/promotions/v1/volume-prices/public?sellerId=${SELLER}&productId=${PRODUCT}`,
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('public, max-age=60');
    const bad = await app.request('GET', `/promotions/v1/volume-prices/public?sellerId=${SELLER}`);
    expect(bad.status).toBe(422);
  });

  it('admin list needs a staff session; a buyer token is refused', async () => {
    expect((await app.request('GET', '/admin/v1/volume-prices')).status).toBe(401);
    expect(
      (
        await app.request('GET', '/admin/v1/volume-prices', {
          actor: buyer,
          audience: STOREFRONT_AUDIENCE,
        })
      ).status,
    ).toBeGreaterThanOrEqual(401);
    expect((await app.request('GET', '/admin/v1/volume-prices', { actor: admin })).status).toBe(
      200,
    );
  });

  it('admin has no create route (CP-D39: sellers only)', async () => {
    const res = await app.request('POST', '/admin/v1/volume-prices', {
      actor: admin,
      body: { productId: PRODUCT, steps: [{ minQty: 3, percentBps: 500 }] },
    });
    expect(res.status).toBe(404);
  });

  it('seller create checks the breaks before the service (VP2)', async () => {
    const falling = await app.request('POST', '/seller/v1/volume-prices', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      body: {
        productId: PRODUCT,
        steps: [
          { minQty: 5, percentBps: 1000 },
          { minQty: 3, percentBps: 500 },
        ],
      },
    });
    expect(falling.status).toBe(422);
    const tooMany = await app.request('POST', '/seller/v1/volume-prices', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      body: {
        productId: PRODUCT,
        steps: [2, 3, 4, 5, 6].map((q, i) => ({ minQty: q, percentBps: (i + 1) * 100 })),
      },
    });
    expect(tooMany.status).toBe(422);
    const over50 = await app.request('POST', '/seller/v1/volume-prices', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      body: { productId: PRODUCT, steps: [{ minQty: 2, percentBps: 5001 }] },
    });
    expect(over50.status).toBe(422);
    const datesBackwards = await app.request('POST', '/seller/v1/volume-prices', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      body: {
        productId: PRODUCT,
        steps: [{ minQty: 2, percentBps: 500 }],
        startsAt: '2027-01-02T00:00:00.000Z',
        endsAt: '2027-01-01T00:00:00.000Z',
      },
    });
    expect(datesBackwards.status).toBe(422);
    expect(created).toEqual([]);

    const good = await app.request('POST', '/seller/v1/volume-prices', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      body: {
        productId: PRODUCT,
        steps: [
          { minQty: 3, percentBps: 500 },
          { minQty: 5, percentBps: 1000 },
        ],
      },
    });
    expect(good.status).toBe(201);
    expect(created).toHaveLength(1);
  });

  it('product-options is its own route, not read as an id', async () => {
    const res = await app.request('GET', '/seller/v1/volume-prices/product-options?q=tee', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(res.status).toBe(200);
    expect(optionCalls).toEqual([{ q: 'tee', limit: 20 }]);
  });
});

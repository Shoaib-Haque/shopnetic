import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { PublicZipEstimateController } from '../shipping/public-zip-estimate.controller.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { WishlistController } from './wishlist.controller.js';
import { WishlistService } from './wishlist.service.js';

const newBuyer = (): Actor => ({
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    { role: Role.BUYER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.BUYER },
  ],
});
const wishlist = {
  list: vi.fn(async () => ({ items: [], count: 0 })),
  add: vi.fn(async () => ({ saved: true })),
  merge: vi.fn(async () => ({ added: 1, overLimit: 0 })),
  clear: vi.fn(async () => ({ cleared: 3 })),
  remove: vi.fn(async () => ({ removed: true })),
};
const shipping = { estimateForPostalCode: vi.fn(async () => ({ delivers: true })) };

let app: HttpApp;
const as = (actor: Actor) => ({ actor, audience: STOREFRONT_AUDIENCE });

beforeAll(async () => {
  app = await startHttpApp([
    { controller: WishlistController, deps: [{ token: WishlistService, value: wishlist }] },
    {
      controller: PublicZipEstimateController,
      deps: [{ token: ShippingPriceService, value: shipping }],
    },
  ]);
});
afterAll(async () => {
  await app.close();
});

describe('Wishlist over HTTP (plan/54 SR-T12)', () => {
  it('needs a signed-in buyer', async () => {
    expect((await app.request('GET', '/wishlist/v1')).status).toBe(401);
    expect((await app.request('DELETE', '/wishlist/v1')).status).toBe(401);
  });

  it('merges, clears and removes, each on its own route', async () => {
    const buyer = newBuyer();
    const id = randomUUID();
    const merge = await app.request('POST', '/wishlist/v1/merge', {
      ...as(buyer),
      body: { productIds: [id] },
    });
    expect(merge.status).toBe(201);
    expect(wishlist.merge).toHaveBeenCalledWith(buyer.accountId, [id]);
    expect((await app.request('DELETE', '/wishlist/v1', as(buyer))).status).toBe(200);
    expect(wishlist.clear).toHaveBeenCalledWith(buyer.accountId);
    expect(wishlist.remove).not.toHaveBeenCalled();
    expect((await app.request('DELETE', `/wishlist/v1/${id}`, as(buyer))).status).toBe(200);
    expect(wishlist.remove).toHaveBeenCalledWith(buyer.accountId, id);
  });

  it('refuses a bad merge body', async () => {
    const res = await app.request('POST', '/wishlist/v1/merge', {
      ...as(newBuyer()),
      body: { productIds: ['nope'] },
    });
    expect(res.status).toBe(422);
  });

  it('limits changes per buyer', async () => {
    const buyer = newBuyer();
    const id = randomUUID();
    const statuses: number[] = [];
    for (let i = 0; i < 61; i++)
      statuses.push((await app.request('DELETE', `/wishlist/v1/${id}`, as(buyer))).status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(60);
    expect(statuses.at(-1)).toBe(429);
    expect((await app.request('DELETE', `/wishlist/v1/${id}`, as(newBuyer()))).status).toBe(200);
  });
});

describe('ZIP estimate over HTTP (plan/54 SR-T19)', () => {
  const url = '/shipping/v1/estimate-by-zip?postalCode=';

  it('answers visitors, refuses a bad ZIP code', async () => {
    expect((await app.request('GET', `${url}10001`, { ip: '10.0.0.1' })).status).toBe(200);
    expect((await app.request('GET', `${url}abc12`, { ip: '10.0.0.1' })).status).toBe(422);
  });

  it('limits requests per address', async () => {
    let last = 0;
    for (let i = 0; i < 31; i++)
      last = (await app.request('GET', `${url}10001`, { ip: '10.0.0.2' })).status;
    expect(last).toBe(429);
    expect((await app.request('GET', `${url}10001`, { ip: '10.0.0.3' })).status).toBe(200);
    // A made-up address in front does not open it again (RV-3).
    const forged = await app.request('GET', `${url}10001`, { ip: '9.9.9.9, 10.0.0.2' });
    expect(forged.status).toBe(429);
  });
});

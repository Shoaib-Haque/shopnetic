import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { JwksService } from '../crypto/jwks.service.js';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { RecoController } from './reco.controller.js';
import { RecoService, isBotUserAgent } from './reco.service.js';
import { RecoRailsService } from './reco-rails.service.js';

const buyer: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    { role: Role.BUYER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.BUYER },
  ],
};
const vid = () => ({ 'x-visitor-token': randomBytes(32).toString('base64url') });
const P = randomUUID();

const service = {
  ingest: vi.fn(async (_events: unknown, _ctx: { accountId: string | null }) => ({
    views: 1,
    searches: 0,
    railEvents: 0,
    rotate: false,
  })),
  link: vi.fn(async () => ({ rotate: false })),
  getVisitorSettings: vi.fn(async () => ({ personalised: true })),
  setVisitorSettings: vi.fn(async (_t: string, s: { personalised: boolean }) => s),
  getAccountSettings: vi.fn(async () => ({ personalised: true })),
  setAccountSettings: vi.fn(async (_a: string, s: { personalised: boolean }) => s),
  clearAccountHistory: vi.fn(async () => ({ views: 2, searches: 1 })),
};

const railsService = {
  rails: vi.fn(
    async (_q: unknown, _ctx: { visitorToken: string | null; accountId: string | null }) => ({
      rails: [],
    }),
  ),
  compare: vi.fn(async (_p: string, _a: string | null) => ({ products: [], attributes: [] })),
};

/** plan/52 RC0: `reco/v1` routes — header check, guest vs buyer, status codes, rate limits. */
describe('Recommendations RC0 HTTP', () => {
  let app: HttpApp;

  beforeAll(async () => {
    app = await startHttpApp([
      {
        controller: RecoController,
        deps: [
          { token: RecoService, value: service },
          { token: RecoRailsService, value: railsService },
          { token: JwksService },
        ],
      },
    ]);
  });
  afterAll(() => app.close());
  beforeEach(() => vi.clearAllMocks());

  it('events: 202 for a guest, the account for a buyer, guest for a bad token', async () => {
    const body = { events: [{ type: 'pdp_view', productId: P }] };
    expect((await app.request('POST', '/reco/v1/events', { headers: vid(), body })).status).toBe(
      202,
    );
    expect(service.ingest.mock.calls[0]?.[1]).toMatchObject({ accountId: null });

    await app.request('POST', '/reco/v1/events', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      headers: vid(),
      body,
    });
    expect(service.ingest.mock.calls[1]?.[1]).toMatchObject({ accountId: buyer.accountId });

    const bad = await app.request('POST', '/reco/v1/events', {
      token: 'not-a-jwt',
      headers: vid(),
      body,
    });
    expect(bad.status).toBe(202);
    expect(service.ingest.mock.calls[2]?.[1]).toMatchObject({ accountId: null });
  });

  it('events: 400 without the visitor header, 422 for a bad batch; nothing stored', async () => {
    const body = { events: [{ type: 'pdp_view', productId: P }] };
    expect((await app.request('POST', '/reco/v1/events', { body })).status).toBe(400);
    const shortToken = { 'x-visitor-token': 'abc' };
    expect(
      (await app.request('POST', '/reco/v1/events', { headers: shortToken, body })).status,
    ).toBe(400);
    const bad = await app.request('POST', '/reco/v1/events', {
      headers: vid(),
      body: { events: [] },
    });
    expect([400, 422]).toContain(bad.status);
    expect(service.ingest).not.toHaveBeenCalled();
  });

  it('events are rate limited per address (120 a minute)', async () => {
    const body = { events: [{ type: 'pdp_view', productId: P }] };
    const send = () =>
      app.request('POST', '/reco/v1/events', { headers: vid(), ip: '10.9.9.9', body });
    for (let i = 0; i < 120; i++) expect((await send()).status).toBe(202);
    expect((await send()).status).toBe(429);
  });

  it('account settings and clear history need a signed-in buyer', async () => {
    expect((await app.request('GET', '/reco/v1/me/settings')).status).toBe(401);
    expect((await app.request('POST', '/reco/v1/me/history/clear', { body: {} })).status).toBe(401);
    const asBuyer = { actor: buyer, audience: STOREFRONT_AUDIENCE };
    const put = await app.request('PUT', '/reco/v1/me/settings', {
      ...asBuyer,
      body: { personalised: false },
    });
    expect(put.status).toBe(200);
    expect(service.setAccountSettings).toHaveBeenCalledWith(buyer.accountId, {
      personalised: false,
    });
    const clear = await app.request('POST', '/reco/v1/me/history/clear', { ...asBuyer, body: {} });
    expect(clear.status).toBe(200);
    expect(clear.body).toMatchObject({ data: { views: 2, searches: 1 } });
    const badBody = await app.request('PUT', '/reco/v1/me/settings', {
      ...asBuyer,
      body: { personalised: 'no' },
    });
    expect([400, 422]).toContain(badBody.status);
  });

  it('guest settings need the visitor header; link needs a buyer', async () => {
    expect((await app.request('GET', '/reco/v1/visitor/settings')).status).toBe(400);
    const h = vid();
    expect(
      (
        await app.request('PUT', '/reco/v1/visitor/settings', {
          headers: h,
          body: { personalised: false },
        })
      ).status,
    ).toBe(200);
    expect(service.setVisitorSettings).toHaveBeenCalledWith(h['x-visitor-token'], {
      personalised: false,
    });
    expect(
      (await app.request('POST', '/reco/v1/visitor/link', { headers: h, body: {} })).status,
    ).toBe(401);
    const linked = await app.request('POST', '/reco/v1/visitor/link', {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      headers: h,
      body: {},
    });
    expect(linked.status).toBe(200);
  });

  it('routes are never cached', async () => {
    const res = await app.request('GET', '/reco/v1/visitor/settings', { headers: vid() });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('rails (RC2): checks the query, works without a cookie, never cached, reads the buyer', async () => {
    const res = await app.request('GET', `/reco/v1/rails?surface=pdp&productId=${P}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(railsService.rails.mock.calls[0]?.[1]).toEqual({ visitorToken: null, accountId: null });

    // A page needs its own field: pdp → productId, search → q.
    expect((await app.request('GET', '/reco/v1/rails?surface=pdp')).status).toBe(422);
    expect((await app.request('GET', '/reco/v1/rails?surface=search')).status).toBe(422);
    expect((await app.request('GET', '/reco/v1/rails?surface=nowhere')).status).toBe(422);
    expect((await app.request('GET', '/reco/v1/rails?surface=pdp&productId=nope')).status).toBe(
      422,
    );

    // A good cookie and a signed-in buyer reach the service; one cart product as a string works.
    const headers = vid();
    await app.request('GET', `/reco/v1/rails?surface=cart&productIds=${P}`, {
      actor: buyer,
      audience: STOREFRONT_AUDIENCE,
      headers,
    });
    expect(railsService.rails.mock.calls[1]?.[0]).toMatchObject({
      surface: 'cart',
      productIds: [P],
    });
    expect(railsService.rails.mock.calls[1]?.[1]).toEqual({
      visitorToken: headers['x-visitor-token'],
      accountId: buyer.accountId,
    });
  });

  it('compare (RC2): needs a product id; guest gets no delivery address', async () => {
    expect((await app.request('GET', '/reco/v1/compare')).status).toBe(422);
    const res = await app.request('GET', `/reco/v1/compare?productId=${P}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(railsService.compare).toHaveBeenCalledWith(P, null);
  });
});

describe('isBotUserAgent (RC-P3)', () => {
  it('treats crawlers, tools and a missing agent as bots, browsers as people', () => {
    expect(isBotUserAgent(undefined)).toBe(true);
    expect(isBotUserAgent('')).toBe(true);
    expect(isBotUserAgent('Mozilla/5.0 (compatible; bingbot/2.0)')).toBe(true);
    expect(isBotUserAgent('curl/8.5.0')).toBe(true);
    expect(isBotUserAgent('Mozilla/5.0 HeadlessChrome/131.0')).toBe(true);
    expect(
      isBotUserAgent(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      ),
    ).toBe(false);
  });
});

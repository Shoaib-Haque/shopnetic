import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, Role, ROLE_PERMISSIONS, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { CampaignEntriesService } from './campaign-entries.service.js';
import { AdminCampaignsController, SellerCampaignsController } from './campaigns.controller.js';
import { CampaignsService } from './campaigns.service.js';

const ID = '01a22c12-0000-7000-8000-0000000000aa';
const staff = (permissions: Permission[]): Actor => ({
  accountId: '01a22c12-0000-7000-8000-0000000000ad',
  plane: 'staff',
  grants: [{ role: Role.ADMIN, scopeType: 'global', scopeId: null, permissions }],
});
const admin = staff([Permission.CAMPAIGN_MANAGE]);
const seller: Actor = {
  accountId: '01a22c12-0000-7000-8000-0000000000bb',
  plane: 'marketplace',
  // Onboarding gives a grant scoped to the shop, not a global one.
  grants: [
    {
      role: Role.SELLER,
      scopeType: 'seller',
      scopeId: ID,
      permissions: ROLE_PERMISSIONS.SELLER,
    },
  ],
};

describe('campaigns over HTTP (plan/49 CM1)', () => {
  let app: HttpApp;

  beforeAll(async () => {
    const page = async () => ({ data: [], meta: { nextCursor: null } });
    const campaigns = { list: page, create: async () => ({}) };
    const entries = { listForSeller: page, apply: async () => ({ count: 1 }) };
    const entriesDep = { token: CampaignEntriesService, value: entries };
    app = await startHttpApp([
      {
        controller: AdminCampaignsController,
        deps: [{ token: CampaignsService, value: campaigns }, entriesDep],
      },
      { controller: SellerCampaignsController, deps: [entriesDep] },
    ]);
  });
  afterAll(async () => {
    await app?.close();
  });

  it('admin routes need campaign:manage', async () => {
    const path = '/admin/v1/campaigns';
    expect((await app.request('GET', path)).status).toBe(401);
    const support = staff([Permission.COUPON_MANAGE]);
    expect((await app.request('GET', path, { actor: support })).status).toBe(403);
    expect((await app.request('GET', path, { actor: admin })).status).toBe(200);
  });

  it('seller routes need a marketplace session and let a shop-scoped grant through', async () => {
    const path = '/seller/v1/campaigns';
    expect((await app.request('GET', path)).status).toBe(401);
    expect((await app.request('GET', path, { actor: admin })).status).toBe(401);
    const own = await app.request('GET', path, { actor: seller, audience: STOREFRONT_AUDIENCE });
    expect(own.status).toBe(200);
  });

  it('refuses bad bodies and bad ids', async () => {
    const bad = await app.request('POST', '/admin/v1/campaigns', { actor: admin, body: {} });
    expect(bad.status).toBe(422);
    const id = await app.request('GET', '/admin/v1/campaigns/not-an-id', { actor: admin });
    expect(id.status).toBe(404);
    const empty = await app.request('POST', `/seller/v1/campaigns/${ID}/entries`, {
      actor: seller,
      audience: STOREFRONT_AUDIENCE,
      body: { entries: [] },
    });
    expect(empty.status).toBe(422);
  });
});

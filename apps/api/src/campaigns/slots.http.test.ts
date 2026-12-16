import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Permission,
  Role,
  ROLE_PERMISSIONS,
  type Actor,
  type Permission as Perm,
} from '@shopnetic/auth';
import { StorefrontCampaignsService } from '../catalog/storefront-campaigns.service.js';
import { StorefrontSlotsService } from '../catalog/storefront-slots.service.js';
import { StorefrontController } from '../catalog/storefront.controller.js';
import { StorefrontService } from '../catalog/storefront.service.js';
import { STAFF_AUDIENCE } from '../identity/access-token.service.js';
import { StorageService } from '../storage/storage.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { AdminSlotsController } from './slots.controller.js';
import { SlotsService } from './slots.service.js';

const staff = (role: Role, permissions: readonly Perm[]): Actor => ({
  accountId: randomUUID(),
  plane: 'staff',
  grants: [{ role, scopeType: 'global', scopeId: null, permissions: [...permissions] }],
});
const admin = staff(Role.ADMIN, [Permission.CAMPAIGN_MANAGE]);
const service = staff(Role.SERVICE_ADMIN, ROLE_PERMISSIONS.SERVICE_ADMIN);

const id = randomUUID();
const BASE = '/admin/v1/slots';
const body = {
  slot: 'home_hero',
  targetKind: 'url',
  targetUrl: '/c/mugs',
  title: { en: 'Mugs' },
  imageKey: 'slot/a/x.png',
  startsAt: '2027-01-01T00:00:00.000Z',
};
const version = { expectedUpdatedAt: '2027-01-01T00:00:00.000Z' };

describe('slots over HTTP (plan/49 CM-T50)', () => {
  let app: HttpApp;
  const slots = {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    order: vi.fn(),
    endNow: vi.fn(),
    remove: vi.fn(),
  };
  const storage = { createSlotImageUploadUrl: vi.fn() };
  const storefront = { getHomeSlots: vi.fn(), getCategoryBanner: vi.fn(), getFeatured: vi.fn() };

  beforeAll(async () => {
    app = await startHttpApp([
      {
        controller: AdminSlotsController,
        deps: [
          { token: SlotsService, value: slots },
          { token: StorageService, value: storage },
        ],
      },
      {
        controller: StorefrontController,
        deps: [
          { token: StorefrontService, value: {} },
          { token: StorefrontCampaignsService, value: {} },
          { token: StorefrontSlotsService, value: storefront },
        ],
      },
    ]);
  });
  afterAll(() => app.close());
  beforeEach(() => {
    for (const fn of [
      ...Object.values(slots),
      ...Object.values(storage),
      ...Object.values(storefront),
    ]) {
      fn.mockReset().mockResolvedValue(null);
    }
  });

  const calls: [string, string, unknown?][] = [
    ['GET', `${BASE}?slot=home_hero`],
    ['POST', BASE, body],
    ['PUT', `${BASE}/${id}`, { ...body, ...version }],
    ['PUT', `${BASE}/order`, { slot: 'home_hero', itemIds: [id] }],
    ['POST', `${BASE}/${id}/end-now`, version],
    ['DELETE', `${BASE}/${id}`],
    [
      'POST',
      `${BASE}/image-upload-url`,
      { slot: 'desktop', fileName: 'a.png', contentType: 'image/png', fileSizeBytes: 10 },
    ],
  ];

  it.each(calls)('%s %s needs campaign:manage', async (method, path, sent) => {
    const send = async (actor?: Actor): Promise<number> =>
      (
        await app.request(method, path, {
          ...(actor ? { actor, audience: STAFF_AUDIENCE } : {}),
          ...(sent ? { body: sent } : {}),
        })
      ).status;
    expect(await send()).toBe(401);
    expect(await send(service)).toBe(403);
    for (const fn of [...Object.values(slots), ...Object.values(storage)]) {
      expect(fn).not.toHaveBeenCalled();
    }
    expect([200, 201]).toContain(await send(admin));
  });

  it('refuses a body that breaks the rules before it reaches the service', async () => {
    const options = { actor: admin, audience: STAFF_AUDIENCE };
    for (const bad of [
      { ...body, targetUrl: '//evil.com' },
      { ...body, imageKey: null },
    ]) {
      expect((await app.request('POST', BASE, { ...options, body: bad })).status).toBe(422);
    }
    const order = { slot: 'category_banner', itemIds: [id] };
    expect((await app.request('PUT', `${BASE}/order`, { ...options, body: order })).status).toBe(
      422,
    );
    expect((await app.request('DELETE', `${BASE}/nope`, options)).status).toBe(404);
    expect(slots.create).not.toHaveBeenCalled();
  });

  it('answers the public slots without sign-in', async () => {
    storefront.getHomeSlots.mockResolvedValue({ hero: [], rails: [] });
    const home = await app.request('GET', '/catalog/v1/slots/home');
    expect(home).toMatchObject({ status: 200, body: { data: { hero: [], rails: [] } } });
    const banner = await app.request('GET', '/catalog/v1/slots/category/mugs');
    expect(banner).toMatchObject({ status: 200, body: { data: null } });
    await app.request('GET', '/catalog/v1/slots/featured?q=mug&category=mugs');
    expect(storefront.getFeatured).toHaveBeenCalledWith({ q: 'mug', category: 'mugs' });
  });
});

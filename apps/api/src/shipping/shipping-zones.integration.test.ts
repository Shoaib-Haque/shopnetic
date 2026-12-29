import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Role, ROLE_PERMISSIONS, type Actor } from '@shopnetic/auth';
import type { CreateShippingZoneRequest, ShippingZoneView } from '@shopnetic/contracts';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { setActor } from '../auth/actor-request.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RATE_LIMIT_KEY } from '../common/rate-limit.decorator.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ShippingPriceService } from './shipping-price.service.js';
import { ShippingZonesController } from './shipping-zones.controller.js';
import { ShippingZonesService } from './shipping-zones.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

const actorWithRole = (role: Role, accountId: string): Actor => ({
  accountId,
  plane: role === Role.BUYER || role === Role.SELLER ? 'marketplace' : 'staff',
  grants: [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
});
const caught = (p: Promise<unknown>): Promise<unknown> => p.catch((e: unknown) => e);

describe.skipIf(!hasDb)('Shipping zones (integration)', () => {
  let prisma: PrismaClient;
  let zones: ShippingZonesService;
  let prices: ShippingPriceService;
  let admin: Actor;
  let staffId = '';
  let saved: Awaited<ReturnType<PrismaClient['platformShipping']['findUniqueOrThrow']>> | undefined;
  const created: string[] = [];

  const body = (patch: Partial<CreateShippingZoneRequest> = {}): CreateShippingZoneRequest => ({
    name: 'Mountain',
    states: ['WY'],
    zipPrefixes: [],
    delivers: true,
    baseFeeMinor: 1299,
    baseWeightG: 2000,
    extraKgMinor: 250,
    freeOverMinor: null,
    daysMin: 3,
    daysMax: 7,
    ...patch,
  });
  const create = async (
    patch: Partial<CreateShippingZoneRequest> = {},
  ): Promise<ShippingZoneView> => {
    const zone = await zones.create(body(patch), admin, {});
    created.push(zone.id);
    return zone;
  };
  const audits = (targetId: string) =>
    prisma.auditEvent.findMany({
      where: { targetId, actorAccountId: staffId },
      orderBy: { createdAt: 'asc' },
    });

  beforeAll(async () => {
    prisma = getPrismaClient();
    const px = prisma as PrismaService;
    zones = new ShippingZonesService(px, new AuditService(px));
    prices = new ShippingPriceService(px);
    const staff = await prisma.account.create({
      data: { email: `itest-zones-${randomUUID()}@shopnetic.test`, plane: 'staff' },
    });
    staffId = staff.id;
    admin = actorWithRole(Role.ADMIN, staffId);
    saved = await prisma.platformShipping.findUniqueOrThrow({ where: { id: 1 } });
  });
  afterEach(async () => {
    await prisma.shippingZone.deleteMany({ where: { id: { in: created.splice(0) } } });
  });
  // Audit rows are append-only and reference the account, so the account stays (as in other specs).
  afterAll(async () => {
    if (saved) await prisma.platformShipping.update({ where: { id: 1 }, data: saved });
  });

  it('creates, changes, deletes and restores a zone, each with an audit row', async () => {
    const zone = await create();
    expect(zone).toMatchObject({ ...body(), isRest: false, way: 'own_staff' });
    expect(zone.updatedBy?.id).toBe(staffId);

    const changed = await zones.update(
      zone.id,
      { ...body({ name: 'Far west', states: ['WY', 'MT'] }), expectedUpdatedAt: zone.updatedAt },
      admin,
      {},
    );
    expect(changed).toMatchObject({ name: 'Far west', states: ['WY', 'MT'] });

    await zones.archive(zone.id, admin, {});
    expect((await zones.getAll()).zones.map((z) => z.id)).not.toContain(zone.id);
    await expect(zones.archive(zone.id, admin, {})).rejects.toMatchObject({ code: 'NOT_FOUND' });

    await zones.restore(zone.id, admin, {});
    expect((await zones.getAll()).zones.map((z) => z.id)).toContain(zone.id);
    expect((await audits(zone.id)).map((a) => a.action)).toEqual([
      'shipping.zone_created',
      'shipping.zone_updated',
      'shipping.zone_archived',
      'shipping.zone_restored',
    ]);
  });

  it('no change without its audit row: zones and settings (RV-62)', async () => {
    const zone = await create();
    const record = vi.spyOn(AuditService.prototype, 'record');
    record.mockRejectedValue(new Error('audit is away'));
    const settings = await prisma.platformShipping.findUniqueOrThrow({ where: { id: 1 } });
    try {
      const { updatedAt: expectedUpdatedAt } = zone;
      const edit = { ...body({ name: 'Other' }), expectedUpdatedAt };
      await expect(zones.update(zone.id, edit, admin, {})).rejects.toThrow('audit is away');
      await expect(zones.archive(zone.id, admin, {})).rejects.toThrow('audit is away');
      await expect(create({ states: ['MT'] })).rejects.toThrow('audit is away');
      await expect(
        zones.updateSettings(
          {
            returnPickupMinor: Number(settings.flatRateMinor) + 100,
            defaultWeightG: settings.defaultWeightG,
            expectedUpdatedAt: settings.updatedAt.toISOString(),
          },
          admin,
          {},
        ),
      ).rejects.toThrow('audit is away');
    } finally {
      record.mockRestore();
    }
    expect(await prisma.shippingZone.findUniqueOrThrow({ where: { id: zone.id } })).toMatchObject({
      name: 'Mountain',
      archivedAt: null,
    });
    expect(await prisma.shippingZone.count({ where: { states: { has: 'MT' } } })).toBe(0);
    expect(await prisma.platformShipping.findUniqueOrThrow({ where: { id: 1 } })).toEqual(settings);
  });

  it('refuses an area of another live zone and names both', async () => {
    const west = await create({ name: 'West', states: ['WY', 'MT'], zipPrefixes: ['820'] });
    const err = await caught(zones.create(body({ zipPrefixes: ['820', '821'] }), admin, {}));
    expect(err).toMatchObject({
      code: 'ZONE_AREA_TAKEN',
      status: 409,
      fields: [
        { field: 'WY', rule: 'taken', message: 'West' },
        { field: '820', rule: 'taken', message: 'West' },
      ],
    });
    // A longer ZIP beginning is another area: the longest one wins (SH-P2).
    await create({ name: 'Cheyenne', states: [], zipPrefixes: ['82001'] });

    const other = await create({ name: 'Other', states: ['ID'] });
    await expect(
      zones.update(
        other.id,
        { ...body({ states: ['MT'] }), expectedUpdatedAt: other.updatedAt },
        admin,
        {},
      ),
    ).rejects.toMatchObject({ code: 'ZONE_AREA_TAKEN' });

    // A deleted zone frees its areas, and cannot come back once they are taken.
    await zones.archive(west.id, admin, {});
    await create({ name: 'New west', states: ['WY'] });
    await expect(zones.restore(west.id, admin, {})).rejects.toMatchObject({
      code: 'ZONE_AREA_TAKEN',
    });
  });

  it('two admins taking the same state at once: one wins', async () => {
    const results = await Promise.all(
      ['A', 'B', 'C', 'D'].map((name) => caught(create({ name, states: ['VT'] }))),
    );
    expect(results.filter((r) => r instanceof Error)).toHaveLength(3);
    expect(
      await prisma.shippingZone.count({ where: { states: { has: 'VT' }, archivedAt: null } }),
    ).toBe(1);
  });

  it('refuses a stale save and changes nothing', async () => {
    const zone = await create();
    await zones.update(
      zone.id,
      { ...body({ name: 'First' }), expectedUpdatedAt: zone.updatedAt },
      admin,
      {},
    );
    await expect(
      zones.update(
        zone.id,
        { ...body({ name: 'Second' }), expectedUpdatedAt: zone.updatedAt },
        admin,
        {},
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
    expect((await prisma.shippingZone.findUniqueOrThrow({ where: { id: zone.id } })).name).toBe(
      'First',
    );
  });

  it('the rest zone is last, stays, and never gets an area; other zones keep one', async () => {
    const zone = await create();
    const all = (await zones.getAll()).zones;
    const rest = all.at(-1);
    expect(rest?.isRest).toBe(true);
    if (!rest) return;
    await expect(zones.archive(rest.id, admin, {})).rejects.toMatchObject({ status: 409 });
    await expect(
      zones.update(rest.id, { ...body(), expectedUpdatedAt: rest.updatedAt }, admin, {}),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      zones.update(
        zone.id,
        { ...body({ states: [] }), expectedUpdatedAt: zone.updatedAt },
        admin,
        {},
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('settings: saves the return price and default weight, refuses a stale save, skips a no-op', async () => {
    const { settings } = await zones.getAll();
    const next = {
      returnPickupMinor: settings.returnPickupMinor + 100,
      defaultWeightG: 750,
      expectedUpdatedAt: settings.updatedAt,
    };
    const after = await zones.updateSettings(next, admin, {});
    expect(after).toMatchObject({
      returnPickupMinor: next.returnPickupMinor,
      defaultWeightG: 750,
      updatedBy: { id: staffId },
    });
    expect((await prices.getPrice()).flatRateMinor).toBe(BigInt(next.returnPickupMinor));
    await expect(zones.updateSettings(next, admin, {})).rejects.toMatchObject({ code: 'CONFLICT' });
    const count = (await audits('1')).length;
    await zones.updateSettings({ ...next, expectedUpdatedAt: after.updatedAt }, admin, {});
    expect(await audits('1')).toHaveLength(count);
  });

  it('a quote uses live zones, variant weights and the default weight', async () => {
    const zone = await create({ zipPrefixes: ['820'] });
    const { settings } = await zones.getAll();
    const heavy = await prisma.variant.findFirst({ where: { weightG: { gt: 0 } } });
    const lines = [
      { sellerId: 'a', variantId: randomUUID(), qty: 3 },
      ...(heavy ? [{ sellerId: 'b', variantId: heavy.id, qty: 2 }] : []),
    ];
    const address = { state: 'WY', postalCode: '82001' };
    const quote = await prices.quote(address, lines);
    expect(quote.zone.id).toBe(zone.id);
    expect(quote.weightG('a')).toBe(3 * settings.defaultWeightG);
    if (heavy?.weightG) expect(quote.weightG('b')).toBe(2 * heavy.weightG);
    await zones.archive(zone.id, admin, {});
    expect((await prices.quote(address, lines)).zone.isRest).toBe(true);
  });

  it('estimates only for a buyer with a default address', async () => {
    const buyer = await prisma.account.create({
      data: { email: `itest-zones-${randomUUID()}@shopnetic.test`, plane: 'marketplace' },
    });
    const zone = await create({ delivers: false });
    expect(await prices.estimateForBuyer(buyer.id)).toBeNull();
    const address = await prisma.address.create({
      data: {
        accountId: buyer.id,
        fullName: 'Test Buyer',
        line1: '1 Main St',
        city: 'Cheyenne',
        state: 'WY',
        postalCode: '82001',
        isDefault: true,
      },
    });
    expect(await prices.estimateForBuyer(buyer.id)).toEqual({
      delivers: false,
      daysMin: zone.daysMin,
      daysMax: zone.daysMax,
    });
    await prisma.address.update({ where: { id: address.id }, data: { isDefault: false } });
    expect(await prices.estimateForBuyer(buyer.id)).toBeNull();
    await prisma.address.deleteMany({ where: { accountId: buyer.id } });
    await prisma.account.delete({ where: { id: buyer.id } });
  });

  describe('access', () => {
    const guard = new PermissionGuard(new Reflector());
    const methods = ['get', 'create', 'update', 'archive', 'restore', 'updateSettings'] as const;
    const run = (method: (typeof methods)[number], role: Role): boolean => {
      const req = {} as object as Request;
      setActor(req, actorWithRole(role, staffId));
      const ctx = {
        switchToHttp: () => ({ getRequest: () => req }),
        getHandler: () => ShippingZonesController.prototype[method],
        getClass: () => ShippingZonesController,
      } as object as ExecutionContext;
      return guard.canActivate(ctx);
    };

    it.each(methods)('%s: admins only, writes are rate limited', (method) => {
      for (const role of [Role.ADMIN, Role.SUPER_ADMIN]) expect(run(method, role)).toBe(true);
      for (const role of [Role.SERVICE_ADMIN, Role.SELLER, Role.BUYER]) {
        expect(() => run(method, role)).toThrowError(expect.objectContaining({ status: 403 }));
      }
      const limit: unknown = Reflect.getMetadata(
        RATE_LIMIT_KEY,
        ShippingZonesController.prototype[method],
      );
      expect(limit === undefined).toBe(method === 'get');
    });
  });
});

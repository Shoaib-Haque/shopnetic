import 'reflect-metadata';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Permission, Role, ROLE_PERMISSIONS, type Actor } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { setActor } from '../auth/actor-request.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { AppError } from '../common/app-error.js';
import { RATE_LIMIT_KEY } from '../common/rate-limit.decorator.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ShippingPriceController } from './shipping-price.controller.js';
import { ShippingPriceService } from './shipping-price.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

const actorWithRole = (role: Role, accountId: string): Actor => ({
  accountId,
  plane: role === Role.BUYER || role === Role.SELLER ? 'marketplace' : 'staff',
  grants: [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
});

describe.skipIf(!hasDb)('Platform shipping price (integration)', () => {
  let prisma: PrismaClient;
  let service: ShippingPriceService;
  let staffId: string;
  let admin: Actor;
  let saved: Awaited<ReturnType<PrismaClient['platformShipping']['findUniqueOrThrow']>> | undefined;
  const email = `itest-shipping-${Date.now()}@shopnetic.test`;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const px = prisma as PrismaService;
    service = new ShippingPriceService(px, new AuditService(px));
    const staff = await prisma.account.create({ data: { email, plane: 'staff' } });
    staffId = staff.id;
    admin = actorWithRole(Role.ADMIN, staffId);
    saved = await prisma.platformShipping.findUniqueOrThrow({ where: { id: 1 } });
  });

  // Audit rows are append-only and reference the account, so the account stays (as in other specs).
  afterAll(async () => {
    if (saved) await prisma.platformShipping.update({ where: { id: 1 }, data: saved });
  });

  beforeEach(async () => {
    await prisma.platformShipping.update({
      where: { id: 1 },
      data: { flatRateMinor: 499n, freeOverMinor: 5000n, updatedBy: null },
    });
  });

  const audits = () =>
    prisma.auditEvent.findMany({
      where: { actorAccountId: staffId, action: 'orders.shipping_price_updated' },
      orderBy: { createdAt: 'desc' },
    });

  it('reads the price with no editor before the first change', async () => {
    expect(await service.getPrice()).toEqual({ flatRateMinor: 499n, freeOverMinor: 5000n });
    expect(await service.getView()).toMatchObject({
      flatRateMinor: 499,
      freeOverMinor: 5000,
      currency: 'USD',
      updatedBy: null,
    });
  });

  it('saves a change, records who did it, and writes one audit row with before and after', async () => {
    const before = await service.getView();
    const count = (await audits()).length;
    const view = await service.update(
      { flatRateMinor: 599, freeOverMinor: null, expectedUpdatedAt: before.updatedAt },
      admin,
      { correlationId: 'cor-ship' },
    );
    expect(view).toMatchObject({
      flatRateMinor: 599,
      freeOverMinor: null,
      updatedBy: { id: staffId, email },
    });
    expect(view.updatedAt).not.toBe(before.updatedAt);

    const rows = await audits();
    expect(rows).toHaveLength(count + 1);
    expect(rows[0]).toMatchObject({
      targetType: 'platform_shipping',
      targetId: '1',
      correlationId: 'cor-ship',
      before: { flatRateMinor: 499, freeOverMinor: 5000 },
      after: { flatRateMinor: 599, freeOverMinor: null },
    });
  });

  it('accepts the row as the migration wrote it (microsecond timestamp)', async () => {
    await prisma.$executeRaw`UPDATE orders.platform_shipping SET updated_at = '2026-11-24 11:53:25.158767+00'`;
    const before = await service.getView();
    const view = await service.update(
      { flatRateMinor: 1, freeOverMinor: 5000, expectedUpdatedAt: before.updatedAt },
      admin,
      {},
    );
    expect(view.flatRateMinor).toBe(1);
  });

  it('refuses a stale save with 409 and changes nothing', async () => {
    const err = await service
      .update(
        { flatRateMinor: 1, freeOverMinor: 1, expectedUpdatedAt: '2020-01-01T00:00:00.000Z' },
        admin,
        {},
      )
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: 'CONFLICT', status: 409 });
    expect((await service.getPrice()).flatRateMinor).toBe(499n);
  });

  it('makes a save wait for one in progress, then refuses it as stale', async () => {
    const { updatedAt } = await service.getView();
    let second: Promise<unknown> = Promise.resolve();
    await prisma.$transaction(async (tx) => {
      await tx.platformShipping.update({ where: { id: 1 }, data: { flatRateMinor: 300n } });
      second = service
        .update(
          { flatRateMinor: 200, freeOverMinor: 5000, expectedUpdatedAt: updatedAt },
          admin,
          {},
        )
        .catch((e: unknown) => e);
      // Long enough for the second save to reach the locked row before this one commits.
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(await second).toMatchObject({ code: 'CONFLICT', status: 409 });
    expect((await service.getPrice()).flatRateMinor).toBe(300n);
  });

  it('writes nothing when the price is unchanged', async () => {
    const before = await service.getView();
    const count = (await audits()).length;
    const view = await service.update(
      { flatRateMinor: 499, freeOverMinor: 5000, expectedUpdatedAt: before.updatedAt },
      admin,
      {},
    );
    expect(view).toEqual(before);
    expect(await audits()).toHaveLength(count);
  });

  describe('access', () => {
    const guard = new PermissionGuard(new Reflector());
    const run = (method: 'get' | 'update', role: Role): boolean => {
      const req = {} as object as Request;
      setActor(req, actorWithRole(role, staffId));
      const ctx = {
        switchToHttp: () => ({ getRequest: () => req }),
        getHandler: () => ShippingPriceController.prototype[method],
        getClass: () => ShippingPriceController,
      } as object as ExecutionContext;
      return guard.canActivate(ctx);
    };

    for (const method of ['get', 'update'] as const) {
      it.each([Role.ADMIN, Role.SUPER_ADMIN])(`${method}: %s may`, (role) => {
        expect(run(method, role)).toBe(true);
      });
      it.each([Role.SERVICE_ADMIN, Role.SELLER, Role.BUYER])(`${method}: %s gets 403`, (role) => {
        expect(() => run(method, role)).toThrowError(
          expect.objectContaining({
            code: 'FORBIDDEN',
            status: 403,
            message: expect.stringContaining(Permission.SHIPPING_MANAGE),
          }),
        );
      });
    }

    it('limits how often PUT can be called', () => {
      expect(
        Reflect.getMetadata(RATE_LIMIT_KEY, ShippingPriceController.prototype.update),
      ).toMatchObject({ name: 'admin:shipping-price' });
    });
  });
});

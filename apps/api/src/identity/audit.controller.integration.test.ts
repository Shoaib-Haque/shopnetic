import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import type { ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import { anonymizedEmail, RESOLVABLE_AUDIT_TARGET_TYPES } from '@shopnetic/contracts';
import type { ApiEnv } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { ActorService } from './actor.service.js';
import { JwksService } from '../crypto/jwks.service.js';
import { AccessTokenService, STAFF_AUDIENCE } from './access-token.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { GUARDED_AUDIT_TARGET_TYPES } from './audit-target-names.js';
import {
  AuditController,
  RESOLVED_AUDIT_TARGET_HANDLERS,
  type RawAuditEvent,
} from './audit.controller.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

function actorWith(accountId: string, permissions: Permission[]): Actor {
  return {
    accountId,
    plane: 'staff',
    grants: [{ role: 'itest-role', scopeType: 'global', scopeId: null, permissions }],
  };
}

const env = {
  NODE_ENV: 'test',
  JWT_ISSUER: 'https://shopnetic.test',
  JWT_ACCESS_TTL_SECONDS: 900,
} as ApiEnv;

function contextWithBearer(token: string): ExecutionContext {
  const req = { headers: { authorization: `Bearer ${token}` } } as object as Request;
  // Minimal ExecutionContext stand-in — only the member the two guards touch.
  const mock = { switchToHttp: () => ({ getRequest: () => req }) };
  return mock as object as ExecutionContext;
}

describe.skipIf(!hasDb)('AuditController (integration)', () => {
  let prisma: PrismaClient;
  let controller: AuditController;
  let audit: AuditService;
  let actorId: string;
  let superAdmin: Actor;
  let serviceAdmin: Actor;
  let staffToken = '';
  let jwks: JwksService;
  const stamp = Date.now();
  const actorEmail = `itest-audit-actor-${stamp}@shopnetic.test`;
  const req = { headers: { 'x-request-id': 'itest-req-id' } } as object as Request;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const px = prisma as PrismaService;
    audit = new AuditService(px);
    controller = new AuditController(px);

    const actor = await prisma.account.create({
      data: { email: actorEmail, plane: 'staff', status: 'active', emailVerifiedAt: new Date() },
    });
    actorId = actor.id;
    superAdmin = actorWith(actorId, [Permission.AUDITLOG_READ, Permission.AUDITLOG_READ_FULL]);
    serviceAdmin = actorWith(actorId, [Permission.AUDITLOG_READ]);

    // Shared across the whole describe block: with no JWT_PRIVATE_KEY/PUBLIC_KEY
    // configured, JwksService generates a fresh ephemeral keypair per instance —
    // a token minted here would fail verification against a *different*
    // instance's key, so the guard test below reuses this exact one.
    jwks = new JwksService(env);
    await jwks.onModuleInit();
    const accessTokens = new AccessTokenService(env, jwks);
    const { accessToken } = await accessTokens.issue(actorId, 'itest-session', STAFF_AUDIENCE);
    staffToken = accessToken;
  });

  afterAll(async () => {
    await prisma.auditEvent.deleteMany({ where: { actorAccountId: actorId } });
    await prisma.account.delete({ where: { id: actorId } });
  });

  it('lists events newest-first with the actor email resolved and before/after preserved', async () => {
    await audit.record({
      actorAccountId: actorId,
      action: 'itest.audit_probe',
      targetType: 'account',
      targetId: actorId,
      before: { status: 'locked' },
      after: { status: 'active' },
    });

    const res = await controller.list(req, superAdmin, undefined, '5');
    const row = res.data.find((e) => e.action === 'itest.audit_probe');

    expect(row).toBeDefined();
    expect(row?.actorEmail).toBe(actorEmail);
    expect(row?.before).toEqual({ status: 'locked' });
    expect(row?.after).toEqual({ status: 'active' });
    expect(res.meta.requestId).toBe('itest-req-id');
    expect(res.meta.names?.[actorId]).toBe(actorEmail);
  });

  it('resolves entity names in meta.names for targetId and nested foreign-key UUIDs', async () => {
    const brand = await prisma.brand.create({
      data: { name: `Brand-${stamp}`, slug: `brand-${stamp}` },
    });
    try {
      await audit.record({
        actorAccountId: actorId,
        action: 'catalog.product_updated',
        targetType: 'brand',
        targetId: brand.id,
        before: { brandId: brand.id, ownerId: actorId },
        after: { brandId: brand.id, ownerId: actorId },
      });

      const res = await controller.list(req, superAdmin, undefined, '5');
      expect(res.meta.names).toBeDefined();
      expect(res.meta.names?.[brand.id]).toBe(`Brand-${stamp}`);
      expect(res.meta.names?.[actorId]).toBe(actorEmail);
    } finally {
      await prisma.brand.delete({ where: { id: brand.id } });
    }
  });

  it('resolves catalog entity names (variant, media_asset, category_option composite) in meta.names', async () => {
    const category = await prisma.category.create({
      data: { nameI18n: { en: `Cat-${stamp}` }, slug: `cat-${stamp}` },
    });
    await prisma.$executeRawUnsafe(
      `UPDATE catalog.category SET path = $1::ltree WHERE id = $2::uuid`,
      category.id.replace(/-/g, ''),
      category.id,
    );
    const optionType = await prisma.optionType.create({
      data: { nameI18n: { en: `Color-${stamp}` }, code: `code_${stamp}` },
    });
    const product = await prisma.product.create({
      data: {
        categoryId: category.id,
        titleI18n: { en: `Product-${stamp}` },
        slug: `prod-${stamp}`,
        status: 'active',
      },
    });
    const variant = await prisma.variant.create({
      data: {
        productId: product.id,
        skuCode: `SKU-${stamp}`,
        comboSignature: `sig-${stamp}`,
      },
    });
    const variantNoSku = await prisma.variant.create({
      data: {
        productId: product.id,
        comboSignature: `sig-nosku-${stamp}`,
      },
    });
    const media = await prisma.mediaAsset.create({
      data: {
        ownerType: 'product',
        ownerId: product.id,
        kind: 'image',
        fileKey: `products/${product.id}/photo-${stamp}.jpg`,
        altI18n: { en: `Hero Image ${stamp}` },
      },
    });

    try {
      await audit.record({
        actorAccountId: actorId,
        action: 'catalog.variant_updated',
        targetType: 'variant',
        targetId: variant.id,
      });
      await audit.record({
        actorAccountId: actorId,
        action: 'catalog.variant_created',
        targetType: 'variant',
        targetId: variantNoSku.id,
      });
      await audit.record({
        actorAccountId: actorId,
        action: 'catalog.media_asset_created',
        targetType: 'media_asset',
        targetId: media.id,
      });
      await audit.record({
        actorAccountId: actorId,
        action: 'catalog.category_option_set',
        targetType: 'category_option',
        targetId: `${category.id}:${optionType.id}`,
      });

      const res = await controller.list(req, superAdmin, undefined, '5');
      expect(res.meta.names?.[variant.id]).toBe(`Product-${stamp} (SKU-${stamp})`);
      expect(res.meta.names?.[variantNoSku.id]).toBe(`Product-${stamp}`);
      expect(res.meta.names?.[media.id]).toBe(`Media: Hero Image ${stamp}`);
      expect(res.meta.names?.[`${category.id}:${optionType.id}`]).toBe(
        `Cat-${stamp} → Color-${stamp}`,
      );
    } finally {
      await prisma.mediaAsset.delete({ where: { id: media.id } });
      await prisma.variant.delete({ where: { id: variantNoSku.id } });
      await prisma.variant.delete({ where: { id: variant.id } });
      await prisma.product.delete({ where: { id: product.id } });
      await prisma.optionType.delete({ where: { id: optionType.id } });
      await prisma.category.delete({ where: { id: category.id } });
    }
  });

  it('resolves inventory entity names (warehouse, offer, stock) in meta.names', async () => {
    const sellerAccount = await prisma.account.create({
      data: {
        email: `itest-inv-seller-${stamp}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAccount.id,
        legalName: `Apex Seller ${stamp}`,
        type: 'business',
        country: 'US',
        status: 'approved',
        shop: { create: { slug: `apex-shop-${stamp}`, displayName: `Apex Shop ${stamp}` } },
      },
    });
    const warehouse = await prisma.warehouse.create({
      data: {
        sellerId: seller.id,
        name: `Apex Hub ${stamp}`,
        address: { country: 'US', street: '123 Test St', city: 'Testville', postalCode: '90001' },
      },
    });
    const category = await prisma.category.create({
      data: {
        nameI18n: { en: `Cat-Inv-${stamp}` },
        slug: `cat-inv-${stamp}`,
      },
    });
    await prisma.$executeRawUnsafe(
      `UPDATE catalog.category SET path = $1::ltree WHERE id = $2::uuid`,
      category.id.replace(/-/g, ''),
      category.id,
    );
    const product = await prisma.product.create({
      data: {
        titleI18n: { en: `Inv-Product-${stamp}` },
        slug: `inv-prod-${stamp}`,
        categoryId: category.id,
        status: 'active',
      },
    });
    const variant = await prisma.variant.create({
      data: {
        productId: product.id,
        skuCode: `INV-SKU-${stamp}`,
        status: 'active',
        comboSignature: 'inv-combo',
      },
    });
    const offer = await prisma.offer.create({
      data: {
        sellerId: seller.id,
        variantId: variant.id,
        priceMinor: 5000n,
        currency: 'USD',
        status: 'active',
      },
    });
    const stock = await prisma.stock.create({
      data: {
        offerId: offer.id,
        warehouseId: warehouse.id,
        onHand: 10,
      },
    });

    try {
      await audit.record({
        actorAccountId: actorId,
        action: 'inventory.warehouse_created',
        targetType: 'warehouse',
        targetId: `warehouse:${warehouse.id}`,
      });
      await audit.record({
        actorAccountId: actorId,
        action: 'inventory.offer_created',
        targetType: 'offer',
        targetId: offer.id,
      });
      await audit.record({
        actorAccountId: actorId,
        action: 'inventory.stock_updated',
        targetType: 'stock',
        targetId: stock.id,
      });

      const res = await controller.list(req, superAdmin, undefined, '10');
      expect(res.meta.names?.[warehouse.id]).toBe(`Apex Hub ${stamp}`);
      expect(res.meta.names?.[`warehouse:${warehouse.id}`]).toBe(`Apex Hub ${stamp}`);
      expect(res.meta.names?.[offer.id]).toContain(`Inv-Product-${stamp} (INV-SKU-${stamp})`);
      expect(res.meta.names?.[stock.id]).toContain(
        `Inv-Product-${stamp} (INV-SKU-${stamp}) @ Apex Hub ${stamp}`,
      );
    } finally {
      await prisma.stock.delete({ where: { id: stock.id } });
      await prisma.offer.delete({ where: { id: offer.id } });
      await prisma.variant.delete({ where: { id: variant.id } });
      await prisma.product.delete({ where: { id: product.id } });
      await prisma.category.delete({ where: { id: category.id } });
      await prisma.warehouse.delete({ where: { id: warehouse.id } });
      await prisma.shop.delete({ where: { sellerId: seller.id } });
      await prisma.seller.delete({ where: { id: seller.id } });
      await prisma.account.delete({ where: { id: sellerAccount.id } });
    }
  });

  it('paginates with a cursor — the second page never repeats the first', async () => {
    for (let i = 0; i < 3; i++) {
      await audit.record({ actorAccountId: actorId, action: `itest.audit_page_${i}` });
    }

    const first = await controller.list(req, superAdmin, undefined, '2');
    expect(first.data).toHaveLength(2);
    expect(first.meta.nextCursor).toBeDefined();

    const second = await controller.list(req, superAdmin, first.meta.nextCursor, '2');
    const firstIds = new Set(first.data.map((e) => e.id));
    expect(second.data.some((e) => firstIds.has(e.id))).toBe(false);
  });

  // Regression for "clicking Audit log signs the viewer out": a real admin
  // Bearer token must pass `StaffAuthGuard` (what the controller is actually
  // wired to) and must NOT pass the generic `AuthGuard` (storefront audience
  // only) — that mismatch is exactly the bug. A test that instantiates
  // `AuditController` directly and calls `.list()`, like the two above,
  // bypasses the guard pipeline entirely and can't catch this.
  it('a real admin token passes StaffAuthGuard but not the generic AuthGuard', async () => {
    const px = prisma as PrismaService;
    const actors = new ActorService(px);
    const staffGuard = new StaffAuthGuard(jwks, actors);
    const authGuard = new AuthGuard(jwks, actors);

    await expect(staffGuard.canActivate(contextWithBearer(staffToken))).resolves.toBe(true);
    await expect(authGuard.canActivate(contextWithBearer(staffToken))).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
  });

  it('is wired to StaffAuthGuard, not the generic AuthGuard', () => {
    const guards = (Reflect.getMetadata('__guards__', AuditController) ?? []) as unknown[];
    expect(guards).toContain(StaffAuthGuard);
    expect(guards).not.toContain(AuthGuard);
  });

  describe('filters', () => {
    it('domain narrows to that action prefix only', async () => {
      await audit.record({ actorAccountId: actorId, action: 'catalog.itest_domain_probe' });
      await audit.record({ actorAccountId: actorId, action: 'identity.itest_domain_probe' });
      await audit.record({ actorAccountId: actorId, action: 'orders.itest_domain_probe' });

      const catalogOnly = await controller.list(
        req,
        superAdmin,
        undefined,
        '50',
        undefined,
        'catalog',
      );
      const actions = catalogOnly.data.map((e) => e.action);
      expect(actions).toContain('catalog.itest_domain_probe');
      expect(actions).not.toContain('identity.itest_domain_probe');
      expect(actions).not.toContain('orders.itest_domain_probe');

      const identityOnly = await controller.list(
        req,
        superAdmin,
        undefined,
        '50',
        undefined,
        'identity',
      );
      const identityActions = identityOnly.data.map((e) => e.action);
      expect(identityActions).toContain('identity.itest_domain_probe');
      expect(identityActions).not.toContain('catalog.itest_domain_probe');
      expect(identityActions).not.toContain('orders.itest_domain_probe');

      const ordersOnly = await controller.list(
        req,
        superAdmin,
        undefined,
        '50',
        undefined,
        'orders',
      );
      const ordersActions = ordersOnly.data.map((e) => e.action);
      expect(ordersActions).toContain('orders.itest_domain_probe');
      expect(ordersActions).not.toContain('catalog.itest_domain_probe');
      expect(ordersActions).not.toContain('identity.itest_domain_probe');
    });

    it('targetType narrows to an exact match', async () => {
      await audit.record({
        actorAccountId: actorId,
        action: 'itest.audit_target_probe',
        targetType: 'itest_widget_a',
        targetId: 'w-a',
      });
      await audit.record({
        actorAccountId: actorId,
        action: 'itest.audit_target_probe',
        targetType: 'itest_widget_b',
        targetId: 'w-b',
      });

      const res = await controller.list(
        req,
        superAdmin,
        undefined,
        '50',
        undefined,
        undefined,
        'itest_widget_a',
      );
      const targets = res.data.map((e) => e.targetType);
      expect(targets).toContain('itest_widget_a');
      expect(targets).not.toContain('itest_widget_b');
    });

    it('targetId narrows to an exact match', async () => {
      await audit.record({
        actorAccountId: actorId,
        action: 'itest.audit_target_id_probe',
        targetType: 'seller',
        targetId: 'sel-target-x',
      });
      await audit.record({
        actorAccountId: actorId,
        action: 'itest.audit_target_id_probe',
        targetType: 'seller',
        targetId: 'sel-target-y',
      });

      const res = await controller.list(
        req,
        superAdmin,
        undefined,
        '50',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        'sel-target-x',
      );
      const targetIds = res.data.map((e) => e.targetId);
      expect(targetIds).toContain('sel-target-x');
      expect(targetIds).not.toContain('sel-target-y');
    });

    it('"from" excludes rows before it', async () => {
      const px = prisma as PrismaService;
      const oldRow = await px.auditEvent.create({
        data: {
          actorAccountId: actorId,
          action: 'itest.audit_date_probe_old',
          createdAt: new Date('2020-01-01T00:00:00.000Z'),
        },
      });
      const recentRow = await px.auditEvent.create({
        data: {
          actorAccountId: actorId,
          action: 'itest.audit_date_probe_recent',
          createdAt: new Date(),
        },
      });

      const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 10);
      const res = await controller.list(
        req,
        superAdmin,
        undefined,
        '50',
        undefined,
        undefined,
        undefined,
        yesterday,
      );
      const actions = res.data.map((e) => e.action);
      expect(actions).toContain('itest.audit_date_probe_recent');
      expect(actions).not.toContain('itest.audit_date_probe_old');

      await px.auditEvent.deleteMany({ where: { id: { in: [oldRow.id, recentRow.id] } } });
    });

    it('"to" is inclusive of its whole day, not cut off at that day\'s own midnight', async () => {
      const px = prisma as PrismaService;
      // a timestamp deliberately *after* today's UTC midnight — a naive
      // `created_at <= parsedToDate` (parsed to 00:00 UTC) would wrongly
      // exclude this, even though it falls on the day the caller picked.
      const lateToday = new Date();
      lateToday.setUTCHours(23, 59, 0, 0);
      const row = await px.auditEvent.create({
        data: {
          actorAccountId: actorId,
          action: 'itest.audit_to_inclusive_probe',
          createdAt: lateToday,
        },
      });

      const today = new Date().toISOString().slice(0, 10);
      const res = await controller.list(
        req,
        superAdmin,
        undefined,
        '50',
        undefined,
        undefined,
        undefined,
        undefined,
        today,
      );
      expect(res.data.map((e) => e.action)).toContain('itest.audit_to_inclusive_probe');

      await px.auditEvent.deleteMany({ where: { id: row.id } });
    });

    it('free text matches actor email, targetId, action, and reason — OR across typed words', async () => {
      const searchEmail = `itest-search-${stamp}@shopnetic.test`;
      const searchActor = await prisma.account.create({
        data: { email: searchEmail, plane: 'staff', status: 'active', emailVerifiedAt: new Date() },
      });
      await audit.record({
        actorAccountId: searchActor.id,
        action: 'itest.audit_search_probe',
        targetType: 'account',
        targetId: 'unrelated-target',
      });
      await audit.record({
        actorAccountId: actorId,
        action: 'itest.audit_search_probe_reason',
        reason: 'a very particular reason phrase',
      });

      const byActorFragment = await controller.list(
        req,
        superAdmin,
        undefined,
        '50',
        'itest-search',
      );
      expect(byActorFragment.data.map((e) => e.actorAccountId)).toContain(searchActor.id);

      const byReason = await controller.list(req, superAdmin, undefined, '50', 'particular');
      expect(byReason.data.map((e) => e.action)).toContain('itest.audit_search_probe_reason');

      // OR, not AND: one query, two unrelated words — both rows come back
      const combined = await controller.list(
        req,
        superAdmin,
        undefined,
        '50',
        'itest-search particular',
      );
      const combinedActions = combined.data.map((e) => e.action);
      expect(combinedActions).toContain('itest.audit_search_probe');
      expect(combinedActions).toContain('itest.audit_search_probe_reason');

      await prisma.auditEvent.deleteMany({ where: { actorAccountId: searchActor.id } });
      await prisma.account.delete({ where: { id: searchActor.id } });
    });

    it('q ranks by matched-token count — "FX 47" style query puts the fuller match first', async () => {
      const marker = `rank${stamp}`;
      await audit.record({
        actorAccountId: actorId,
        action: 'itest.audit_rank_full',
        reason: `${marker} forty-seven targetmatch`,
      });
      await audit.record({
        actorAccountId: actorId,
        action: 'itest.audit_rank_partial',
        reason: `${marker} something else`,
      });

      const res = await controller.list(req, superAdmin, undefined, '50', `${marker} targetmatch`);
      const actions = res.data.map((e) => e.action);
      // matches marker + targetmatch (2 tokens) — ranks ahead of `..._partial`, which
      // only matches marker (1 token, OR semantics still includes it)
      expect(actions.indexOf('itest.audit_rank_full')).toBeLessThan(
        actions.indexOf('itest.audit_rank_partial'),
      );

      await prisma.auditEvent.deleteMany({
        where: { action: { in: ['itest.audit_rank_full', 'itest.audit_rank_partial'] } },
      });
    });

    it('free text also reaches the registration email inside `after` JSON', async () => {
      await audit.record({
        actorAccountId: null,
        action: 'identity.account_registered',
        targetType: 'account',
        targetId: 'itest-json-email-target',
        after: { email: `itest-jsonsearch-${stamp}@shopnetic.test`, plane: 'marketplace' },
      });

      const res = await controller.list(
        req,
        superAdmin,
        undefined,
        '50',
        `itest-jsonsearch-${stamp}`,
      );
      expect(res.data.map((e) => e.targetId)).toContain('itest-json-email-target');

      await prisma.auditEvent.deleteMany({ where: { targetId: 'itest-json-email-target' } });
    });

    it('pasted full UUID or >=8 hex prefix matches target_id directly and ranks first', async () => {
      const targetUuid = '01a1432c-753e-7020-a0ed-0a8f6e855bde';
      const noiseUuid = '01a1432c-7540-7d21-b1b5-a19cc3622221';

      await audit.record({
        actorAccountId: actorId,
        action: 'itest.audit_target_match',
        targetType: 'brand',
        targetId: targetUuid,
        reason: 'target matching probe',
      });
      await audit.record({
        actorAccountId: null,
        action: 'itest.audit_target_noise',
        targetType: 'brand',
        targetId: noiseUuid,
        reason: 'target noise probe',
      });

      // 1. Full UUID matches target_id and ranks first
      const fullRes = await controller.list(req, superAdmin, undefined, '10', targetUuid);
      expect(fullRes.data[0]?.targetId).toBe(targetUuid);
      expect(fullRes.data[0]?.action).toBe('itest.audit_target_match');

      // 2. 8-char hex prefix matches target_id and ranks first
      const prefixRes = await controller.list(req, superAdmin, undefined, '10', '01a1432c-753e');
      expect(prefixRes.data[0]?.targetId).toBe(targetUuid);

      // 3. Single digit "1" does not match random UUIDs (target_id excluded from general text haystack)
      const digitRes = await controller.list(req, superAdmin, undefined, '50', '1');
      const matchedActions = digitRes.data.map((e) => e.action);
      // Noise UUID contains '1's throughout ('01a1432c-7540-7d21-b1b5-a19cc3622221'), but its action & reason do not
      expect(matchedActions).not.toContain('itest.audit_target_noise');

      await prisma.auditEvent.deleteMany({
        where: { action: { in: ['itest.audit_target_match', 'itest.audit_target_noise'] } },
      });
    });
  });

  describe('auditlog:read partial/full scoping (plan/03 section 4)', () => {
    it('a partial actor (no AUDITLOG_READ_FULL) never sees a staff:manage-gated action', async () => {
      await audit.record({ actorAccountId: actorId, action: 'identity.staff_role_changed' });

      const partial = await controller.list(req, serviceAdmin, undefined, '50');
      expect(partial.data.map((e) => e.action)).not.toContain('identity.staff_role_changed');

      const full = await controller.list(req, superAdmin, undefined, '50');
      expect(full.data.map((e) => e.action)).toContain('identity.staff_role_changed');
    });

    it('every staff:manage-gated action is hidden from a partial actor, not just one', async () => {
      const staffManageActions = [
        'identity.staff_invited',
        'identity.staff_invite_accepted',
        'identity.staff_role_changed',
        'identity.staff_activated',
        'identity.staff_deprovisioned',
        'identity.staff_totp_reset',
      ];
      for (const action of staffManageActions) {
        await audit.record({ actorAccountId: actorId, action });
      }

      const partial = await controller.list(req, serviceAdmin, undefined, '50');
      const partialActions = partial.data.map((e) => e.action);
      for (const action of staffManageActions) {
        expect(partialActions).not.toContain(action);
      }

      const full = await controller.list(req, superAdmin, undefined, '50');
      const fullActions = full.data.map((e) => e.action);
      for (const action of staffManageActions) {
        expect(fullActions).toContain(action);
      }
    });

    it('a partial actor still sees everything else — general security/identity and catalog events', async () => {
      await audit.record({ actorAccountId: actorId, action: 'identity.staff_login_failed' });
      await audit.record({ actorAccountId: actorId, action: 'identity.token_reuse_detected' });
      await audit.record({
        actorAccountId: actorId,
        action: 'catalog.itest_partial_visible_probe',
      });

      const partial = await controller.list(req, serviceAdmin, undefined, '50');
      const partialActions = partial.data.map((e) => e.action);
      expect(partialActions).toContain('identity.staff_login_failed');
      expect(partialActions).toContain('identity.token_reuse_detected');
      expect(partialActions).toContain('catalog.itest_partial_visible_probe');
    });

    it('the domain/targetType/date/search filters still compose correctly for a partial actor', async () => {
      await audit.record({
        actorAccountId: actorId,
        action: 'identity.staff_role_changed', // excluded regardless
        targetType: 'itest_scoped_widget',
      });
      await audit.record({
        actorAccountId: actorId,
        action: 'identity.itest_scoped_probe', // not excluded, but wrong targetType
        targetType: 'other_widget',
      });
      await audit.record({
        actorAccountId: actorId,
        action: 'identity.itest_scoped_probe',
        targetType: 'itest_scoped_widget',
      });

      const res = await controller.list(
        req,
        serviceAdmin,
        undefined,
        '50',
        undefined,
        'identity',
        'itest_scoped_widget',
      );
      const targets = res.data.map((e) => `${e.action}:${e.targetType}`);
      expect(targets).toContain('identity.itest_scoped_probe:itest_scoped_widget');
      expect(targets).not.toContain('identity.staff_role_changed:itest_scoped_widget');
    });

    it('resolves option values in meta.names when referenced in audit event payloads', async () => {
      const optionValue = await prisma.optionValue.findFirst({
        select: { id: true, code: true, labelI18n: true },
      });
      if (!optionValue) return;

      await audit.record({
        actorAccountId: actorId,
        action: 'catalog.product_options_changed',
        targetType: 'product_option',
        targetId: 'target-po-123',
        after: {
          requiredValueId: optionValue.id,
        },
      });

      const res = await controller.list(req, superAdmin, undefined, '20');
      expect(res.meta.names).toBeDefined();
      const expectedLabel =
        (optionValue.labelI18n as Record<string, string>)?.['en'] ?? optionValue.code;
      expect(res.meta.names?.[optionValue.id]).toBe(expectedLabel);
    });

    it('matches pasted full UUID inside composite target_id (F3)', async () => {
      const prodUuid = randomUUID();
      const optTypeUuid = randomUUID();
      const compositeTargetId = `${prodUuid}:${optTypeUuid}`;

      await audit.record({
        actorAccountId: actorId,
        action: 'catalog.product_option_attached',
        targetType: 'product_option',
        targetId: compositeTargetId,
      });

      // Query with the 2nd part UUID (optionTypeId) via `q` (parameter 5)
      const res = await controller.list(req, superAdmin, undefined, '10', optTypeUuid);

      const matched = res.data.find((e) => e.targetId === compositeTargetId);
      expect(matched).toBeDefined();
      expect(matched?.targetId).toBe(compositeTargetId);
      // It should rank first among results
      expect(res.data[0]?.targetId).toBe(compositeTargetId);
    });

    it('ensures resolveEntityNames covers all RESOLVABLE_AUDIT_TARGET_TYPES (H1)', () => {
      for (const targetType of RESOLVABLE_AUDIT_TARGET_TYPES) {
        expect(RESOLVED_AUDIT_TARGET_HANDLERS[targetType]).toBeDefined();
      }
      expect(Object.keys(RESOLVED_AUDIT_TARGET_HANDLERS).sort()).toEqual(
        [...RESOLVABLE_AUDIT_TARGET_TYPES].sort(),
      );
      const guarded = Object.entries(RESOLVED_AUDIT_TARGET_HANDLERS)
        .filter(([, how]) => how === 'guarded')
        .map(([type]) => type);
      expect([...GUARDED_AUDIT_TARGET_TYPES].sort()).toEqual(guarded.sort());
    });

    it('names targets outside the catalog by what the reader may see (RV-36)', async () => {
      const raw = (target_type: string, target_id: string): RawAuditEvent => ({
        id: randomUUID(),
        actor_account_id: null,
        actor_email: null,
        action: 'itest.names',
        target_type,
        target_id,
        before: null,
        after: null,
        reason: null,
        ip: null,
        correlation_id: null,
        created_at: new Date(),
      });
      const erasedId = randomUUID();
      const buyerEmail = `itest-names-${stamp}@shopnetic.test`;
      const buyer = await prisma.account.create({
        data: { email: buyerEmail, plane: 'marketplace', status: 'active' },
      });
      await prisma.account.create({
        data: {
          id: erasedId,
          email: anonymizedEmail(erasedId),
          plane: 'marketplace',
          status: 'anonymized',
        },
      });
      const place = { fullName: 'Ann', line1: '1 Road', city: 'Austin', state: 'TX' };
      const address = await prisma.address.create({
        data: { ...place, postalCode: '73301', accountId: buyer.id },
      });
      const makeOrder = (n: number) =>
        prisma.order.create({
          data: {
            orderNumber: `SN-N${n}-${stamp}`,
            accountId: buyer.id,
            checkoutSessionId: randomUUID(),
            idempotencyKey: randomUUID(),
            itemsSubtotalMinor: 1n,
            shippingTotalMinor: 0n,
            taxTotalMinor: 0n,
            grandTotalMinor: 1n,
            shippingAddress: {},
          },
        });
      const orders = [await makeOrder(1), await makeOrder(2)];
      const template = await prisma.notificationTemplate.findFirst();
      const gone = randomUUID();
      const rows = [
        raw('buyer', buyer.id),
        raw('buyer', erasedId),
        raw('address', address.id),
        raw('address', gone),
        ...orders.map((o) => raw('order', o.id)),
        ...(template ? [raw('notification_template', template.id)] : []),
      ];
      try {
        const full = actorWith(actorId, [
          Permission.AUDITLOG_READ,
          Permission.BUYER_READ,
          Permission.ORDER_MANAGE,
          Permission.CMS_MANAGE,
        ]);
        const names = await controller.resolveEntityNames(rows, full);
        expect(names[buyer.id]).toBe(buyerEmail);
        expect(names[erasedId]).toBe('Deleted buyer');
        expect(names[address.id]).toBe(`Address [${buyerEmail}]`);
        expect(names[gone]).toBeUndefined();
        expect(orders.map((o) => names[o.id])).toEqual(orders.map((o) => o.orderNumber));
        if (template) expect(names[template.id]).toContain(template.eventKey);

        const little = await controller.resolveEntityNames(rows, serviceAdmin);
        expect(orders.map((o) => little[o.id])).toEqual(['Order (no access)', 'Order (no access)']);
        expect(little[address.id]).toBe('Address (no access)');
        if (template) expect(little[template.id]).toBe('Message template (no access)');
      } finally {
        await prisma.order.deleteMany({ where: { accountId: buyer.id } });
        await prisma.account.deleteMany({ where: { id: { in: [buyer.id, erasedId] } } });
      }
    });

    it('filters by every part of the shop, not only the first four', async () => {
      await audit.record({ actorAccountId: actorId, action: 'buyer.itest_probe' });
      const res = await controller.list(req, superAdmin, undefined, '5', undefined, 'buyer');
      expect(res.data.length).toBeGreaterThan(0);
      expect(res.data.every((e) => e.action.startsWith('buyer.'))).toBe(true);
    });
  });
});

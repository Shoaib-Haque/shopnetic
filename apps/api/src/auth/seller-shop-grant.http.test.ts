import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Permission, ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import type { ApiEnv } from '../config/env.js';
import type { SecretBoxService } from '../crypto/secret-box.service.js';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { SellerCatalogHealthController } from '../inventory/catalog-health.controller.js';
import { CatalogHealthService } from '../inventory/catalog-health.service.js';
import { MessagingService } from '../messaging/messaging.service.js';
import { SellerMessagingController } from '../messaging/seller-messaging.controller.js';
import { ReturnsService } from '../orders/returns.service.js';
import { SellerReturnsController } from '../orders/seller-returns.controller.js';
import type { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ShippingPriceService } from '../shipping/shipping-price.service.js';
import type { StorageService } from '../storage/storage.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';

/**
 * plan/49 section 9. Onboarding gives a seller a grant scoped to their shop (seeded sellers have a
 * global one). `@RequirePermission` without a scope refuses such a grant, so seller routes check the
 * permission where the shop is known. Real guards, controllers and services; only the database is fake.
 */
const shopId = randomUUID();

function sellerActor(scopeId: string, permissions: readonly Permission[]): Actor {
  return {
    accountId: randomUUID(),
    plane: 'marketplace',
    grants: [{ role: Role.SELLER, scopeType: 'seller', scopeId, permissions: [...permissions] }],
  };
}

const onboarded = sellerActor(shopId, ROLE_PERMISSIONS.SELLER);
const otherShopGrant = sellerActor(randomUUID(), ROLE_PERMISSIONS.SELLER);
const buyer: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    { role: Role.BUYER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.BUYER },
  ],
};

const prisma = {
  // Every account here has this shop, so only the grant decides.
  seller: {
    findUnique: vi.fn(async () => ({ id: shopId, status: 'approved', deletedAt: null })),
  },
  returnRequest: { findMany: vi.fn(async () => []) },
  messageThread: { findMany: vi.fn(async () => []) },
  $queryRaw: vi.fn(async () => []),
} as object as PrismaService;

const createUploadUrl = vi.fn(async () => ({ uploadUrl: 'https://cdn.test/u', fileKey: 'k' }));
const storage = { createUploadUrl } as object as StorageService;
const health = { getSellerHealth: vi.fn(async () => ({ sellerId: shopId })) };

const routes: {
  name: string;
  permission: Permission;
  method: string;
  path: string;
  body?: object;
}[] = [
  {
    name: 'returns list',
    permission: Permission.SELLER_RETURNS_MANAGE,
    method: 'GET',
    path: '/seller/v1/returns',
  },
  {
    name: 'returns photo upload',
    permission: Permission.SELLER_RETURNS_MANAGE,
    method: 'POST',
    path: '/seller/v1/returns/upload-url',
    body: { fileName: 'a.png', contentType: 'image/png' },
  },
  {
    name: 'message threads',
    permission: Permission.SELLER_MESSAGES_REPLY,
    method: 'GET',
    path: '/seller/v1/messaging/threads',
  },
  {
    name: 'catalog health',
    permission: Permission.SELLER_ANALYTICS_READ,
    method: 'GET',
    path: '/seller/v1/analytics/catalog-health',
  },
];

describe('seller routes with a grant scoped to the shop', () => {
  let app: HttpApp;

  beforeAll(async () => {
    const returns = new ReturnsService(
      prisma,
      {} as object as SecretBoxService,
      {} as object as ShippingPriceService,
      {} as object as ApiEnv,
      {} as object as PaymentOperationsService,
      storage,
    );
    app = await startHttpApp([
      { controller: SellerReturnsController, deps: [{ token: ReturnsService, value: returns }] },
      {
        controller: SellerMessagingController,
        deps: [{ token: MessagingService, value: new MessagingService(prisma, storage) }],
      },
      {
        controller: SellerCatalogHealthController,
        deps: [
          { token: CatalogHealthService, value: health },
          { token: PrismaService, value: prisma },
        ],
      },
    ]);
  });

  afterAll(async () => {
    await app?.close();
  });

  const status = async (route: (typeof routes)[number], actor: Actor): Promise<number> =>
    (
      await app.request(route.method, route.path, {
        actor,
        audience: STOREFRONT_AUDIENCE,
        ...(route.body ? { body: route.body } : {}),
      })
    ).status;

  it.each(routes)('$name: opens for the shop’s own seller', async (route) => {
    expect(await status(route, onboarded)).toBe(200);
  });

  it.each(routes)(
    '$name: 403 without the permission or with another shop’s grant',
    async (route) => {
      const without = sellerActor(
        shopId,
        ROLE_PERMISSIONS.SELLER.filter((p) => p !== route.permission),
      );
      createUploadUrl.mockClear();
      expect(await status(route, without)).toBe(403);
      expect(await status(route, buyer)).toBe(403);
      // Messaging takes the shop from the grant itself, so another grant means another shop's inbox.
      if (route.permission !== Permission.SELLER_MESSAGES_REPLY) {
        expect(await status(route, otherShopGrant)).toBe(403);
      }
      expect(createUploadUrl).not.toHaveBeenCalled();
    },
  );

  it('no seller controller uses @RequirePermission without a scope', () => {
    const src = join(import.meta.dirname, '..');
    const bad: string[] = [];
    let sellerControllers = 0;
    for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.controller.ts')) continue;
      for (const part of readFileSync(join(src, file), 'utf8').split('@Controller(').slice(1)) {
        if (!/^['"]seller\//.test(part)) continue;
        sellerControllers += 1;
        if (/@RequirePermission\([^,)]*\)/.test(part)) bad.push(file);
      }
    }
    expect(sellerControllers).toBeGreaterThan(15);
    expect(bad).toEqual([]);
  });
});

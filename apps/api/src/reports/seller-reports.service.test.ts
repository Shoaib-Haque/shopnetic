import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  AuthorizationError,
  Permission,
  ROLE_PERMISSIONS,
  Role,
  SELLER_MEMBER_GRANT_ROLE,
  type Actor,
} from '@shopnetic/auth';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SellerReportsService } from './seller-reports.service.js';

const SHOP = randomUUID();
const OTHER_SHOP = randomUUID();

function makeService(sellerStatus: string = 'approved') {
  const prisma = {
    seller: {
      findUnique: vi.fn().mockResolvedValue({
        id: SHOP,
        status: sellerStatus,
        deletedAt: null,
      }),
    },
  } as object as PrismaService;
  return new SellerReportsService(prisma);
}

describe('SellerReportsService.approvedSellerIdOf permissions (RV-100)', () => {
  const ownerWithScopedGrant: Actor = {
    accountId: randomUUID(),
    plane: 'marketplace',
    grants: [
      {
        role: Role.SELLER,
        scopeType: 'seller',
        scopeId: SHOP,
        permissions: ROLE_PERMISSIONS[Role.SELLER],
      },
    ],
  };

  const ownerWithGlobalGrant: Actor = {
    accountId: randomUUID(),
    plane: 'marketplace',
    grants: [
      {
        role: Role.SELLER,
        scopeType: 'global',
        scopeId: null,
        permissions: ROLE_PERMISSIONS[Role.SELLER],
      },
    ],
  };

  const ownerWithoutGrant: Actor = {
    accountId: randomUUID(),
    plane: 'marketplace',
    grants: [],
  };

  const memberWithAnalyticsOnly: Actor = {
    accountId: randomUUID(),
    plane: 'marketplace',
    grants: [
      {
        role: SELLER_MEMBER_GRANT_ROLE,
        scopeType: 'seller',
        scopeId: SHOP,
        permissions: [Permission.SELLER_ANALYTICS_READ],
      },
    ],
  };

  const memberWithFinanceOnly: Actor = {
    accountId: randomUUID(),
    plane: 'marketplace',
    grants: [
      {
        role: SELLER_MEMBER_GRANT_ROLE,
        scopeType: 'seller',
        scopeId: SHOP,
        permissions: [Permission.SELLER_FINANCE_READ],
      },
    ],
  };

  const memberForOtherShop: Actor = {
    accountId: randomUUID(),
    plane: 'marketplace',
    grants: [
      {
        role: SELLER_MEMBER_GRANT_ROLE,
        scopeType: 'seller',
        scopeId: OTHER_SHOP,
        permissions: [Permission.SELLER_ANALYTICS_READ, Permission.SELLER_FINANCE_READ],
      },
    ],
  };

  it('allows owners holding a shop-scoped or global SELLER grant', async () => {
    const svc = makeService();
    expect(await svc.approvedSellerIdOf(ownerWithScopedGrant)).toBe(SHOP);
    expect(await svc.approvedSellerIdOf(ownerWithScopedGrant, Permission.SELLER_FINANCE_READ)).toBe(
      SHOP,
    );
    expect(await svc.approvedSellerIdOf(ownerWithGlobalGrant)).toBe(SHOP);
  });

  it('rejects an approved seller owner whose SELLER grant was revoked', async () => {
    const svc = makeService();
    await expect(svc.approvedSellerIdOf(ownerWithoutGrant)).rejects.toThrow(AuthorizationError);
    await expect(
      svc.approvedSellerIdOf(ownerWithoutGrant, Permission.SELLER_FINANCE_READ),
    ).rejects.toThrow(AuthorizationError);
  });

  it('checks shop-scoped permissions for members', async () => {
    const svc = makeService();
    expect(await svc.approvedSellerIdOf(memberWithAnalyticsOnly)).toBe(SHOP);
    await expect(
      svc.approvedSellerIdOf(memberWithAnalyticsOnly, Permission.SELLER_FINANCE_READ),
    ).rejects.toThrow(AuthorizationError);

    expect(
      await svc.approvedSellerIdOf(memberWithFinanceOnly, Permission.SELLER_FINANCE_READ),
    ).toBe(SHOP);
    await expect(svc.approvedSellerIdOf(memberWithFinanceOnly)).rejects.toThrow(AuthorizationError);

    await expect(svc.approvedSellerIdOf(memberForOtherShop)).rejects.toThrow(AuthorizationError);
  });
});

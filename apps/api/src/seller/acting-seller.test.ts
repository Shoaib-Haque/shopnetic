import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AuthorizationError,
  PERMISSIONS,
  Permission,
  SELLER_MEMBER_GRANT_ROLE,
  type Actor,
} from '@shopnetic/auth';
import { SELLER_MEMBER_PERMISSIONS, SELLER_MEMBER_ROLE_PRESETS } from '@shopnetic/contracts';
import {
  assertMemberCan,
  assertSellerOwner,
  isSellerMember,
  ownSellerWhere,
} from './acting-seller.js';

const SHOP = '00000000-0000-7000-8000-000000000001';
const owner: Actor = { accountId: 'owner', plane: 'marketplace', grants: [] };
const member = (...permissions: Permission[]): Actor => ({
  accountId: 'member',
  plane: 'marketplace',
  grants: [{ role: SELLER_MEMBER_GRANT_ROLE, scopeType: 'seller', scopeId: SHOP, permissions }],
});

describe('acting seller (plan/53 SD-T1)', () => {
  it('finds an owner by account and a member by their shop', () => {
    expect(ownSellerWhere(owner)).toEqual({ accountId: 'owner' });
    expect(ownSellerWhere(member())).toEqual({ id: SHOP });
    expect([isSellerMember(owner), isSellerMember(member())]).toEqual([false, true]);
  });

  it('a member needs one of the permissions, for this shop; an owner passes by ownership', () => {
    const finance = member(Permission.SELLER_FINANCE_READ);
    expect(() => assertMemberCan(owner, SHOP, Permission.SELLER_FINANCE_READ)).not.toThrow();
    expect(() => assertMemberCan(finance, SHOP, Permission.SELLER_FINANCE_READ)).not.toThrow();
    expect(() =>
      assertMemberCan(
        finance,
        SHOP,
        Permission.SELLER_ORDER_FULFIL,
        Permission.SELLER_FINANCE_READ,
      ),
    ).not.toThrow();
    expect(() => assertMemberCan(finance, SHOP, Permission.SELLER_ORDER_FULFIL)).toThrow(
      AuthorizationError,
    );
    expect(() => assertMemberCan(finance, 'other', Permission.SELLER_FINANCE_READ)).toThrow(
      AuthorizationError,
    );
  });

  it('owner-only actions refuse every member', () => {
    expect(() => assertSellerOwner(owner)).not.toThrow();
    expect(() => assertSellerOwner(member(...PERMISSIONS))).toThrow(
      expect.objectContaining({ code: 'SELLER_OWNER_ONLY', status: 403 }),
    );
  });

  it('every tick is a real permission and never the team', () => {
    expect(SELLER_MEMBER_PERMISSIONS.filter((p) => !PERMISSIONS.includes(p))).toEqual([]);
    expect(SELLER_MEMBER_PERMISSIONS).not.toContain(Permission.SELLER_TEAM_MANAGE);
    for (const preset of Object.values(SELLER_MEMBER_ROLE_PRESETS)) {
      expect(preset.length).toBeGreaterThan(0);
    }
  });

  it('no new code finds "my shop" by account id alone', () => {
    // Owner-only places and the admin buyer page; everything else must use `ownSellerWhere`.
    const allowed = [
      'buyers/admin-buyers.service.ts',
      'seller/seller-kyc.controller.ts',
      'seller/seller-payouts.service.ts',
      'seller/seller.service.ts',
      'team/seller-team.service.ts',
    ];
    const root = join(import.meta.dirname, '..');
    const found = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !f.endsWith('test.ts') && !f.includes('test-kit'))
      .filter((f) =>
        /\.seller\.find\w+\(\{\s*where: \{ accountId\b/.test(readFileSync(join(root, f), 'utf8')),
      )
      .sort();
    expect(found).toEqual(allowed);
  });
});

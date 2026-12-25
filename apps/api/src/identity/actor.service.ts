import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  Permission,
  SELLER_MEMBER_GRANT_ROLE,
  type Actor,
  type Grant,
  type ScopeType,
} from '@shopnetic/auth';
import { SELLER_MEMBER_PERMISSIONS } from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { hasSellerGrant, isBuyerBlocked } from './buyer-gate.js';

const KNOWN_PERMISSIONS = new Set<string>(PERMISSIONS);
/** Only these can come from a member row, whatever it holds (SD-D3: the rest is the owner's). */
const MEMBER_KEYS = new Set<string>(SELLER_MEMBER_PERMISSIONS);
/** The catalog tick covers the older, narrower keys the offer, stock and proposal services check. */
const IMPLIED: Partial<Record<Permission, readonly Permission[]>> = {
  [Permission.SELLER_CATALOG_MANAGE]: [
    Permission.OFFER_MANAGE,
    Permission.INVENTORY_MANAGE,
    Permission.PRODUCT_PROPOSE,
  ],
};
const KEPT_WHILE_SUSPENDED = new Set<Permission>([
  Permission.SELLER_ORDER_FULFIL,
  Permission.SELLER_SHIPMENTS_MANAGE,
  Permission.SELLER_FINANCE_READ,
  Permission.SELLER_ANALYTICS_READ,
]);

/**
 * Assembles the `Actor` for an account: its grants, each with the role's
 * permissions resolved from `role_permission`. One query per request (a
 * short-lived cache can be added later).
 */
@Injectable()
export class ActorService {
  constructor(private readonly prisma: PrismaService) {}

  async forAccount(accountId: string): Promise<Actor | null> {
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      include: {
        grants: {
          include: { role: { include: { permissions: { include: { permission: true } } } } },
        },
      },
    });
    if (!account || account.status !== 'active' || account.deletedAt !== null) return null;

    const grants: Grant[] = account.grants.map((g) => ({
      role: g.role.key,
      scopeType: g.scopeType as ScopeType,
      scopeId: g.scopeId,
      permissions: g.role.permissions
        .map((rp) => rp.permission.key)
        .filter((key): key is Permission => KNOWN_PERMISSIONS.has(key)),
    }));

    // plan/43 BM-D9: a blocked buyer without a seller loses access at once, even with a live token.
    if (isBuyerBlocked(account.buyerStatus) && !hasSellerGrant(grants)) return null;
    // BM-D4: an account set to be deleted is signed out; a token still alive stops working too.
    if (account.buyerStatus === 'deletion_scheduled' && !hasSellerGrant(grants)) return null;

    if (account.plane !== 'staff') {
      const member = await this.memberGrant(accountId);
      if (member) grants.push(member);
    }

    return {
      accountId: account.id,
      plane: account.plane === 'staff' ? 'staff' : 'marketplace',
      grants,
    };
  }

  /**
   * plan/53 SD-T2: a shop member's grant, read from `seller.member` on every request, so removing a
   * member or changing their ticks works at once. A suspended or offboarding shop keeps only what
   * its owner keeps too: finishing sold parcels, the money pages and account health.
   */
  private async memberGrant(accountId: string): Promise<Grant | null> {
    const row = await this.prisma.sellerMember.findFirst({
      where: { accountId, removedAt: null },
      select: {
        sellerId: true,
        permissions: true,
        seller: { select: { status: true, deletedAt: true } },
      },
    });
    if (!row || row.seller.deletedAt !== null) return null;
    const { status } = row.seller;
    if (status !== 'approved' && status !== 'suspended' && status !== 'offboarding') return null;
    const ticked = row.permissions.filter((key): key is Permission => MEMBER_KEYS.has(key));
    const permissions =
      status === 'approved'
        ? ticked.flatMap((p) => [p, ...(IMPLIED[p] ?? [])])
        : ticked.filter((p) => KEPT_WHILE_SUSPENDED.has(p));
    return {
      role: SELLER_MEMBER_GRANT_ROLE,
      scopeType: 'seller',
      scopeId: row.sellerId,
      permissions,
    };
  }
}

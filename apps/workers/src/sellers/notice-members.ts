import type { PrismaClient, Prisma } from '@shopnetic/db';
import { memberPermissionsNow, type SellerMemberPermission } from '@shopnetic/contracts';

type Db = Pick<PrismaClient | Prisma.TransactionClient, 'sellerMember' | 'account'>;

export interface NoticeMember {
  accountId: string;
  sellerId: string;
}

/**
 * plan/53 SD-T45: members who get a shop notice, by owner account or by shop. Someone whose shop
 * access is off right now (removed, untied from the area, shop suspended, or a blocked buyer
 * account, as in the API's `ActorService`) gets nothing.
 */
export async function noticeMembers(
  db: Db,
  shop: { ownerAccountId: string } | { sellerId: string; memberAccountId?: string },
  permission: SellerMemberPermission,
): Promise<NoticeMember[]> {
  const rows = await db.sellerMember.findMany({
    where: {
      removedAt: null,
      permissions: { has: permission },
      ...('ownerAccountId' in shop
        ? { seller: { accountId: shop.ownerAccountId, deletedAt: null } }
        : {
            sellerId: shop.sellerId,
            seller: { deletedAt: null },
            ...(shop.memberAccountId ? { accountId: shop.memberAccountId } : {}),
          }),
    },
    select: {
      accountId: true,
      sellerId: true,
      permissions: true,
      seller: { select: { status: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  const allowed = rows.filter((m) =>
    memberPermissionsNow(m.seller.status, m.permissions).includes(permission),
  );
  if (allowed.length === 0) return [];
  const accounts = await db.account.findMany({
    where: {
      id: { in: allowed.map((m) => m.accountId) },
      status: 'active',
      deletedAt: null,
      buyerStatus: 'active',
    },
    select: { id: true },
  });
  const active = new Set(accounts.map((a) => a.id));
  return allowed
    .filter((m) => active.has(m.accountId))
    .map(({ accountId, sellerId }) => ({ accountId, sellerId }));
}

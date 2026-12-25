import {
  AuthorizationError,
  SELLER_MEMBER_GRANT_ROLE,
  can,
  type Actor,
  type Grant,
  type Permission,
} from '@shopnetic/auth';
import { AppError } from '../common/app-error.js';

/**
 * plan/53 SD-T1: which shop the signed-in account works for. An owner is found by
 * `seller.account_id`; a member by the shop-scoped grant `ActorService` builds from
 * `seller.member`. Every seller route looks its shop up with `ownSellerWhere` and then checks the
 * permission, so a member can never reach a shop by ownership alone.
 */
function memberGrantOf(actor: Actor): Grant | undefined {
  return actor.grants.find((g) => g.role === SELLER_MEMBER_GRANT_ROLE && g.scopeId !== null);
}

export function isSellerMember(actor: Actor): boolean {
  return memberGrantOf(actor) !== undefined;
}

/** `where` for the actor's own shop: `prisma.seller.findUnique({ where: ownSellerWhere(actor) })`. */
export function ownSellerWhere(actor: Actor): { id: string } | { accountId: string } {
  const shopId = memberGrantOf(actor)?.scopeId;
  return shopId ? { id: shopId } : { accountId: actor.accountId };
}

/**
 * For routes an owner reaches by owning the shop, also while suspended (their grant is gone then,
 * plan/42 section 10). A member always needs one of the permissions, for this very shop.
 */
export function assertMemberCan(
  actor: Actor,
  sellerId: string,
  first: Permission,
  ...others: Permission[]
): void {
  if (!isSellerMember(actor)) return;
  if (![first, ...others].some((p) => can(actor, p, { sellerId }))) {
    throw new AuthorizationError(first);
  }
}

/** Payout details, Stripe, identity papers, the team and the application stay with the owner (SD-D3). */
export function assertSellerOwner(actor: Actor): void {
  if (isSellerMember(actor)) {
    throw new AppError('SELLER_OWNER_ONLY', 403, {
      detail: 'only the owner of the shop can do this',
    });
  }
}

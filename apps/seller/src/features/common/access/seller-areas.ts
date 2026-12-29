import type { SellerAccess, SellerMemberPermission } from '@shopnetic/contracts';

/** One permission, any of several, or the owner alone. */
export type SellerNeed = SellerMemberPermission | readonly SellerMemberPermission[] | 'owner';

/** The portal pages and what a member needs to open each (plan/53 SD-T46). `null` = everybody. */
export const SELLER_AREA_NEEDS = {
  dashboard: null,
  health: 'seller.analytics:read',
  orders: 'seller.order:fulfil',
  messages: 'seller:messages:reply',
  returns: 'seller:returns:manage',
  reports: ['seller.analytics:read', 'seller:finance:read'],
  balance: 'seller:finance:read',
  reviews: ['seller:messages:reply', 'seller:returns:manage'],
  offers: ['seller:catalog:manage', 'seller:digital:manage'],
  proposals: 'seller:catalog:manage',
  warehouses: 'seller:catalog:manage',
  coupons: 'coupon.seller:manage',
  spendTiers: 'coupon.seller:manage',
  bogoDeals: 'coupon.seller:manage',
  volumePrices: 'seller:catalog:manage',
  campaigns: 'seller:campaigns:join',
  shop: ['shop:manage', 'seller:policies:manage', 'seller:messages:reply'],
  kyc: 'owner',
  team: 'owner',
  notifications: null,
  security: null,
} as const satisfies Record<string, SellerNeed | null>;

export type SellerArea = keyof typeof SELLER_AREA_NEEDS;

/** The API enforces the same; here it only decides what to show. No access data = the owner. */
export function sellerCan(access: SellerAccess | undefined, need: SellerNeed): boolean {
  if (!access || access.role === 'owner') return true;
  if (need === 'owner') return false;
  const anyOf = typeof need === 'string' ? [need] : need;
  return anyOf.some((p) => access.permissions.includes(p));
}

export function canOpenArea(access: SellerAccess | undefined, area: SellerArea): boolean {
  const need = SELLER_AREA_NEEDS[area];
  return need === null || sellerCan(access, need);
}

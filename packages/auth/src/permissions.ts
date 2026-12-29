/**
 * Permission + role model — plan/03-users-and-rbac.md section 2–4, plan/CODING-RULES.md section I1.
 *
 * Business code checks *permissions*, never role strings. Roles are just named
 * bundles of permissions, seeded into the `identity.role` / `identity.permission`
 * tables from the constants in this file.
 *
 * This list grows as features land; keys are stable once shipped (they are
 * persisted and referenced by grants).
 */

export const Permission = {
  // Storefront / everyone
  CATALOG_BROWSE: 'catalog:browse',

  // Buyer (scope: self)
  ORDER_PLACE: 'order:place',
  REVIEW_WRITE: 'review:write',
  /** Start and reply to buyer↔seller messaging threads (plan/48 MS0). */
  MESSAGE_SEND: 'message:send',
  CART_MANAGE: 'cart:manage',
  PROFILE_MANAGE: 'profile:manage',
  ADDRESS_MANAGE: 'address:manage',

  // Seller (scope: seller:{id})
  OFFER_MANAGE: 'offer:manage',
  INVENTORY_MANAGE: 'inventory:manage',
  SHOP_MANAGE: 'shop:manage',
  PRODUCT_PROPOSE: 'product:propose',
  SELLER_ORDER_FULFIL: 'seller.order:fulfil',
  COUPON_SELLER_MANAGE: 'coupon.seller:manage',
  SELLER_ANALYTICS_READ: 'seller.analytics:read',
  /** Manage returns and inspections for the seller's shop (plan/47 RT-T19). */
  SELLER_RETURNS_MANAGE: 'seller:returns:manage',
  /** Reply to buyer messages and manage saved replies/blocks for the seller's shop (plan/48 MS0). */
  SELLER_MESSAGES_REPLY: 'seller:messages:reply',
  /** Apply to platform campaigns and answer invitations for the seller's shop (plan/49 CM0). */
  SELLER_CAMPAIGNS_JOIN: 'seller:campaigns:join',
  /** Split a box, get and void carrier labels for the seller's shop (plan/50 SH-T30). */
  SELLER_SHIPMENTS_MANAGE: 'seller:shipments:manage',
  /** plan/51 DG-T22: files and licence keys of the shop's digital offers. */
  SELLER_DIGITAL_MANAGE: 'seller:digital:manage',
  /** plan/53 SD-P5: offers, stock, proposals, CSV, warehouses and volume prices of the shop. */
  SELLER_CATALOG_MANAGE: 'seller:catalog:manage',
  /** plan/53 SD-P5: read the shop's balance, payouts and statements. */
  SELLER_FINANCE_READ: 'seller:finance:read',
  /** plan/53 SD-P5: edit the shop's policies. */
  SELLER_POLICIES_MANAGE: 'seller:policies:manage',
  /** plan/53 SD-P5: invite, change and remove members. The shop's owner only. */
  SELLER_TEAM_MANAGE: 'seller:team:manage',

  // Trust & safety (staff, scope: global)
  REVIEW_MODERATE: 'review:moderate',
  /** View reported messaging threads and moderate them (plan/48 MS-T9). Service Admin, Admin, Super Admin. */
  MESSAGE_MODERATE: 'message:moderate',
  /** Search and inspect any messaging thread with an audited reason (plan/48 MS-T9). Admin and Super Admin only. */
  MESSAGE_INVESTIGATE: 'message:investigate',
  REPORT_RESOLVE: 'report:resolve',
  DISPUTE_WORK: 'dispute:work',
  DISPUTE_REFUND: 'dispute:refund',
  CONTENT_MODERATE: 'content:moderate',

  // Catalog governance (staff)
  PRODUCT_APPROVE: 'product:approve',
  PRODUCT_MANAGE: 'product:manage',
  CATEGORY_MANAGE: 'category:manage',
  BRAND_MANAGE: 'brand:manage',
  ATTRIBUTE_MANAGE: 'attribute:manage',

  // Operations (admin)
  BUYER_MANAGE: 'buyer:manage',
  /** See buyers and their account status (plan/43 BM-D1). Every staff role that works with buyers. */
  BUYER_READ: 'buyer:read',
  /** Suspend and reinstate a buyer (plan/43 BM-D1). Service Admin, Admin, Super Admin. */
  BUYER_SUSPEND: 'buyer:suspend',
  /** Ban a buyer and lift a ban (plan/43 BM-D1). Super Admin only. */
  BUYER_BAN: 'buyer:ban',
  /** Clear a buyer's personal data, GDPR (plan/43 BM-D3). Super Admin only. */
  BUYER_ANONYMIZE: 'buyer:anonymize',
  /** Mark a buyer tax exempt and remove it (plan/33 TX-D6). Admin, Super Admin. */
  BUYER_TAX: 'buyer:tax',
  SELLER_APPROVE: 'seller:approve',
  ORDER_MANAGE: 'order:manage',
  COUPON_MANAGE: 'coupon:manage',
  COUPON_PLATFORM_MANAGE: 'coupon.platform:manage',
  /** Run platform campaigns, flash sales and storefront slots (plan/49 CM0). Admin, Super Admin. */
  CAMPAIGN_MANAGE: 'campaign:manage',
  /** Add or remove a buyer's loyalty points by hand (plan/34 CP-D50). */
  POINTS_ADJUST: 'points:adjust',
  CMS_MANAGE: 'cms:manage',
  /** The platform's shipping price and zones (plan/42 OL-D18, plan/50 SH-T30). */
  SHIPPING_MANAGE: 'shipping:manage',
  /** See carrier labels and what they cost (plan/50 SH-T30). Admin, Super Admin. */
  SHIPPING_LABELS_READ: 'shipping:labels:read',
  /** plan/51 DG-T22: allow a seller to sell digital goods, review digital offers. Never reads a key. */
  DIGITAL_MANAGE: 'digital:manage',
  /** plan/52 RC-T38: rail switches and hidden products on the admin "Suggestions" page. Admin, Super Admin. */
  RECO_MANAGE: 'reco:manage',
  /** plan/52 RC-T39: read the "Suggestions" page ("Why is this suggested?", job runs). Service Admin up. */
  RECO_READ: 'reco:read',
  /** plan/55 FR-T14: see the "Order checks" page, let a waiting order go on or cancel it. Service Admin up. */
  FRAUD_REVIEW: 'fraud:review',
  /** plan/55 FR-T14: change the limits and switch order holds on or off. Admin, Super Admin. */
  FRAUD_MANAGE: 'fraud:manage',
  /** plan/53 SD-P10: read the "Seller health" and "Appeals" pages. Service Admin up. */
  SELLER_HEALTH_READ: 'seller:health:read',
  /** plan/53 SD-P10: suspend from the queue, keep watching, restore offers, answer appeals. Admin, Super Admin. */
  SELLER_HEALTH_MANAGE: 'seller:health:manage',
  REPORT_READ: 'report:read',
  /** Read platform finance reports (commission, platform discounts, card fees, chargebacks, tax, payouts; plan/30 RP-D4). Admin and Super Admin only. */
  REPORT_FINANCE_READ: 'report:finance:read',

  /** Take, pick up and deliver parcels (plan/42 OL-D3). Delivery staff only, not admins. */
  ORDER_DELIVER: 'order:deliver',

  /** Receive the cash of delivery staff (plan/42 section 3). Never one's own. */
  CASH_RECEIVE: 'cash:receive',

  /** Read the platform and seller double-entry ledger (plan/42 section 7, OL-9). */
  LEDGER_READ: 'ledger:read',

  /** View and resolve nightly Stripe reconciliation issues (plan/44 SP-T33, S5). */
  PAYMENT_RECONCILE: 'payment:reconcile',

  /** See payout runs, seller payouts, holds and reserves (plan/45 PO-T20). */
  PAYOUT_READ: 'payout:read',
  /** Hold/release a seller's payouts, set reserves, record "paid outside Stripe", retry (plan/45 PO-T20). */
  PAYOUT_MANAGE: 'payout:manage',
  /** The "Pause all payouts" switch (plan/45 PO-D9, PO-T20). Super Admin only. */
  PAYOUT_PAUSE_ALL: 'payout:pause',

  /** Read the returns console (plan/47 RT-T19). Service Admin, Admin, Super Admin. */
  RETURN_READ: 'return:read',
  /** Act on returns and escalations (plan/47 RT-T19). Admin and Super Admin only. */
  RETURN_MANAGE: 'return:manage',
  /** Manage buyer wallet cash-out requests (plan/47 RT-T19). Admin and Super Admin only. */
  WALLET_MANAGE: 'wallet:manage',

  // Platform owner (super admin)
  COMMISSION_CONFIGURE: 'commission:configure',
  STAFF_MANAGE: 'staff:manage',
  ROLE_DEFINE: 'role:define',
  FEATUREFLAG_TOGGLE: 'featureflag:toggle',
  CONFIG_MANAGE: 'config:manage',
  AUDITLOG_READ: 'auditlog:read',
  /** The "full" half of `auditlog:read`'s partial/full split (plan/03
   * section 4's permission matrix) — every staff role holds `AUDITLOG_READ`
   * itself (the endpoint's actual gate), but only a grant carrying *this*
   * permission too sees rows from another staff member's own account being
   * managed (invited/role-changed/unlocked/deprovisioned/TOTP-reset — every
   * `staff:manage`-gated action, plan/03's Super-Admin-only "Staff
   * management: invite/create/suspend/remove Admins and Service Admins"). */
  AUDITLOG_READ_FULL: 'auditlog.full:read',
} as const;

export type Permission = (typeof Permission)[keyof typeof Permission];

/** Every permission key, for seeding `identity.permission`. */
export const PERMISSIONS: readonly Permission[] = Object.values(Permission);

/**
 * System roles. `is_system = true` in the DB — a Super Admin can add *custom*
 * staff roles later (plan/03 section 2) but cannot delete these.
 */
export const Role = {
  BUYER: 'BUYER',
  SELLER: 'SELLER',
  DELIVERY_STAFF: 'DELIVERY_STAFF',
  SERVICE_ADMIN: 'SERVICE_ADMIN',
  ADMIN: 'ADMIN',
  SUPER_ADMIN: 'SUPER_ADMIN',
} as const;

export type Role = (typeof Role)[keyof typeof Role];

export const SYSTEM_ROLES: readonly Role[] = Object.values(Role);

/** Roles that only exist on the staff plane (invite-only, `aud=admin`). */
export const STAFF_ROLES: readonly Role[] = [
  Role.DELIVERY_STAFF,
  Role.SERVICE_ADMIN,
  Role.ADMIN,
  Role.SUPER_ADMIN,
];

export function isStaffRole(role: string): role is Role {
  return (STAFF_ROLES as readonly string[]).includes(role);
}

/**
 * Role name of a shop member's grant (plan/53 SD-T2). Not a system role: the grant is built from
 * `seller.member` on every request, never stored in `identity.grant`.
 */
export const SELLER_MEMBER_GRANT_ROLE = 'SELLER_MEMBER';

const P = Permission;

const BUYER_PERMS: Permission[] = [
  P.CATALOG_BROWSE,
  P.ORDER_PLACE,
  P.REVIEW_WRITE,
  P.MESSAGE_SEND,
  P.CART_MANAGE,
  P.PROFILE_MANAGE,
  P.ADDRESS_MANAGE,
];

const SELLER_PERMS: Permission[] = [
  P.CATALOG_BROWSE,
  P.OFFER_MANAGE,
  P.INVENTORY_MANAGE,
  P.SHOP_MANAGE,
  P.PRODUCT_PROPOSE,
  P.SELLER_ORDER_FULFIL,
  P.COUPON_SELLER_MANAGE,
  P.SELLER_ANALYTICS_READ,
  P.SELLER_RETURNS_MANAGE,
  P.SELLER_MESSAGES_REPLY,
  P.SELLER_CAMPAIGNS_JOIN,
  P.SELLER_SHIPMENTS_MANAGE,
  P.SELLER_DIGITAL_MANAGE,
  P.SELLER_CATALOG_MANAGE,
  P.SELLER_FINANCE_READ,
  P.SELLER_POLICIES_MANAGE,
  P.SELLER_TEAM_MANAGE,
];

/** Nothing else: no catalog, no audit log (plan/42 section 5). */
const DELIVERY_STAFF_PERMS: Permission[] = [P.ORDER_DELIVER];

const SERVICE_ADMIN_PERMS: Permission[] = [
  P.CATALOG_BROWSE,
  P.REVIEW_MODERATE,
  P.MESSAGE_MODERATE,
  P.REPORT_RESOLVE,
  P.DISPUTE_WORK,
  P.DISPUTE_REFUND, // refund cap is enforced in code, not by a separate permission
  P.CONTENT_MODERATE,
  P.AUDITLOG_READ, // "partial" — see AUDITLOG_READ_FULL's doc comment
  P.BUYER_READ,
  P.BUYER_SUSPEND,
  P.RETURN_READ,
  P.RECO_READ,
  P.SELLER_HEALTH_READ,
  P.FRAUD_REVIEW,
];

const ADMIN_PERMS: Permission[] = [
  ...SERVICE_ADMIN_PERMS,
  P.PRODUCT_APPROVE,
  P.PRODUCT_MANAGE,
  P.PRODUCT_PROPOSE,
  P.CATEGORY_MANAGE,
  P.BRAND_MANAGE,
  P.ATTRIBUTE_MANAGE,
  P.OFFER_MANAGE,
  P.INVENTORY_MANAGE,
  P.BUYER_MANAGE,
  P.BUYER_TAX,
  P.SELLER_APPROVE,
  P.ORDER_MANAGE,
  P.CASH_RECEIVE,
  P.LEDGER_READ,
  P.PAYMENT_RECONCILE,
  P.PAYOUT_READ,
  P.PAYOUT_MANAGE,
  P.COUPON_MANAGE,
  P.COUPON_PLATFORM_MANAGE,
  P.COUPON_SELLER_MANAGE,
  P.POINTS_ADJUST,
  P.CMS_MANAGE,
  P.SHIPPING_MANAGE,
  P.SHIPPING_LABELS_READ,
  P.DIGITAL_MANAGE,
  P.REPORT_READ,
  P.REPORT_FINANCE_READ,
  P.RECO_MANAGE,
  P.SELLER_HEALTH_MANAGE,
  P.FRAUD_MANAGE,
  P.RETURN_MANAGE,
  P.WALLET_MANAGE,
  P.MESSAGE_INVESTIGATE,
  P.CAMPAIGN_MANAGE,
];

const SUPER_ADMIN_PERMS: Permission[] = [
  ...ADMIN_PERMS,
  P.COMMISSION_CONFIGURE,
  P.STAFF_MANAGE,
  P.ROLE_DEFINE,
  P.FEATUREFLAG_TOGGLE,
  P.CONFIG_MANAGE,
  P.AUDITLOG_READ_FULL,
  P.BUYER_BAN,
  P.BUYER_ANONYMIZE,
  P.PAYOUT_PAUSE_ALL,
];

/** Role → permission keys. De-duplicated; used by the DB seed. */
export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  [Role.BUYER]: dedupe(BUYER_PERMS),
  [Role.SELLER]: dedupe(SELLER_PERMS),
  [Role.DELIVERY_STAFF]: dedupe(DELIVERY_STAFF_PERMS),
  [Role.SERVICE_ADMIN]: dedupe(SERVICE_ADMIN_PERMS),
  [Role.ADMIN]: dedupe(ADMIN_PERMS),
  [Role.SUPER_ADMIN]: dedupe(SUPER_ADMIN_PERMS),
};

function dedupe(perms: Permission[]): Permission[] {
  return [...new Set(perms)];
}

/**
 * A single authority record on an account: this role, over this data boundary.
 * `permissions` is resolved from `role_permission` when the access token is
 * minted, so the authorization check never touches the DB.
 */
export type ScopeType = 'self' | 'seller' | 'global';

export interface Grant {
  role: string;
  scopeType: ScopeType;
  /** sellerId for `seller` scope; `null` for `self` / `global`. */
  scopeId: string | null;
  permissions: Permission[];
}

/** Two account planes that never cross (plan/03 section 1). */
export type AccountPlane = 'marketplace' | 'staff';

export interface Actor {
  accountId: string;
  plane: AccountPlane;
  grants: Grant[];
}

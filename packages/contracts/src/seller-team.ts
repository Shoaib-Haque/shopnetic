import { z } from 'zod';
import { parentEventKey, type NotificationType } from './notifications.js';
import type { SellerStatus } from './seller.js';

/** plan/53 SD5: shop team (sub-accounts). */

export const SELLER_TEAM_MAX_MEMBERS = 10;
export const SELLER_TEAM_INVITE_DAYS = 7;

export const SELLER_MEMBER_ROLES = ['manager', 'orders', 'catalog', 'finance', 'support'] as const;
export const sellerMemberRoleSchema = z.enum(SELLER_MEMBER_ROLES);
export type SellerMemberRole = z.infer<typeof sellerMemberRoleSchema>;

/**
 * What the owner may tick for a member (SD-D3). Same keys as `Permission` in `@shopnetic/auth`.
 * Payout details, Stripe, identity papers, the team and closing the shop are not in the list:
 * they stay with the owner.
 */
export const SELLER_MEMBER_PERMISSIONS = [
  'seller.order:fulfil',
  'seller:shipments:manage',
  'seller:returns:manage',
  'seller:messages:reply',
  'seller:catalog:manage',
  'seller:digital:manage',
  'coupon.seller:manage',
  'seller:campaigns:join',
  'seller.analytics:read',
  'seller:finance:read',
  'seller:policies:manage',
  'shop:manage',
] as const;
export const sellerMemberPermissionSchema = z.enum(SELLER_MEMBER_PERMISSIONS);
export type SellerMemberPermission = z.infer<typeof sellerMemberPermissionSchema>;

/** SD-P5: the starting ticks of each role. */
export const SELLER_MEMBER_ROLE_PRESETS: Record<
  SellerMemberRole,
  readonly SellerMemberPermission[]
> = {
  manager: SELLER_MEMBER_PERMISSIONS,
  orders: ['seller.order:fulfil', 'seller:shipments:manage', 'seller:returns:manage'],
  catalog: ['seller:catalog:manage', 'seller:digital:manage'],
  finance: ['seller:finance:read', 'seller.analytics:read'],
  support: ['seller:messages:reply', 'seller:returns:manage'],
};

/** A suspended or leaving shop keeps only what its owner keeps too (plan/42 section 10). */
const KEPT_WHILE_SUSPENDED: ReadonlySet<SellerMemberPermission> = new Set<SellerMemberPermission>([
  'seller.order:fulfil',
  'seller:shipments:manage',
  'seller:finance:read',
  'seller.analytics:read',
]);

/** What a member may do right now: their ticks, cut down by the shop's status (SD-T41). */
export function memberPermissionsNow(
  status: SellerStatus,
  ticked: readonly string[],
): SellerMemberPermission[] {
  const known = SELLER_MEMBER_PERMISSIONS.filter((p) => ticked.includes(p));
  if (status === 'approved') return known;
  if (status !== 'suspended' && status !== 'offboarding') return [];
  return known.filter((p) => KEPT_WHILE_SUSPENDED.has(p));
}

type SellerNoticeType = Extract<NotificationType, `seller.${string}`>;

/** plan/53 SD-T45: the tick a member needs to get a shop notice. A new seller notice must be added. */
export const SELLER_NOTICE_PERMISSION: Record<SellerNoticeType, SellerMemberPermission> = {
  'seller.order_new': 'seller.order:fulfil',
  'seller.order_cancelled': 'seller.order:fulfil',
  'seller.parcel_returning': 'seller.order:fulfil',
  'seller.carrier_no_scan': 'seller.order:fulfil',
  'seller.carrier_problem': 'seller.order:fulfil',
  'seller.payment_declined': 'seller.order:fulfil',
  'seller.ship_by_reminder': 'seller.order:fulfil',
  'seller.hold_expiring': 'seller.order:fulfil',
  'seller.escrow_released': 'seller:finance:read',
  'seller.payout_sent': 'seller:finance:read',
  'seller.bank_payout_failed': 'seller:finance:read',
  'seller.payout_held': 'seller:finance:read',
  'seller.payout_hold_released': 'seller:finance:read',
  'seller.payout_reserve_changed': 'seller:finance:read',
  'seller.payout_outside_recorded': 'seller:finance:read',
  'seller.health_at_risk': 'seller.analytics:read',
  'seller.health_warning': 'seller.analytics:read',
  'seller.health_offers_hidden': 'seller.analytics:read',
  'seller.health_offers_restored': 'seller.analytics:read',
  'seller.appeal_decided': 'shop:manage',
  'seller.dispute_opened': 'seller:returns:manage',
  'seller.return_coming': 'seller:returns:manage',
  'seller.return_arrived': 'seller:returns:manage',
  'seller.return_inspect_reminder': 'seller:returns:manage',
  'seller.return_escalated': 'seller:returns:manage',
  'seller.return_escalation_decided': 'seller:returns:manage',
  'seller.return_send_back_no_scan': 'seller:returns:manage',
  'seller.message_new': 'seller:messages:reply',
  'seller.message_unanswered': 'seller:messages:reply',
  'seller.question_new': 'seller:messages:reply',
  'seller.proposal_approved': 'seller:catalog:manage',
  'seller.proposal_refused': 'seller:catalog:manage',
  'seller.campaign_update': 'seller:campaigns:join',
  'seller.digital_file_refused': 'seller:digital:manage',
  'seller.digital_sold': 'seller:digital:manage',
  'seller.digital_low_keys': 'seller:digital:manage',
};

const NOTICE_PERMISSIONS: Readonly<Record<string, SellerMemberPermission>> =
  SELLER_NOTICE_PERMISSION;

/** Null for buyer events and the weekly email, whose job picks its own receivers (SD-P9). */
export function sellerNoticePermission(eventKey: string): SellerMemberPermission | null {
  return NOTICE_PERMISSIONS[parentEventKey(eventKey)] ?? null;
}

/** Does this member get the notice? Used for their notification settings. */
export function memberGetsNotice(
  member: { role: SellerMemberRole; permissions: readonly SellerMemberPermission[] },
  eventKey: string,
): boolean {
  if (eventKey === 'seller.weekly_digest') {
    return member.role === 'manager' && member.permissions.includes('seller.analytics:read');
  }
  const needed = sellerNoticePermission(eventKey);
  return needed !== null && member.permissions.includes(needed);
}

const permissionTicksSchema = z
  .array(sellerMemberPermissionSchema)
  .min(1)
  .max(SELLER_MEMBER_PERMISSIONS.length)
  .transform((keys) => SELLER_MEMBER_PERMISSIONS.filter((k) => keys.includes(k)));

export const sellerTeamInviteRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    role: sellerMemberRoleSchema,
    /** Left out = the role's preset. */
    permissions: permissionTicksSchema.optional(),
  })
  .strict();
export type SellerTeamInviteRequest = z.infer<typeof sellerTeamInviteRequestSchema>;

export const sellerTeamMemberUpdateRequestSchema = z
  .object({
    role: sellerMemberRoleSchema,
    permissions: permissionTicksSchema.optional(),
    expectedUpdatedAt: z.string().datetime(),
  })
  .strict();
export type SellerTeamMemberUpdateRequest = z.infer<typeof sellerTeamMemberUpdateRequestSchema>;

export const sellerTeamMemberSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  role: sellerMemberRoleSchema,
  permissions: z.array(sellerMemberPermissionSchema),
  joinedAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type SellerTeamMember = z.infer<typeof sellerTeamMemberSchema>;

export const sellerTeamInviteSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  role: sellerMemberRoleSchema,
  permissions: z.array(sellerMemberPermissionSchema),
  expiresAt: z.string().datetime(),
  expired: z.boolean(),
  createdAt: z.string().datetime(),
});
export type SellerTeamInvite = z.infer<typeof sellerTeamInviteSchema>;

export const sellerTeamSchema = z.object({
  ownerEmail: z.string(),
  members: z.array(sellerTeamMemberSchema),
  invites: z.array(sellerTeamInviteSchema),
  maxMembers: z.number().int(),
});
export type SellerTeam = z.infer<typeof sellerTeamSchema>;

export const sellerTeamActivityQuerySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type SellerTeamActivityQuery = z.infer<typeof sellerTeamActivityQuerySchema>;

/** One action of the owner or a member. No before/after values, no IP address. */
export const sellerTeamActivitySchema = z.object({
  id: z.string().uuid(),
  actorEmail: z.string(),
  isOwner: z.boolean(),
  action: z.string(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  createdAt: z.string().datetime(),
});
export type SellerTeamActivity = z.infer<typeof sellerTeamActivitySchema>;

export const sellerTeamInviteTokenRequestSchema = z
  .object({ token: z.string().min(20).max(200) })
  .strict();
export type SellerTeamInviteTokenRequest = z.infer<typeof sellerTeamInviteTokenRequestSchema>;

/** What the invite page shows before signing in. */
export const sellerTeamInvitePreviewSchema = z.object({
  shopName: z.string(),
  email: z.string(),
  role: sellerMemberRoleSchema,
  expiresAt: z.string().datetime(),
});
export type SellerTeamInvitePreview = z.infer<typeof sellerTeamInvitePreviewSchema>;

/** On `GET /seller/v1/me`: who the caller is in this shop. */
export const sellerAccessSchema = z.object({
  role: z.union([z.literal('owner'), sellerMemberRoleSchema]),
  permissions: z.array(sellerMemberPermissionSchema),
});
export type SellerAccess = z.infer<typeof sellerAccessSchema>;

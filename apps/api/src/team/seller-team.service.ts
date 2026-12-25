import { Inject, Injectable } from '@nestjs/common';
import { Permission, assertCan, type Actor } from '@shopnetic/auth';
import {
  SELLER_MEMBER_PERMISSIONS,
  SELLER_MEMBER_ROLE_PRESETS,
  SELLER_TEAM_INVITE_DAYS,
  SELLER_TEAM_MAX_MEMBERS,
  type SellerMemberPermission,
  type SellerMemberRole,
  type SellerTeam,
  type SellerTeamActivity,
  type SellerTeamActivityQuery,
  type SellerTeamInvitePreview,
  type SellerTeamInviteRequest,
  type SellerTeamMemberUpdateRequest,
} from '@shopnetic/contracts';
import type { Prisma } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { auditRecordFor } from '../audit/audit-record-for.js';
import { AppError } from '../common/app-error.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { MailService } from '../identity/mail.service.js';
import { generateOpaqueToken, hashOpaqueToken } from '../identity/opaque-token.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertSellerOwner } from '../seller/acting-seller.js';

type Tx = Prisma.TransactionClient;

const INVITE_TTL_MS = SELLER_TEAM_INVITE_DAYS * 24 * 60 * 60 * 1000;
const OPEN_INVITE = { acceptedAt: null, cancelledAt: null } as const;

/** Shop work only: a member is also a buyer, and their own shopping is not the owner's business. */
const SHOP_ACTION_PREFIXES = [
  'seller.',
  'offer.',
  'stock.',
  'warehouse.',
  'inventory.',
  'catalog.',
  'coupons.',
  'campaign.',
  'campaigns.',
  'digital.',
  'shipping.',
];
/** Also used by buyers, so these rows count only when the parcel or return is this shop's. */
const SHARED_ACTION_PREFIXES = ['orders.', 'returns.'];

interface OwnShop {
  id: string;
  accountId: string;
  createdAt: Date;
  shopName: string;
}

/** plan/53 SD5: a shop's members and invites. */
@Injectable()
export class SellerTeamService {
  private readonly record: ReturnType<typeof auditRecordFor>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {
    this.record = auditRecordFor(this.audit, 'seller_member');
  }

  async list(actor: Actor, now = new Date()): Promise<SellerTeam> {
    const shop = await this.ownShop(actor);
    const [members, invites] = await Promise.all([
      this.prisma.sellerMember.findMany({
        where: { sellerId: shop.id, removedAt: null },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.sellerMemberInvite.findMany({
        where: { sellerId: shop.id, ...OPEN_INVITE },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const emails = await this.emailsOf([shop.accountId, ...members.map((m) => m.accountId)]);
    return {
      ownerEmail: emails.get(shop.accountId) ?? '',
      members: members.map((m) => ({
        id: m.id,
        email: emails.get(m.accountId) ?? '',
        role: m.role,
        permissions: knownTicks(m.permissions),
        joinedAt: m.createdAt.toISOString(),
        updatedAt: m.updatedAt.toISOString(),
      })),
      invites: invites.map((i) => ({
        id: i.id,
        email: i.email,
        role: i.role,
        permissions: knownTicks(i.permissions),
        expiresAt: i.expiresAt.toISOString(),
        expired: i.expiresAt <= now,
        createdAt: i.createdAt.toISOString(),
      })),
      maxMembers: SELLER_TEAM_MAX_MEMBERS,
    };
  }

  async invite(
    actor: Actor,
    body: SellerTeamInviteRequest,
    meta: RequestMeta,
    now = new Date(),
  ): Promise<SellerTeam> {
    const shop = await this.ownShop(actor, true);
    const emails = await this.emailsOf([shop.accountId]);
    if (emails.get(shop.accountId)?.toLowerCase() === body.email) {
      throw new AppError('VALIDATION_ERROR', 422, { detail: 'you own this shop' });
    }
    const permissions = ticksOf(body.role, body.permissions);
    const token = generateOpaqueToken();
    const invite = await this.prisma.$transaction(async (tx) => {
      await lockShop(tx, shop.id);
      const account = await tx.account.findUnique({
        where: { email: body.email },
        select: { id: true },
      });
      if (
        account &&
        (await tx.sellerMember.count({
          where: { sellerId: shop.id, accountId: account.id, removedAt: null },
        })) > 0
      ) {
        throw new AppError('TEAM_ALREADY_MEMBER', 409, { detail: 'already a member of this shop' });
      }
      // A second invite to the same email replaces the first one; its link stops working.
      await tx.sellerMemberInvite.updateMany({
        where: { sellerId: shop.id, email: body.email, ...OPEN_INVITE },
        data: { cancelledAt: now },
      });
      await assertRoom(tx, shop.id, now);
      return tx.sellerMemberInvite.create({
        data: {
          sellerId: shop.id,
          email: body.email,
          role: body.role,
          permissions,
          tokenHash: hashOpaqueToken(token),
          invitedBy: actor.accountId,
          expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
        },
      });
    });
    await this.record(actor, 'seller.member_invited', invite.id, meta, {
      after: { role: body.role, permissions },
    });
    await this.mail.sendShopInvite(body.email, this.inviteUrl(token), shop.shopName, body.role);
    return this.list(actor, now);
  }

  /** A new link and 7 new days; the old link stops working. */
  async resendInvite(
    actor: Actor,
    inviteId: string,
    meta: RequestMeta,
    now = new Date(),
  ): Promise<SellerTeam> {
    const shop = await this.ownShop(actor, true);
    const token = generateOpaqueToken();
    const invite = await this.prisma.$transaction(async (tx) => {
      await lockShop(tx, shop.id);
      const row = await tx.sellerMemberInvite.findFirst({
        where: { id: inviteId, sellerId: shop.id, ...OPEN_INVITE },
      });
      if (!row) throw memberNotFound();
      if (row.expiresAt <= now) await assertRoom(tx, shop.id, now);
      return tx.sellerMemberInvite.update({
        where: { id: row.id },
        data: {
          tokenHash: hashOpaqueToken(token),
          expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
        },
      });
    });
    await this.record(actor, 'seller.member_invite_resent', invite.id, meta);
    await this.mail.sendShopInvite(invite.email, this.inviteUrl(token), shop.shopName, invite.role);
    return this.list(actor, now);
  }

  async cancelInvite(actor: Actor, inviteId: string, meta: RequestMeta): Promise<SellerTeam> {
    const shop = await this.ownShop(actor);
    const res = await this.prisma.sellerMemberInvite.updateMany({
      where: { id: inviteId, sellerId: shop.id, ...OPEN_INVITE },
      data: { cancelledAt: new Date() },
    });
    if (res.count === 0) throw memberNotFound();
    await this.record(actor, 'seller.member_invite_cancelled', inviteId, meta);
    return this.list(actor);
  }

  async updateMember(
    actor: Actor,
    memberId: string,
    body: SellerTeamMemberUpdateRequest,
    meta: RequestMeta,
  ): Promise<SellerTeam> {
    const shop = await this.ownShop(actor, true);
    const before = await this.prisma.sellerMember.findFirst({
      where: { id: memberId, sellerId: shop.id, removedAt: null },
    });
    if (!before) throw memberNotFound();
    const permissions = ticksOf(body.role, body.permissions);
    const res = await this.prisma.sellerMember.updateMany({
      where: { id: memberId, removedAt: null, updatedAt: new Date(body.expectedUpdatedAt) },
      data: { role: body.role, permissions },
    });
    if (res.count === 0) {
      throw AppError.conflict('CONFLICT', 'the member was changed; reload and try again');
    }
    await this.record(actor, 'seller.member_updated', memberId, meta, {
      before: { role: before.role, permissions: before.permissions },
      after: { role: body.role, permissions },
    });
    return this.list(actor);
  }

  async removeMember(actor: Actor, memberId: string, meta: RequestMeta): Promise<SellerTeam> {
    const shop = await this.ownShop(actor);
    const member = await this.prisma.sellerMember.findFirst({
      where: { id: memberId, sellerId: shop.id, removedAt: null },
    });
    if (!member) throw memberNotFound();
    const res = await this.prisma.sellerMember.updateMany({
      where: { id: memberId, removedAt: null },
      data: { removedAt: new Date(), removedBy: actor.accountId },
    });
    if (res.count === 0) throw memberNotFound();
    await this.record(actor, 'seller.member_removed', memberId, meta, {
      before: { role: member.role, permissions: member.permissions },
    });
    const email = (await this.emailsOf([member.accountId])).get(member.accountId);
    if (email) await this.mail.sendShopMemberRemoved(email, shop.shopName);
    return this.list(actor);
  }

  /** "Team activity": audited shop actions of the owner and of members while they were members. */
  async activity(
    actor: Actor,
    query: SellerTeamActivityQuery,
  ): Promise<{ items: SellerTeamActivity[]; nextCursor: string | null }> {
    const shop = await this.ownShop(actor);
    const members = await this.prisma.sellerMember.findMany({
      where: { sellerId: shop.id },
      select: { accountId: true, createdAt: true, removedAt: true },
    });
    const startsWith = (prefixes: readonly string[]) =>
      prefixes.map((p) => ({ action: { startsWith: p } }));
    const rows = await this.prisma.auditEvent.findMany({
      where: {
        AND: [
          {
            OR: [
              { actorAccountId: shop.accountId, createdAt: { gte: shop.createdAt } },
              ...members.map((m) => ({
                actorAccountId: m.accountId,
                createdAt: { gte: m.createdAt, ...(m.removedAt ? { lte: m.removedAt } : {}) },
              })),
            ],
          },
          { OR: startsWith([...SHOP_ACTION_PREFIXES, ...SHARED_ACTION_PREFIXES]) },
        ],
      },
      select: {
        id: true,
        actorAccountId: true,
        action: true,
        targetType: true,
        targetId: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, query.limit);
    const isShared = (action: string) => SHARED_ACTION_PREFIXES.some((p) => action.startsWith(p));
    const idsOf = (type: string) =>
      page.flatMap((r) =>
        isShared(r.action) && r.targetType === type && r.targetId ? [r.targetId] : [],
      );
    const [parcels, returns, emails] = await Promise.all([
      this.prisma.subOrder.findMany({
        where: { id: { in: idsOf('sub_order') }, sellerId: shop.id },
        select: { id: true },
      }),
      this.prisma.returnRequest.findMany({
        where: { id: { in: idsOf('return_request') }, subOrder: { sellerId: shop.id } },
        select: { id: true },
      }),
      this.emailsOf([shop.accountId, ...members.map((m) => m.accountId)]),
    ]);
    const ours = new Set([...parcels, ...returns].map((r) => r.id));
    return {
      items: page
        .filter((r) => !isShared(r.action) || (r.targetId !== null && ours.has(r.targetId)))
        .map((r) => ({
          id: r.id,
          actorEmail: emails.get(r.actorAccountId ?? '') ?? '',
          isOwner: r.actorAccountId === shop.accountId,
          action: r.action,
          targetType: r.targetType,
          targetId: r.targetId,
          createdAt: r.createdAt.toISOString(),
        })),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  // ── Invited person ─────────────────────────────────────────────────────────

  async preview(token: string, now = new Date()): Promise<SellerTeamInvitePreview> {
    const invite = await this.openInvite(this.prisma, token, now);
    return {
      shopName: invite.seller.shop?.displayName ?? '',
      email: invite.email,
      role: invite.role,
      expiresAt: invite.expiresAt.toISOString(),
    };
  }

  /** The signed-in account joins the shop; its email must be the invited one and verified. */
  async accept(
    actor: Actor,
    token: string,
    meta: RequestMeta,
    now = new Date(),
  ): Promise<{ sellerId: string }> {
    const member = await this.prisma.$transaction(async (tx) => {
      // Same lock as opening a shop: an account cannot do both at once (SD-P6).
      await tx.$queryRaw`SELECT id FROM identity.account WHERE id = ${actor.accountId}::uuid FOR UPDATE`;
      const { sellerId } = await this.openInvite(tx, token, now);
      await lockShop(tx, sellerId);
      // Read again under the shop's lock: a cancel or a new link may have won.
      const invite = await this.openInvite(tx, token, now);
      const account = await tx.account.findUniqueOrThrow({
        where: { id: actor.accountId },
        select: { email: true, emailVerifiedAt: true },
      });
      if (
        account.email.toLowerCase() !== invite.email.toLowerCase() ||
        account.emailVerifiedAt === null
      ) {
        throw new AppError('TEAM_INVITE_WRONG_ACCOUNT', 403, {
          detail: 'sign in with the invited email address, after verifying it',
        });
      }
      const [ownShops, memberships] = await Promise.all([
        tx.seller.count({
          where: { accountId: actor.accountId, status: { not: 'closed' }, deletedAt: null },
        }),
        tx.sellerMember.count({ where: { accountId: actor.accountId, removedAt: null } }),
      ]);
      if (ownShops + memberships > 0) {
        throw new AppError('TEAM_ACCOUNT_HAS_SHOP', 409, {
          detail: 'this account already has a shop or is a member of one',
        });
      }
      const claimed = await tx.sellerMemberInvite.updateMany({
        where: { id: invite.id, ...OPEN_INVITE },
        data: { acceptedAt: now },
      });
      if (claimed.count === 0) throw new AppError('INVITE_ALREADY_ACCEPTED', 400);
      return tx.sellerMember.create({
        data: {
          sellerId,
          accountId: actor.accountId,
          role: invite.role,
          permissions: invite.permissions,
          invitedBy: invite.invitedBy,
        },
      });
    });
    await this.record(actor, 'seller.member_joined', member.id, meta, {
      after: { role: member.role, permissions: member.permissions },
    });
    return { sellerId: member.sellerId };
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  /**
   * The owner's shop. Reading and taking access away also work while suspended; giving access
   * needs an approved shop.
   */
  private async ownShop(actor: Actor, forGranting = false): Promise<OwnShop> {
    assertSellerOwner(actor);
    const seller = await this.prisma.seller.findUnique({
      where: { accountId: actor.accountId },
      select: {
        id: true,
        accountId: true,
        status: true,
        deletedAt: true,
        createdAt: true,
        shop: { select: { displayName: true } },
      },
    });
    if (!seller || seller.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'seller not found' });
    }
    if (seller.status === 'approved') {
      assertCan(actor, Permission.SELLER_TEAM_MANAGE, { sellerId: seller.id });
    } else if (forGranting || !['suspended', 'offboarding'].includes(seller.status)) {
      throw new AppError('SELLER_NOT_APPROVED', 403, { detail: 'seller is not approved' });
    }
    return {
      id: seller.id,
      accountId: seller.accountId,
      createdAt: seller.createdAt,
      shopName: seller.shop?.displayName ?? '',
    };
  }

  private async openInvite(db: Tx | PrismaService, token: string, now: Date) {
    const invite = await db.sellerMemberInvite.findUnique({
      where: { tokenHash: hashOpaqueToken(token) },
      include: {
        seller: {
          select: { status: true, deletedAt: true, shop: { select: { displayName: true } } },
        },
      },
    });
    if (
      !invite ||
      invite.cancelledAt !== null ||
      invite.seller.deletedAt !== null ||
      invite.seller.status !== 'approved'
    ) {
      throw new AppError('INVITE_INVALID', 400, { detail: 'this invite is not valid' });
    }
    if (invite.acceptedAt !== null) {
      throw new AppError('INVITE_ALREADY_ACCEPTED', 400, { detail: 'invite already accepted' });
    }
    if (invite.expiresAt <= now) {
      throw new AppError('INVITE_EXPIRED', 400, { detail: 'this invite has expired' });
    }
    return invite;
  }

  private async emailsOf(accountIds: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.prisma.account.findMany({
      where: { id: { in: [...new Set(accountIds)] } },
      select: { id: true, email: true },
    });
    return new Map(rows.map((r) => [r.id, r.email]));
  }

  private inviteUrl(token: string): string {
    const base = (this.env.SELLER_APP_URL ?? 'http://localhost:3001').replace(/\/+$/, '');
    return `${base}/en/team-invite?token=${encodeURIComponent(token)}`;
  }
}

function memberNotFound(): AppError {
  return new AppError('TEAM_MEMBER_NOT_FOUND', 404, { detail: 'member or invite not found' });
}

function ticksOf(
  role: SellerMemberRole,
  permissions: readonly SellerMemberPermission[] | undefined,
): SellerMemberPermission[] {
  return [...(permissions ?? SELLER_MEMBER_ROLE_PRESETS[role])];
}

function knownTicks(stored: readonly string[]): SellerMemberPermission[] {
  return SELLER_MEMBER_PERMISSIONS.filter((p) => stored.includes(p));
}

/** One change at a time per shop, so parallel invites cannot pass the limit. */
async function lockShop(tx: Tx, sellerId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('seller_team_' || ${sellerId}))`;
}

/** SD-P6: members and invites still open count together. */
async function assertRoom(tx: Tx, sellerId: string, now: Date): Promise<void> {
  const [members, invites] = await Promise.all([
    tx.sellerMember.count({ where: { sellerId, removedAt: null } }),
    tx.sellerMemberInvite.count({ where: { sellerId, ...OPEN_INVITE, expiresAt: { gt: now } } }),
  ]);
  if (members + invites >= SELLER_TEAM_MAX_MEMBERS) {
    throw new AppError('TEAM_FULL', 409, {
      detail: `a shop can have up to ${SELLER_TEAM_MAX_MEMBERS} members`,
    });
  }
}

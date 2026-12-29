import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { AuthorizationError, Permission, type Actor } from '@shopnetic/auth';
import {
  SELLER_MEMBER_PERMISSIONS,
  SELLER_TEAM_MAX_MEMBERS,
  sellerTeamInviteRequestSchema,
  type SellerMemberPermission,
  type SellerMemberRole,
} from '@shopnetic/contracts';
import { AuditService } from '../audit/audit.service.js';
import { CampaignEntriesService } from '../campaigns/campaign-entries.service.js';
import { CampaignResultsService } from '../campaigns/campaign-results.service.js';
import { AppError } from '../common/app-error.js';
import { loadApiEnv } from '../config/env.js';
import { CouponService } from '../coupons/coupon.service.js';
import { DigitalService } from '../digital/digital.service.js';
import { ActorService } from '../identity/actor.service.js';
import { MailService } from '../identity/mail.service.js';
import { BulkOfferService } from '../inventory/bulk-offer.service.js';
import { LedgerReadService } from '../ledger/ledger-read.service.js';
import { MessagingService } from '../messaging/messaging.service.js';
import { RealtimeTicketService } from '../notifications/realtime-ticket.service.js';
import { OrderDocumentsService } from '../orders/order-documents.service.js';
import { ReturnsService } from '../orders/returns.service.js';
import { SellerOrdersService } from '../orders/seller-orders.service.js';
import { SellerOwnPayoutsService } from '../payment/seller-own-payouts.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SellerReportsService } from '../reports/seller-reports.service.js';
import { QaService } from '../reviews/qa.service.js';
import { ReportsDisputesService } from '../reviews/reports-disputes.service.js';
import { SellerCatalogController } from '../seller/seller-catalog.controller.js';
import { SellerHealthService } from '../seller/seller-health.service.js';
import { SellerService } from '../seller/seller.service.js';
import { ShopPolicyService } from '../seller/shop-policy.service.js';
import { SellerTeamService } from './seller-team.service.js';

/** Writes accounts, shops and members: only on a database whose name contains "scratch". */
const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');

const meta = {};
const P = Permission;

describe.skipIf(!scratch)('Shop team (integration, plan/53 SD5)', () => {
  let prisma: PrismaClient;
  let db: PrismaService;
  let team: SellerTeamService;
  let actors: ActorService;
  let sellers: SellerService;
  const accounts: string[] = [];
  const sellerIds: string[] = [];
  const invites: { to: string; token: string }[] = [];
  const removed: string[] = [];

  beforeAll(() => {
    prisma = getPrismaClient();
    db = prisma as PrismaService;
    const audit = new AuditService(db);
    const mail = Object.assign(Object.create(MailService.prototype) as MailService, {
      sendShopInvite: async (to: string, link: string) => {
        invites.push({ to, token: new URL(link).searchParams.get('token') ?? '' });
      },
      sendShopMemberRemoved: async (to: string) => void removed.push(to),
    });
    const env = loadApiEnv({ NODE_ENV: 'test', DATABASE_URL: process.env['DATABASE_URL'] ?? '' });
    team = new SellerTeamService(db, audit, mail, env);
    actors = new ActorService(db);
    sellers = new SellerService(db, audit);
  });

  afterAll(async () => {
    await prisma.sellerOutbox.deleteMany({ where: { aggregateId: { in: sellerIds } } });
    await prisma.seller.deleteMany({ where: { id: { in: sellerIds } } });
    await prisma.grant.deleteMany({ where: { accountId: { in: accounts } } });
    await prisma.auditEvent.deleteMany({ where: { actorAccountId: { in: accounts } } });
    await prisma.account.deleteMany({ where: { id: { in: accounts } } });
  });

  const newAccount = async (verified = true) => {
    const id = randomUUID();
    accounts.push(id);
    const email = `t-${id}@sd5.test`;
    await prisma.account.create({
      data: {
        id,
        email,
        plane: 'marketplace',
        status: 'active',
        emailVerifiedAt: verified ? new Date() : null,
      },
    });
    return { id, email };
  };
  const actorOf = async (id: string): Promise<Actor> => {
    const actor = await actors.forAccount(id);
    if (!actor) throw new Error('no actor');
    return actor;
  };
  /** An approved shop whose owner holds the real shop-scoped SELLER grant. */
  const newShop = async () => {
    const owner = await newAccount();
    const seller = await prisma.seller.create({
      data: {
        accountId: owner.id,
        legalName: 'SD5 shop',
        country: 'US',
        status: 'approved',
        shop: { create: { slug: `sd5-${owner.id}`, displayName: 'SD5 shop' } },
      },
    });
    sellerIds.push(seller.id);
    const role = await prisma.role.findUniqueOrThrow({ where: { key: 'SELLER' } });
    await prisma.grant.create({
      data: { accountId: owner.id, roleId: role.id, scopeType: 'seller', scopeId: seller.id },
    });
    return { sellerId: seller.id, owner, ownerActor: await actorOf(owner.id) };
  };
  const inviteOf = (email: string, role: SellerMemberRole, permissions?: string[]) =>
    sellerTeamInviteRequestSchema.parse({ email, role, ...(permissions ? { permissions } : {}) });
  const lastToken = (email: string) => invites.filter((i) => i.to === email).at(-1)?.token ?? '';
  const join = async (
    shop: Awaited<ReturnType<typeof newShop>>,
    role: SellerMemberRole,
    permissions?: SellerMemberPermission[],
  ) => {
    const account = await newAccount();
    await team.invite(shop.ownerActor, inviteOf(account.email, role, permissions), meta);
    await team.accept(await actorOf(account.id), lastToken(account.email), meta);
    const row = await prisma.sellerMember.findFirstOrThrow({
      where: { accountId: account.id, removedAt: null },
    });
    return { ...account, memberId: row.id, actor: await actorOf(account.id) };
  };
  const code = (promise: Promise<unknown>) =>
    promise.then(
      () => 'ok',
      (e: unknown) =>
        e instanceof AppError
          ? e.code
          : e instanceof AuthorizationError
            ? 'NO_PERMISSION'
            : String(e),
    );

  it('invite, preview, accept: the member works in the shop, the audit names the real person', async () => {
    const shop = await newShop();
    const account = await newAccount();
    const list = await team.invite(
      shop.ownerActor,
      inviteOf(`  ${account.email.toUpperCase()} `, 'orders'),
      meta,
    );
    expect(list.invites).toMatchObject([{ email: account.email, role: 'orders', expired: false }]);
    const token = lastToken(account.email);
    expect(await team.preview(token)).toMatchObject({ shopName: 'SD5 shop', role: 'orders' });
    const stored = await prisma.sellerMemberInvite.findFirstOrThrow({
      where: { sellerId: shop.sellerId },
    });
    expect(stored.tokenHash).not.toContain(token);

    expect(await team.accept(await actorOf(account.id), token, meta)).toEqual({
      sellerId: shop.sellerId,
    });
    expect(await code(team.preview(token))).toBe('INVITE_ALREADY_ACCEPTED');
    const actor = await actorOf(account.id);
    const mine = await sellers.getForActor(actor);
    expect(mine).toMatchObject({
      id: shop.sellerId,
      accountEmail: null,
      reserveBps: null,
      access: {
        role: 'orders',
        permissions: ['seller.order:fulfil', 'seller:shipments:manage', 'seller:returns:manage'],
      },
    });
    expect(mine).not.toHaveProperty('stripePayouts');
    expect((await sellers.getForActor(shop.ownerActor))?.access?.role).toBe('owner');

    const { items } = await team.activity(shop.ownerActor, { limit: 20 });
    expect(items.map((i) => [i.action, i.actorEmail, i.isOwner])).toEqual([
      ['seller.member_joined', account.email, false],
      ['seller.member_invited', shop.owner.email, true],
    ]);
  });

  it('each seller area opens only with its own permission', async () => {
    const shop = await newShop();
    const none = undefined as never;
    const orders = Object.assign(Object.create(SellerOrdersService.prototype), { prisma: db });
    const returns = Object.assign(Object.create(ReturnsService.prototype), { prisma: db });
    const entries = Object.assign(Object.create(CampaignEntriesService.prototype), { prisma: db });
    const digital = Object.assign(Object.create(DigitalService.prototype), { prisma: db });
    const bulk = Object.assign(Object.create(BulkOfferService.prototype), { prisma: db });
    const docs = Object.assign(Object.create(OrderDocumentsService.prototype), { prisma: db });
    const qa = Object.assign(Object.create(QaService.prototype), { prisma: db });
    const disputes = Object.assign(Object.create(ReportsDisputesService.prototype), { prisma: db });
    const catalog = Object.assign(Object.create(SellerCatalogController.prototype), { sellers });
    const coupons = new CouponService(db, new AuditService(db));
    const health = Object.assign(Object.create(SellerHealthService.prototype), { prisma: db });
    const reports = new SellerReportsService(db);

    const areas: [string, readonly Permission[], (a: Actor) => Promise<unknown>][] = [
      ['orders', [P.SELLER_ORDER_FULFIL], (a) => orders.sellerIdOf(a)],
      [
        'labels',
        [P.SELLER_SHIPMENTS_MANAGE],
        (a) => orders.sellerIdOf(a, P.SELLER_SHIPMENTS_MANAGE),
      ],
      ['packing slip', [P.SELLER_ORDER_FULFIL], (a) => docs.packingSlipForSeller(a, randomUUID())],
      [
        'invoice',
        [P.SELLER_ORDER_FULFIL, P.SELLER_FINANCE_READ],
        (a) => docs.downloadForSeller(a, randomUUID(), randomUUID()),
      ],
      ['returns', [P.SELLER_RETURNS_MANAGE], (a) => returns.sellerIdOf(a)],
      ['disputes', [P.SELLER_RETURNS_MANAGE], (a) => disputes.listSellerDisputes(a)],
      [
        'messages',
        [P.SELLER_MESSAGES_REPLY],
        (a) => new MessagingService(db, none).resolveSellerId(a),
      ],
      ['reviews', [P.SELLER_MESSAGES_REPLY], (a) => qa.listSellerReviews(a, {})],
      ['questions', [P.SELLER_MESSAGES_REPLY], (a) => qa.listSellerQuestions(a, {})],
      ['campaigns', [P.SELLER_CAMPAIGNS_JOIN], (a) => entries.sellerId(a)],
      [
        'campaign results',
        [P.SELLER_CAMPAIGNS_JOIN],
        (a) => new CampaignResultsService(db)['sellerIdFor'](a),
      ],
      ['digital', [P.SELLER_DIGITAL_MANAGE], (a) => digital.sellerOf(a)],
      ['coupons', [P.COUPON_SELLER_MANAGE], (a) => coupons.sellerOf(a)],
      [
        'volume prices',
        [P.SELLER_CATALOG_MANAGE],
        (a) => coupons.sellerOf(a, P.SELLER_CATALOG_MANAGE),
      ],
      ['bulk offers', [P.SELLER_CATALOG_MANAGE], (a) => bulk.resolveTargetSellerId(a)],
      ['offers', [P.SELLER_CATALOG_MANAGE], (a) => catalog.getApprovedSeller(a)],
      ['reports', [P.SELLER_ANALYTICS_READ], (a) => reports.approvedSellerIdOf(a)],
      [
        'money report',
        [P.SELLER_FINANCE_READ],
        (a) => reports.approvedSellerIdOf(a, P.SELLER_FINANCE_READ),
      ],
      ['payouts', [P.SELLER_FINANCE_READ], (a) => new SellerOwnPayoutsService(db).sellerIdOf(a)],
      ['balance', [P.SELLER_FINANCE_READ], (a) => new LedgerReadService(db).sellerBalance(a)],
      [
        'policies',
        [P.SELLER_POLICIES_MANAGE],
        (a) => new ShopPolicyService(db, none).ownSellerId(a),
      ],
      [
        'policy read (new offers start at its handling time)',
        [P.SELLER_POLICIES_MANAGE, P.SELLER_CATALOG_MANAGE],
        (a) => new ShopPolicyService(db, none).ownSellerId(a, P.SELLER_CATALOG_MANAGE),
      ],
      ['health', [P.SELLER_ANALYTICS_READ], (a) => health.sellerIdOf(a)],
      ['appeal', [P.SHOP_MANAGE], (a) => health.sellerIdOf(a, P.SHOP_MANAGE)],
      ['shop settings', [P.SHOP_MANAGE], (a) => sellers.updateMyShop(a, {}, meta)],
    ];
    const members = new Map<Permission, Actor>();
    for (const tick of SELLER_MEMBER_PERMISSIONS.slice(0, SELLER_TEAM_MAX_MEMBERS - 1)) {
      members.set(tick, (await join(shop, 'support', [tick])).actor);
    }
    // The rest on a second shop, because a shop has room for ten.
    const second = await newShop();
    for (const tick of SELLER_MEMBER_PERMISSIONS.slice(SELLER_TEAM_MAX_MEMBERS - 1)) {
      members.set(tick, (await join(second, 'support', [tick])).actor);
    }
    const wrong: string[] = [];
    for (const [name, needs, run] of areas) {
      if ((await code(run(shop.ownerActor))) === 'NO_PERMISSION') wrong.push(`${name}: owner`);
      for (const [tick, actor] of members) {
        const refused = (await code(run(actor))) === 'NO_PERMISSION';
        if (refused === needs.includes(tick)) wrong.push(`${name}: ${tick}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it('the catalog tick also opens the offer, stock and proposal checks, for this shop only', async () => {
    const shop = await newShop();
    const { actor } = await join(shop, 'catalog');
    expect(actor.grants.at(-1)).toMatchObject({ scopeType: 'seller', scopeId: shop.sellerId });
    expect(actor.grants.at(-1)?.permissions).toEqual(
      expect.arrayContaining([P.OFFER_MANAGE, P.INVENTORY_MANAGE, P.PRODUCT_PROPOSE]),
    );
  });

  it('members never manage the team, and never open their own shop', async () => {
    const shop = await newShop();
    const { actor } = await join(shop, 'manager');
    expect(await code(team.list(actor))).toBe('SELLER_OWNER_ONLY');
    expect(await code(team.invite(actor, inviteOf('x@sd5.test', 'support'), meta))).toBe(
      'SELLER_OWNER_ONLY',
    );
    const register = sellers.registerSelf(
      {
        legalName: 'Mine',
        type: 'individual',
        country: 'US',
        businessAddress: {} as never,
        shop: { slug: `own-${actor.accountId}`, displayName: 'Mine' },
      },
      actor,
      meta,
    );
    expect(await code(register)).toBe('TEAM_ACCOUNT_HAS_SHOP');
  });

  it('accept refuses the wrong or unverified email, an owner, and a member of another shop', async () => {
    const [shop, other] = [await newShop(), await newShop()];
    const invited = await newAccount(false);
    await team.invite(shop.ownerActor, inviteOf(invited.email, 'finance'), meta);
    const token = lastToken(invited.email);
    const stranger = await newAccount();
    expect(await code(team.accept(await actorOf(stranger.id), token, meta))).toBe(
      'TEAM_INVITE_WRONG_ACCOUNT',
    );
    expect(await code(team.accept(await actorOf(invited.id), token, meta))).toBe(
      'TEAM_INVITE_WRONG_ACCOUNT',
    );
    await team.invite(shop.ownerActor, inviteOf(other.owner.email, 'finance'), meta);
    expect(await code(team.accept(other.ownerActor, lastToken(other.owner.email), meta))).toBe(
      'TEAM_ACCOUNT_HAS_SHOP',
    );
    const elsewhere = await join(other, 'support');
    await team.invite(shop.ownerActor, inviteOf(elsewhere.email, 'finance'), meta);
    expect(await code(team.accept(elsewhere.actor, lastToken(elsewhere.email), meta))).toBe(
      'TEAM_ACCOUNT_HAS_SHOP',
    );
  });

  it('expired, cancelled, replaced and resent links; double accept makes one member', async () => {
    const shop = await newShop();
    const a = await newAccount();
    const actor = await actorOf(a.id);
    await team.invite(shop.ownerActor, inviteOf(a.email, 'support'), meta);
    const first = lastToken(a.email);
    const later = new Date(Date.now() + 8 * 24 * 3600 * 1000);
    expect(await code(team.accept(actor, first, meta, later))).toBe('INVITE_EXPIRED');
    const list = await team.invite(shop.ownerActor, inviteOf(a.email, 'orders'), meta);
    expect(list.invites).toHaveLength(1);
    expect(await code(team.preview(first))).toBe('INVITE_INVALID');
    const second = lastToken(a.email);
    const inviteId = list.invites[0]?.id ?? '';
    await team.resendInvite(shop.ownerActor, inviteId, meta);
    expect(await code(team.preview(second))).toBe('INVITE_INVALID');
    const third = lastToken(a.email);
    const both = await Promise.all([
      code(team.accept(actor, third, meta)),
      code(team.accept(actor, third, meta)),
    ]);
    expect(both.sort()).toEqual(['INVITE_ALREADY_ACCEPTED', 'ok']);
    expect(await prisma.sellerMember.count({ where: { accountId: a.id } })).toBe(1);
    expect(await code(team.invite(shop.ownerActor, inviteOf(a.email, 'support'), meta))).toBe(
      'TEAM_ALREADY_MEMBER',
    );
    await team.invite(shop.ownerActor, inviteOf('gone@sd5.test', 'support'), meta);
    const open = (await team.list(shop.ownerActor)).invites[0]?.id ?? '';
    expect(await code(team.cancelInvite((await newShop()).ownerActor, open, meta))).toBe(
      'TEAM_MEMBER_NOT_FOUND',
    );
    await team.cancelInvite(shop.ownerActor, open, meta);
    expect(await code(team.preview(lastToken('gone@sd5.test')))).toBe('INVITE_INVALID');
  });

  it('ten members and open invites at most, also with parallel invites', async () => {
    const shop = await newShop();
    const results = await Promise.all(
      Array.from({ length: SELLER_TEAM_MAX_MEMBERS + 2 }, (_, i) =>
        code(team.invite(shop.ownerActor, inviteOf(`full-${i}@sd5.test`, 'support'), meta)),
      ),
    );
    expect(results.filter((r) => r === 'ok')).toHaveLength(SELLER_TEAM_MAX_MEMBERS);
    expect(results.filter((r) => r === 'TEAM_FULL')).toHaveLength(2);
  });

  it('changing ticks and removing a member work on the next request; stale edits are 409', async () => {
    const shop = await newShop();
    const m = await join(shop, 'finance');
    const orders = Object.assign(Object.create(SellerOrdersService.prototype), { prisma: db });
    const before = (await team.list(shop.ownerActor)).members[0];
    const edit = {
      role: 'orders' as const,
      permissions: ['seller.order:fulfil' as const],
      expectedUpdatedAt: before?.updatedAt ?? '',
    };
    expect(await code(orders.sellerIdOf(await actorOf(m.id)))).toBe('NO_PERMISSION');
    await team.updateMember(shop.ownerActor, m.memberId, edit, meta);
    expect(await code(orders.sellerIdOf(await actorOf(m.id)))).toBe('ok');
    expect(await code(team.updateMember(shop.ownerActor, m.memberId, edit, meta))).toBe('CONFLICT');

    await team.removeMember(shop.ownerActor, m.memberId, meta);
    expect(removed).toContain(m.email);
    const after = await actorOf(m.id);
    expect(after.grants).toEqual([]);
    expect(await code(orders.sellerIdOf(after))).toBe('SELLER_NOT_FOUND');
    expect(await sellers.getForActor(after)).toBeNull();
    const signedIn = { isSignedIn: async () => true } as never;
    const ticket = new RealtimeTicketService(vi.fn() as never, db, signedIn);
    expect(await code(ticket.issue(after, randomUUID(), 'seller'))).toBe('FORBIDDEN');
    expect(await code(team.removeMember(shop.ownerActor, m.memberId, meta))).toBe(
      'TEAM_MEMBER_NOT_FOUND',
    );
  });

  it('a suspended shop leaves members what the owner keeps; a closed shop ends the team', async () => {
    const shop = await newShop();
    const m = await join(shop, 'manager');
    const staff = await newAccount();
    const staffActor: Actor = { accountId: staff.id, plane: 'staff', grants: [] };
    const reason = 'test reason';
    await sellers.updateStatus(shop.sellerId, { status: 'suspended', reason }, staffActor, meta);
    expect((await actorOf(m.id)).grants.at(-1)?.permissions.sort()).toEqual(
      [
        P.SELLER_ANALYTICS_READ,
        P.SELLER_FINANCE_READ,
        P.SELLER_ORDER_FULFIL,
        P.SELLER_SHIPMENTS_MANAGE,
      ].sort(),
    );
    const suspendedOwner = await actorOf(shop.owner.id);
    expect((await team.list(suspendedOwner)).members).toHaveLength(1);
    expect(await code(team.invite(suspendedOwner, inviteOf('z@sd5.test', 'support'), meta))).toBe(
      'SELLER_NOT_APPROVED',
    );
    await sellers.updateStatus(shop.sellerId, { status: 'offboarding', reason }, staffActor, meta);
    await sellers.updateStatus(shop.sellerId, { status: 'closed', reason }, staffActor, meta);
    expect((await actorOf(m.id)).grants).toEqual([]);
    expect(
      await prisma.sellerMember.count({ where: { sellerId: shop.sellerId, removedAt: null } }),
    ).toBe(0);
  });

  it("team activity hides a member's own shopping and what they did before joining or after leaving", async () => {
    const shop = await newShop();
    const m = await join(shop, 'orders');
    const audit = new AuditService(db);
    const at = (action: string, targetType: string, createdAt = new Date()) =>
      prisma.auditEvent.create({
        data: { actorAccountId: m.id, action, targetType, targetId: randomUUID(), createdAt },
      });
    await at('identity.address_created', 'address');
    await at('orders.order_placed', 'order');
    await at('orders.suborder_cancelled', 'sub_order'); // their own parcel at another shop
    await at('stock.update', 'stock', new Date(Date.now() - 86_400_000));
    await at('offer.create', 'offer');
    await at('warehouse.update', 'warehouse');
    await at('inventory.bulk_import_queued', 'bulk_import');
    await team.removeMember(shop.ownerActor, m.memberId, meta);
    await audit.record({ actorAccountId: m.id, action: 'warehouse.create' });
    const { items } = await team.activity(shop.ownerActor, { limit: 50 });
    expect(items.map((i) => i.action).sort()).toEqual([
      'inventory.bulk_import_queued',
      'offer.create',
      'seller.member_invited',
      'seller.member_joined',
      'seller.member_removed',
      'warehouse.update',
    ]);
    // Hidden rows make a page shorter, never skipped or repeated.
    const paged: string[] = [];
    let cursor: string | undefined;
    do {
      const res = await team.activity(shop.ownerActor, { limit: 2, ...(cursor ? { cursor } : {}) });
      paged.push(...res.items.map((r) => r.id));
      cursor = res.nextCursor ?? undefined;
    } while (cursor);
    expect(paged).toEqual(items.map((r) => r.id));
  });
});

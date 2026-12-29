import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import {
  adminBuyerActionInputSchema,
  anonymizedEmail,
  type AdminBuyerActionInput,
} from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import { FakePaymentProvider, adjustPoints } from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { BuyerActiveGuard } from '../auth/buyer-active.guard.js';
import { ActorService } from '../identity/actor.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { StockService } from '../inventory/stock.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AdminBuyersService } from './admin-buyers.service.js';
import { BuyerDeletionController } from '../identity/buyer-deletion.controller.js';
import { cancelDeletion, requestDeletion } from '../identity/buyer-deletion.js';
import { loadApiEnv } from '../config/env.js';
import { JwksService } from '../crypto/jwks.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { AccessTokenService } from '../identity/access-token.service.js';
import { IdentityService } from '../identity/identity.service.js';
import { MailService } from '../identity/mail.service.js';
import { PasswordService } from '../identity/password.service.js';
import { SignInLimitService } from '../identity/sign-in-limit.service.js';
import { SessionService } from '../identity/session.service.js';
import { VerificationService } from '../identity/verification.service.js';
import { MailQueueService } from '../queue/mail-queue.service.js';
import { RedisService } from '../redis/redis.service.js';
import { StorageService } from '../storage/storage.service.js';

const url = process.env['DATABASE_URL'];
const mayUseDb =
  url !== undefined && (process.env['CI'] === 'true' || new URL(url).pathname.includes('scratch'));

function staff(role: Role): Actor {
  return {
    accountId: randomUUID(),
    plane: 'staff',
    grants: [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
  };
}

describe.skipIf(!mayUseDb)('Admin buyers (integration, plan/43 BM1)', () => {
  let prisma: PrismaClient;
  let service: AdminBuyersService;
  let actors: ActorService;
  let guard: BuyerActiveGuard;
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const meta = { correlationId: `itest-${stamp}` };
  const serviceAdmin = staff(Role.SERVICE_ADMIN);
  const admin = staff(Role.ADMIN);
  const superAdmin = staff(Role.SUPER_ADMIN);
  const storage = new StorageService(
    loadApiEnv({
      NODE_ENV: 'test',
      DATABASE_URL: url ?? 'postgresql://localhost/unused',
      STORAGE_HMAC_SECRET: 'test-storage-hmac-secret-32-chars-long',
    }),
  );

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    const provider = new FakePaymentProvider();
    provider.onModuleInit();
    service = new AdminBuyersService(
      pr,
      new PaymentOperationsService(pr, provider),
      new StockService(pr, new AuditService(pr), new BuyboxService(pr)),
      storage,
    );
    actors = new ActorService(pr);
    guard = new BuyerActiveGuard(pr);
    // Staff accounts so audit rows can point at them.
    for (const s of [serviceAdmin, admin, superAdmin]) {
      await prisma.account.create({
        data: { id: s.accountId, email: `itest-buyers-${s.accountId}@test.local`, plane: 'staff' },
      });
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function newBuyer(opts: { seller?: boolean } = {}) {
    const account = await prisma.account.create({
      data: { email: `itest-buyer-${randomUUID()}@test.local`, plane: 'marketplace' },
    });
    const role = await prisma.role.findUniqueOrThrow({ where: { key: Role.BUYER } });
    await prisma.grant.create({
      data: { accountId: account.id, roleId: role.id, scopeType: 'self' },
    });
    if (opts.seller) {
      const sellerRole = await prisma.role.findUniqueOrThrow({ where: { key: Role.SELLER } });
      await prisma.grant.create({
        data: { accountId: account.id, roleId: sellerRole.id, scopeType: 'self' },
      });
    }
    await prisma.session.create({
      data: {
        accountId: account.id,
        familyId: randomUUID(),
        refreshTokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    return account;
  }

  /** An order with one pending parcel and one parcel on the way. */
  async function orderOf(accountId: string) {
    const order = await prisma.order.create({
      data: {
        orderNumber: `IT-${randomUUID().slice(0, 18)}`,
        accountId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        itemsSubtotalMinor: 4000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 4000n,
        shippingAddress: {},
        subOrders: {
          create: [
            {
              sellerId: randomUUID(),
              sellerNameSnapshot: 'Pending Shop',
              status: 'pending',
              itemsSubtotalMinor: 2000n,
              shippingMinor: 0n,
              taxMinor: 0n,
              totalMinor: 2000n,
              commissionBps: 1000,
              commissionMinor: 200n,
            },
            {
              sellerId: randomUUID(),
              sellerNameSnapshot: 'On The Way Shop',
              status: 'picked_up',
              itemsSubtotalMinor: 2000n,
              shippingMinor: 0n,
              taxMinor: 0n,
              totalMinor: 2000n,
              commissionBps: 1000,
              commissionMinor: 200n,
            },
          ],
        },
      },
      include: { subOrders: true },
    });
    return order;
  }

  const input = (over: Partial<AdminBuyerActionInput> & { expectedUpdatedAt: string }) =>
    adminBuyerActionInputSchema.parse({ action: 'suspend', reason: 'itest reason', ...over });

  const guardCtx = (accountId: string) => new ExecutionContextHost([{ actor: { accountId } }]);

  it('suspend a buyer without a seller: signed out, no actor, audit and outbox (BM-D1, BM-D9)', async () => {
    const buyer = await newBuyer();
    const detail = await service.get(serviceAdmin, buyer.id);
    expect(detail.status).toBe('active');
    expect(detail.allowedActions).toEqual(['suspend']);
    expect(detail.activeSessions).toBe(1);

    const after = await service.act(
      serviceAdmin,
      buyer.id,
      input({ expectedUpdatedAt: detail.updatedAt, noteToBuyer: 'Please call us' }),
      meta,
    );
    expect(after.status).toBe('suspended');
    expect(after.activeSessions).toBe(0);
    expect(after.allowedActions).toEqual(['reinstate']);
    expect(after.history[0]).toMatchObject({
      action: 'suspend',
      from: 'active',
      to: 'suspended',
      reason: 'itest reason',
      noteToBuyer: 'Please call us',
    });
    expect(await actors.forAccount(buyer.id)).toBeNull();

    const outbox = await prisma.outbox.findFirstOrThrow({
      where: { aggregateId: buyer.id, eventType: DomainEvent.BUYER_STATUS_CHANGED },
    });
    expect(outbox.payload).toEqual({
      accountId: buyer.id,
      action: 'suspend',
      from: 'active',
      to: 'suspended',
      noteToBuyer: 'Please call us',
    });

    // Reinstate gives the actor back (new sign-in needed; old sessions stay ended).
    const back = await service.act(
      serviceAdmin,
      buyer.id,
      input({ action: 'reinstate', expectedUpdatedAt: after.updatedAt }),
      meta,
    );
    expect(back.status).toBe('active');
    expect(await actors.forAccount(buyer.id)).not.toBeNull();
  });

  it('a seller account blocked as a buyer keeps its sessions and actor, but cannot buy (BM-D7)', async () => {
    const owner = await newBuyer({ seller: true });
    const before = await service.get(admin, owner.id);
    const after = await service.act(
      admin,
      owner.id,
      input({ expectedUpdatedAt: before.updatedAt }),
      meta,
    );
    expect(after.activeSessions).toBe(1);
    expect(await actors.forAccount(owner.id)).not.toBeNull();
    await expect(guard.canActivate(guardCtx(owner.id))).rejects.toMatchObject({
      code: 'BUYER_BLOCKED',
      status: 403,
    });
    const active = await newBuyer();
    await expect(guard.canActivate(guardCtx(active.id))).resolves.toBe(true);
  });

  it('cancels only parcels before pickup when asked, and only lists open ones (BM-D2)', async () => {
    const buyer = await newBuyer();
    const order = await orderOf(buyer.id);
    const detail = await service.get(admin, buyer.id);
    expect(detail.openParcels.map((p) => [p.sellerName, p.canCancel])).toEqual([
      ['Pending Shop', true],
      ['On The Way Shop', false],
    ]);

    const after = await service.act(
      admin,
      buyer.id,
      input({ expectedUpdatedAt: detail.updatedAt, cancelOpenParcels: true }),
      meta,
    );
    const statuses = await prisma.subOrder.findMany({
      where: { orderId: order.id },
      orderBy: { sellerNameSnapshot: 'asc' },
      select: { sellerNameSnapshot: true, status: true, cancelReason: true },
    });
    expect(statuses).toEqual([
      { sellerNameSnapshot: 'On The Way Shop', status: 'picked_up', cancelReason: null },
      { sellerNameSnapshot: 'Pending Shop', status: 'cancelled', cancelReason: 'other' },
    ]);
    expect(after.history[0]?.cancelledParcels).toBe(1);
    expect(after.openParcels.map((p) => p.sellerName)).toEqual(['On The Way Shop']);
  });

  it('without the box ticked no parcel is cancelled', async () => {
    const buyer = await newBuyer();
    const order = await orderOf(buyer.id);
    const detail = await service.get(admin, buyer.id);
    await service.act(admin, buyer.id, input({ expectedUpdatedAt: detail.updatedAt }), meta);
    expect(await prisma.subOrder.count({ where: { orderId: order.id, status: 'cancelled' } })).toBe(
      0,
    );
  });

  it('only Super Admin bans and lifts a ban; wrong status and stale data are refused', async () => {
    const buyer = await newBuyer();
    const detail = await service.get(admin, buyer.id);
    expect(detail.allowedActions).toEqual(['suspend']);
    await expect(
      service.act(
        admin,
        buyer.id,
        input({ action: 'ban', expectedUpdatedAt: detail.updatedAt }),
        meta,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await service.get(superAdmin, buyer.id)).allowedActions).toEqual(['suspend', 'ban']);

    await expect(
      service.act(
        superAdmin,
        buyer.id,
        input({ action: 'reinstate', expectedUpdatedAt: detail.updatedAt }),
        meta,
      ),
    ).rejects.toMatchObject({ code: 'BUYER_STATUS_INVALID', status: 409 });
    await expect(
      service.act(
        superAdmin,
        buyer.id,
        input({ action: 'ban', expectedUpdatedAt: '2020-01-01T00:00:00.000Z' }),
        meta,
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });

    const banned = await service.act(
      superAdmin,
      buyer.id,
      input({ action: 'ban', expectedUpdatedAt: detail.updatedAt }),
      meta,
    );
    expect(banned.status).toBe('banned');
    expect(banned.allowedActions).toEqual(['unban']);
    expect((await service.get(admin, buyer.id)).allowedActions).toEqual([]);
    const open = await service.act(
      superAdmin,
      buyer.id,
      input({ action: 'unban', expectedUpdatedAt: banned.updatedAt }),
      meta,
    );
    expect(open.status).toBe('active');
  });

  it('Saved addresses counts only addresses the buyer has not deleted', async () => {
    const buyer = await newBuyer();
    const base = {
      accountId: buyer.id,
      fullName: 'Count Itest',
      line1: '1 Main',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
    };
    await prisma.address.create({ data: { ...base, isDefault: true } });
    await prisma.address.create({ data: { ...base, deletedAt: new Date() } });
    expect((await service.get(admin, buyer.id)).addressCount).toBe(1);
  });

  it('two staff at once: exactly one wins', async () => {
    const buyer = await newBuyer();
    const detail = await service.get(admin, buyer.id);
    const results = await Promise.allSettled([
      service.act(admin, buyer.id, input({ expectedUpdatedAt: detail.updatedAt }), meta),
      service.act(serviceAdmin, buyer.id, input({ expectedUpdatedAt: detail.updatedAt }), meta),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      await prisma.auditEvent.count({ where: { targetType: 'buyer', targetId: buyer.id } }),
    ).toBe(1);
  });

  it('lists and searches by email, address name and order number, with status filter', async () => {
    const buyer = await newBuyer();
    await prisma.address.create({
      data: {
        accountId: buyer.id,
        fullName: `Zed Itest ${stamp}`,
        line1: '1 Main',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
        country: 'US',
        isDefault: true,
      },
    });
    const order = await orderOf(buyer.id);
    for (const q of [buyer.email, `Zed Itest ${stamp}`, order.orderNumber]) {
      const page = await service.list({ q, limit: 20 });
      expect(page.data.map((b) => b.id)).toContain(buyer.id);
    }
    const row = (await service.list({ q: buyer.email, limit: 20 })).data[0];
    expect(row).toMatchObject({ name: `Zed Itest ${stamp}`, orderCount: 1, status: 'active' });
    expect((await service.list({ q: buyer.email, status: 'banned', limit: 20 })).data).toEqual([]);

    // The exact email comes first even when newer accounts contain the same text, and only once.
    const older = await prisma.account.create({
      data: { email: `a-${buyer.email}`, plane: 'marketplace' },
    });
    const newer = await prisma.account.create({
      data: { email: `b-${buyer.email}`, plane: 'marketplace' },
    });
    const first = await service.list({ q: buyer.email.toUpperCase(), limit: 1 });
    expect(first.data.map((b) => b.id)).toEqual([buyer.id, newer.id]);
    expect(first.nextCursor).toBe(newer.id);
    const next = await service.list({ q: buyer.email, limit: 1, cursor: newer.id });
    expect(next.data.map((b) => b.id)).toEqual([older.id]);
  });

  it('a deleted address or a closed shop is not searched and not shown', async () => {
    const owner = await newBuyer({ seller: true });
    const seller = await prisma.seller.create({
      data: { accountId: owner.id, legalName: `Gone Shop ${stamp}`, country: 'US' },
    });
    const fullName = `Gone Itest ${stamp}`;
    const address = await prisma.address.create({
      data: {
        accountId: owner.id,
        fullName,
        line1: '1 Main',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
        country: 'US',
      },
    });
    const found = async (q: string) => (await service.list({ q, limit: 20 })).data;
    const before = (await found(fullName))[0];
    expect(before).toMatchObject({
      id: owner.id,
      name: fullName,
      sellerName: `Gone Shop ${stamp}`,
    });

    await prisma.address.update({ where: { id: address.id }, data: { deletedAt: new Date() } });
    await prisma.seller.update({
      where: { id: seller.id },
      data: { deletedAt: new Date() },
    });
    expect(await found(fullName)).toEqual([]);
    expect((await found(owner.email))[0]).toMatchObject({ name: null, sellerName: null });
    await prisma.seller.delete({ where: { id: seller.id } });
  });

  it('sign-in: refused for a blocked buyer, allowed for a blocked seller account (BM-D9)', async () => {
    const env = loadApiEnv({
      NODE_ENV: 'test',
      DATABASE_URL: url ?? '',
      REDIS_URL: process.env['REDIS_URL'] ?? 'redis://localhost:6380',
    });
    const pr = prisma as PrismaService;
    const redis = new RedisService(env);
    await redis.onModuleInit();
    const jwks = new JwksService(env);
    await jwks.onModuleInit();
    const accessTokens = new AccessTokenService(env, jwks);
    const audit = new AuditService(pr);
    const passwords = new PasswordService(env);
    const identity = new IdentityService(
      pr,
      env,
      passwords,
      new VerificationService(pr, env),
      new MailService(new MailQueueService(env)),
      new SessionService(pr, env, audit, redis, new SecretBoxService(env), accessTokens),
      accessTokens,
      audit,
      new SignInLimitService(redis, env),
    );
    const hash = await passwords.hash('12345678');
    const signIn = async (seller: boolean, status: 'suspended' | 'banned') => {
      const a = await newBuyer({ seller });
      await prisma.credential.create({ data: { accountId: a.id, passwordHash: hash } });
      await prisma.account.update({
        where: { id: a.id },
        data: { buyerStatus: status, emailVerifiedAt: new Date() },
      });
      return identity.login({ email: a.email, password: '12345678' }, {});
    };
    try {
      await expect(signIn(false, 'suspended')).rejects.toMatchObject({
        code: 'ACCOUNT_SUSPENDED',
        status: 403,
      });
      await expect(signIn(false, 'banned')).rejects.toMatchObject({ code: 'ACCOUNT_BANNED' });
      const ok = await signIn(true, 'banned');
      expect(ok.tokens.accessToken).toBeTruthy();
    } finally {
      await redis.onModuleDestroy();
    }
  });
  describe('anonymize (BM3, BM-D3, BM-D10)', () => {
    const address = {
      fullName: 'Ana Private',
      line1: '9 Secret Lane',
      line2: 'Apt 4',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
      phone: '+15125550100',
    };

    it('clears personal data, keeps orders and the ledger, expires points', async () => {
      const buyer = await newBuyer();
      await prisma.account.update({ where: { id: buyer.id }, data: { phone: '+15125550100' } });
      await prisma.credential.create({ data: { accountId: buyer.id, passwordHash: 'x' } });
      await prisma.address.create({ data: { accountId: buyer.id, ...address, isDefault: true } });
      const order = await orderOf(buyer.id);
      await prisma.order.update({
        where: { id: order.id },
        data: { shippingAddress: { id: randomUUID(), accountId: buyer.id, ...address } },
      });
      // Both parcels final, so nothing blocks.
      await prisma.subOrder.updateMany({
        where: { orderId: order.id },
        data: { status: 'delivered' },
      });
      await prisma.cart.create({ data: { accountId: buyer.id, currency: 'USD' } });
      // plan/33 TX-T17: the exempt reason can hold a certificate number; anonymize clears it.
      await prisma.account.update({
        where: { id: buyer.id },
        data: {
          taxExemptReason: 'Resale certificate R-123',
          taxExemptUntil: null,
          taxExemptSetBy: admin.accountId,
          taxExemptSetAt: new Date(),
        },
      });
      await prisma.pushSubscription.create({
        data: {
          accountId: buyer.id,
          endpoint: `https://push.test/${randomUUID()}`,
          p256dh: 'k',
          auth: 'a',
        },
      });
      await prisma.$transaction((tx) =>
        adjustPoints(tx, {
          accountId: buyer.id,
          points: 120,
          staffAccountId: superAdmin.accountId,
          reason: 'itest goodwill',
        }),
      );

      const detail = await service.get(superAdmin, buyer.id);
      expect(detail.canAnonymize).toBe(true);
      expect(detail.anonymizeBlockers).toEqual([]);
      expect((await service.get(admin, buyer.id)).canAnonymize).toBe(false);

      const after = await service.anonymize(
        superAdmin,
        buyer.id,
        {
          reason: 'GDPR request',
          confirmEmail: buyer.email.toUpperCase(),
          expectedUpdatedAt: detail.updatedAt,
        },
        meta,
      );
      expect(after).toMatchObject({
        email: anonymizedEmail(buyer.id),
        status: 'anonymized',
        phone: null,
        points: 0,
        name: null,
        addressCount: 0,
        activeSessions: 0,
        orderCount: 1,
        canAnonymize: false,
        allowedActions: [],
      });
      expect(after.history[0]).toMatchObject({
        action: 'anonymize',
        from: 'active',
        to: 'anonymized',
        reason: 'GDPR request',
      });

      const account = await prisma.account.findUniqueOrThrow({ where: { id: buyer.id } });
      expect(account.status).toBe('anonymized');
      expect(account.taxExemptReason).toBeNull();
      expect(account.taxExemptSetBy).toBeNull();
      expect(after.taxExempt).toBeNull();
      expect(await prisma.credential.count({ where: { accountId: buyer.id } })).toBe(0);
      expect(await prisma.session.count({ where: { accountId: buyer.id } })).toBe(0);
      expect(await prisma.cart.count({ where: { accountId: buyer.id } })).toBe(0);
      expect(await prisma.pushSubscription.count({ where: { accountId: buyer.id } })).toBe(0);
      const kept = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(kept.grandTotalMinor).toBe(4000n);
      expect(kept.shippingAddress).toMatchObject({
        fullName: '',
        line1: '',
        line2: null,
        phone: null,
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
        country: 'US',
      });
      const expired = await prisma.pointsEntry.findMany({
        where: { accountId: buyer.id, kind: 'expire' },
      });
      expect(expired.map((e) => e.points)).toEqual([-120]);
      const journal = await prisma.ledgerJournal.findFirst({
        where: { type: 'points_expire', refId: expired[0]?.id ?? '' },
      });
      expect(journal).not.toBeNull();
      expect(await actors.forAccount(buyer.id)).toBeNull();

      // The audit row keeps counts, never the old email or name.
      const audit = await prisma.auditEvent.findFirstOrThrow({
        where: { targetId: buyer.id, action: 'buyer.anonymized' },
      });
      expect(JSON.stringify(audit)).not.toContain(buyer.email);
      expect(JSON.stringify(audit)).not.toContain('Ana Private');

      // Final: a second anonymize is refused.
      await expect(
        service.anonymize(
          superAdmin,
          buyer.id,
          { reason: 'again', confirmEmail: after.email, expectedUpdatedAt: after.updatedAt },
          meta,
        ),
      ).rejects.toMatchObject({ code: 'BUYER_STATUS_INVALID', status: 409 });
    });

    it('messages: files, blocks and limits go, the text and the seller files stay (plan/48 MS-P3)', async () => {
      const buyer = await newBuyer();
      const shopOwner = await newBuyer();
      const seller = await prisma.seller.create({
        data: {
          accountId: shopOwner.id,
          legalName: `itest ${shopOwner.id}`,
          country: 'US',
          status: 'approved',
        },
      });
      const thread = await prisma.messageThread.create({
        data: { kind: 'pre_sale', buyerAccountId: buyer.id, sellerId: seller.id },
      });
      const file = (name: string) => ({
        storageKey: `messages/${thread.id}/${name}`,
        mime: 'image/png',
        bytes: 10,
        originalName: name,
      });
      const mine = await prisma.message.create({
        data: {
          threadId: thread.id,
          senderKind: 'buyer',
          senderAccountId: buyer.id,
          body: 'Is it waterproof?',
          attachments: { create: [file('b1.png'), file('b2.png')] },
        },
      });
      const theirs = await prisma.message.create({
        data: {
          threadId: thread.id,
          senderKind: 'seller',
          senderAccountId: shopOwner.id,
          body: 'Yes',
          attachments: { create: file('s1.png') },
        },
      });
      await prisma.messagingBlock.create({
        data: { sellerId: seller.id, buyerAccountId: buyer.id, createdBy: shopOwner.id },
      });
      await prisma.messagingRestriction.create({
        data: { accountId: buyer.id, reason: 'Rude messages', createdBy: admin.accountId },
      });

      const deleteFile = vi.spyOn(storage, 'deleteFile').mockResolvedValue(true);
      const detail = await service.get(superAdmin, buyer.id);
      await service.anonymize(
        superAdmin,
        buyer.id,
        {
          reason: 'GDPR request',
          confirmEmail: buyer.email,
          expectedUpdatedAt: detail.updatedAt,
        },
        meta,
      );
      expect(deleteFile.mock.calls.map(([key]) => key).sort()).toEqual([
        `messages/${thread.id}/b1.png`,
        `messages/${thread.id}/b2.png`,
      ]);
      deleteFile.mockRestore();
      const attachmentsOf = (messageId: string) =>
        prisma.messageAttachment.count({ where: { messageId } });
      expect(await attachmentsOf(mine.id)).toBe(0);
      expect(await attachmentsOf(theirs.id)).toBe(1);
      const kept = await prisma.message.findUniqueOrThrow({ where: { id: mine.id } });
      expect(kept.body).toBe('Is it waterproof?');
      expect(await prisma.messagingBlock.count({ where: { buyerAccountId: buyer.id } })).toBe(0);
      expect(await prisma.messagingRestriction.count({ where: { accountId: buyer.id } })).toBe(0);
    });

    it('refused while a parcel or dispute is open, for a seller owner, a wrong email or a non-Super Admin', async () => {
      const buyer = await newBuyer();
      const order = await orderOf(buyer.id);
      let detail = await service.get(superAdmin, buyer.id);
      expect(detail.anonymizeBlockers).toEqual(['open_parcels']);
      const go = (over: { confirmEmail?: string; actor?: Actor } = {}) =>
        service.anonymize(
          over.actor ?? superAdmin,
          buyer.id,
          {
            reason: 'GDPR request',
            confirmEmail: over.confirmEmail ?? buyer.email,
            expectedUpdatedAt: detail.updatedAt,
          },
          meta,
        );
      await expect(go()).rejects.toMatchObject({ code: 'BUYER_ANONYMIZE_BLOCKED', status: 409 });
      await expect(go({ actor: admin })).rejects.toMatchObject({ code: 'FORBIDDEN' });

      await prisma.subOrder.updateMany({
        where: { orderId: order.id },
        data: { status: 'delivered' },
      });
      const sub = order.subOrders[0];
      if (!sub) throw new Error('no parcel');
      await prisma.disputeCase.create({
        data: {
          caseNumber: `IT-D-${randomUUID().slice(0, 12)}`,
          orderId: order.id,
          subOrderId: sub.id,
          buyerAccountId: buyer.id,
          sellerId: sub.sellerId,
          claimReason: 'damaged',
          disputedAmountMinor: 2000n,
          sellerDeadlineAt: new Date(Date.now() + 86_400_000),
        },
      });
      detail = await service.get(superAdmin, buyer.id);
      expect(detail.anonymizeBlockers).toEqual(['open_disputes']);
      await expect(go()).rejects.toMatchObject({ code: 'BUYER_ANONYMIZE_BLOCKED' });
      await prisma.disputeCase.updateMany({
        where: { buyerAccountId: buyer.id },
        data: { status: 'withdrawn' },
      });

      await expect(go({ confirmEmail: 'someone@else.test' })).rejects.toMatchObject({
        code: 'BUYER_CONFIRM_MISMATCH',
        status: 422,
      });
      // Nothing was cleared by the refused tries.
      expect((await prisma.account.findUniqueOrThrow({ where: { id: buyer.id } })).email).toBe(
        buyer.email,
      );

      const owner = await newBuyer({ seller: true });
      await prisma.seller.create({
        data: {
          accountId: owner.id,
          legalName: 'Itest Shop LLC',
          country: 'US',
          status: 'approved',
        },
      });
      expect((await service.get(superAdmin, owner.id)).anonymizeBlockers).toEqual(['owns_seller']);
      await prisma.seller.update({ where: { accountId: owner.id }, data: { status: 'closed' } });
      expect((await service.get(superAdmin, owner.id)).anonymizeBlockers).toEqual([]);
    });
  });
  describe('self-serve deletion (BM3b, BM-D4)', () => {
    async function identityKit() {
      const env = loadApiEnv({
        NODE_ENV: 'test',
        DATABASE_URL: url ?? '',
        REDIS_URL: process.env['REDIS_URL'] ?? 'redis://localhost:6380',
      });
      const pr = prisma as PrismaService;
      const redis = new RedisService(env);
      await redis.onModuleInit();
      const jwks = new JwksService(env);
      await jwks.onModuleInit();
      const accessTokens = new AccessTokenService(env, jwks);
      const audit = new AuditService(pr);
      const passwords = new PasswordService(env);
      const identity = new IdentityService(
        pr,
        env,
        passwords,
        new VerificationService(pr, env),
        new MailService(new MailQueueService(env)),
        new SessionService(pr, env, audit, redis, new SecretBoxService(env), accessTokens),
        accessTokens,
        audit,
        new SignInLimitService(redis, env),
      );
      return { identity, passwords, redis };
    }

    it('request: scheduled in 7 days, signed out, audit and outbox; sign-in asks, keep cancels', async () => {
      const kit = await identityKit();
      try {
        const buyer = await newBuyer();
        const hash = await kit.passwords.hash('12345678');
        await prisma.credential.create({ data: { accountId: buyer.id, passwordHash: hash } });
        await prisma.account.update({
          where: { id: buyer.id },
          data: { emailVerifiedAt: new Date() },
        });
        const controller = new BuyerDeletionController(prisma as PrismaService, kit.passwords);
        const req = { headers: {}, ip: '127.0.0.1' } as never;
        const actor: Actor = { accountId: buyer.id, plane: 'marketplace', grants: [] };

        await expect(
          controller.request(req, actor, { password: 'wrong-one', confirm: 'DELETE' }),
        ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS', status: 422 });
        expect(
          (await prisma.account.findUniqueOrThrow({ where: { id: buyer.id } })).buyerStatus,
        ).toBe('active');

        const before = Date.now();
        const res = await controller.request(req, actor, {
          password: '12345678',
          confirm: 'DELETE',
        });
        const due = new Date(res.data.deletionDueAt).getTime();
        expect(due - before).toBeGreaterThanOrEqual(7 * 86_400_000 - 1000);
        expect(due - before).toBeLessThan(7 * 86_400_000 + 60_000);
        const account = await prisma.account.findUniqueOrThrow({ where: { id: buyer.id } });
        expect(account.buyerStatus).toBe('deletion_scheduled');
        expect(
          await prisma.session.count({ where: { accountId: buyer.id, revokedAt: null } }),
        ).toBe(0);
        expect(await actors.forAccount(buyer.id)).toBeNull();
        const detail = await service.get(admin, buyer.id);
        expect(detail.deletionDueAt).toBe(res.data.deletionDueAt);
        expect(detail.history[0]).toMatchObject({
          action: 'deletion_requested',
          from: 'active',
          to: 'deletion_scheduled',
        });
        const requested = await prisma.outbox.findFirstOrThrow({
          where: { aggregateId: buyer.id, eventType: DomainEvent.BUYER_DELETION_CHANGED },
        });
        expect(requested.payload).toEqual({
          accountId: buyer.id,
          kind: 'requested',
          deletionDueAt: res.data.deletionDueAt,
        });

        // A second request while scheduled is refused.
        await expect(
          requestDeletion(prisma as PrismaService, buyer.id, meta),
        ).rejects.toMatchObject({
          code: 'BUYER_STATUS_INVALID',
        });

        // Sign-in: wrong password stays "wrong"; right password asks first.
        await expect(
          kit.identity.login({ email: buyer.email, password: 'nope-nope' }, {}),
        ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
        await expect(
          kit.identity.login({ email: buyer.email, password: '12345678' }, {}),
        ).rejects.toMatchObject({
          code: 'ACCOUNT_DELETION_SCHEDULED',
          status: 409,
          extra: { deletionDueAt: res.data.deletionDueAt },
        });
        expect(
          (await prisma.account.findUniqueOrThrow({ where: { id: buyer.id } })).buyerStatus,
        ).toBe('deletion_scheduled');

        const signedIn = await kit.identity.login(
          { email: buyer.email, password: '12345678', keepAccount: true },
          {},
        );
        expect(signedIn.tokens.accessToken).toBeTruthy();
        const kept = await prisma.account.findUniqueOrThrow({ where: { id: buyer.id } });
        expect(kept).toMatchObject({ buyerStatus: 'active', deletionDueAt: null });
        expect(await actors.forAccount(buyer.id)).not.toBeNull();
        expect((await service.get(admin, buyer.id)).history[0]?.action).toBe('deletion_cancelled');
        const events = await prisma.outbox.findMany({
          where: { aggregateId: buyer.id, eventType: DomainEvent.BUYER_DELETION_CHANGED },
          orderBy: { createdAt: 'asc' },
        });
        expect(events.map((e) => (e.payload as { kind: string }).kind)).toEqual([
          'requested',
          'cancelled',
        ]);
        // Nothing left to cancel: true for an active account (sign-in goes on), no new event.
        expect(await cancelDeletion(prisma as PrismaService, buyer.id, meta)).toBe(true);
        expect(
          await prisma.outbox.count({
            where: { aggregateId: buyer.id, eventType: DomainEvent.BUYER_DELETION_CHANGED },
          }),
        ).toBe(2);
      } finally {
        await kit.redis.onModuleDestroy();
      }
    });

    it('a shop owner is refused; an anonymized account cannot be kept by signing in', async () => {
      const owner = await newBuyer({ seller: true });
      await prisma.seller.create({
        data: {
          accountId: owner.id,
          legalName: 'Itest Del LLC',
          country: 'US',
          status: 'approved',
        },
      });
      await expect(requestDeletion(prisma as PrismaService, owner.id, meta)).rejects.toMatchObject({
        code: 'BUYER_ANONYMIZE_BLOCKED',
        extra: { blockers: ['owns_seller'] },
      });

      const gone = await newBuyer();
      await prisma.account.update({ where: { id: gone.id }, data: { buyerStatus: 'anonymized' } });
      expect(await cancelDeletion(prisma as PrismaService, gone.id, meta)).toBe(false);
    });
  });

  describe('tax exempt (plan/33 TX-T17, TX-T18)', () => {
    it('Admin sets and removes it with audit; Service Admin cannot; stale writes are refused', async () => {
      const b = await newBuyer();
      const before = await service.get(admin, b.id);
      expect(before.taxExempt).toBeNull();
      expect(before.canManageTaxExempt).toBe(true);
      expect((await service.get(serviceAdmin, b.id)).canManageTaxExempt).toBe(false);

      const input = {
        reason: 'Resale certificate R-1',
        until: null,
        expectedUpdatedAt: before.updatedAt,
      };
      await expect(service.setTaxExempt(serviceAdmin, b.id, input, meta)).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        service.setTaxExempt(admin, b.id, { ...input, until: '2000-01-01' }, meta),
      ).rejects.toMatchObject({ code: 'TAX_EXEMPT_UNTIL_PAST' });

      const set = await service.setTaxExempt(admin, b.id, input, meta);
      expect(set.taxExempt).toEqual(
        expect.objectContaining({ reason: 'Resale certificate R-1', until: null, active: true }),
      );
      expect(set.taxExempt?.setByEmail).toContain('itest-buyers-');
      await expect(service.setTaxExempt(admin, b.id, input, meta)).rejects.toMatchObject({
        status: 409,
      });

      const audits = await prisma.auditEvent.findMany({
        where: { targetId: b.id, action: { startsWith: 'buyer.tax_exempt' } },
        orderBy: { createdAt: 'asc' },
      });
      expect(audits.map((a) => a.action)).toEqual(['buyer.tax_exempt_set']);

      const removed = await service.removeTaxExempt(
        admin,
        b.id,
        { expectedUpdatedAt: set.updatedAt },
        meta,
      );
      expect(removed.taxExempt).toBeNull();
      const row = await prisma.account.findUniqueOrThrow({ where: { id: b.id } });
      expect([
        row.taxExemptReason,
        row.taxExemptUntil,
        row.taxExemptSetBy,
        row.taxExemptSetAt,
      ]).toEqual([null, null, null, null]);
      expect(
        await prisma.auditEvent.count({
          where: { targetId: b.id, action: 'buyer.tax_exempt_removed' },
        }),
      ).toBe(1);
    });

    it('shows a past end date as not active; the database refuses a half-set row', async () => {
      const b = await newBuyer();
      await prisma.account.update({
        where: { id: b.id },
        data: {
          taxExemptReason: 'Old certificate',
          taxExemptUntil: new Date('2020-01-31T00:00:00.000Z'),
          taxExemptSetBy: admin.accountId,
          taxExemptSetAt: new Date(),
        },
      });
      const view = await service.get(admin, b.id);
      expect(view.taxExempt).toEqual(
        expect.objectContaining({ until: '2020-01-31', active: false }),
      );
      await expect(
        prisma.account.update({ where: { id: b.id }, data: { taxExemptSetBy: null } }),
      ).rejects.toThrow();
    });
  });
});

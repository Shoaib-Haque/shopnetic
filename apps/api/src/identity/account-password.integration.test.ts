import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Role } from '@shopnetic/auth';
import type { LoginRequest } from '@shopnetic/contracts';
import { getPrismaClient, type BuyerStatus, type PrismaClient } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { loadApiEnv } from '../config/env.js';
import { JwksService } from '../crypto/jwks.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MailQueueService } from '../queue/mail-queue.service.js';
import { RedisService } from '../redis/redis.service.js';
import { AccessTokenService } from './access-token.service.js';
import { AccountPasswordService, RESET_LINKS_MAX } from './account-password.service.js';
import { IdentityService } from './identity.service.js';
import { MailService } from './mail.service.js';
import { hashOpaqueToken } from './opaque-token.js';
import { PasswordResetService } from './password-reset.service.js';
import { PasswordService } from './password.service.js';
import { SessionService } from './session.service.js';
import { SIGN_IN_TRIES, SignInLimitService } from './sign-in-limit.service.js';
import { VerificationService } from './verification.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const OLD = 'old-pass-1234-abcd';
const NEW = 'new-pass-5678-efgh';

describe.skipIf(!hasDb)('password of buyers and sellers (integration)', () => {
  const env = loadApiEnv({
    NODE_ENV: 'test',
    DATABASE_URL: process.env['DATABASE_URL'],
    REDIS_URL: process.env['REDIS_URL'] ?? 'redis://localhost:6380',
    APP_WEB_URL: 'https://shop.test',
    SELLER_APP_URL: 'https://seller.test/',
  });
  const stamp = randomUUID().slice(0, 8);
  const enqueue = vi.fn(async (_job: { to: string; text: string; key?: string }) => undefined);
  const ids: string[] = [];
  let prisma: PrismaClient;
  let redis: RedisService;
  let passwords: PasswordService;
  let sessions: SessionService;
  let limit: SignInLimitService;
  let links: PasswordResetService;
  let identity: IdentityService;
  let service: AccountPasswordService;

  async function makeAccount(
    name: string,
    over: {
      plane?: 'staff';
      buyerStatus?: BuyerStatus;
      status?: 'disabled';
      unverified?: true;
      seller?: true;
    } = {},
  ): Promise<{ id: string; email: string }> {
    const email = `itest-pw-${name}-${stamp}@shopnetic.test`;
    const role = await prisma.role.findUniqueOrThrow({
      where: { key: over.seller ? Role.SELLER : Role.BUYER },
    });
    const account = await prisma.account.create({
      data: {
        email,
        plane: over.plane ?? 'marketplace',
        status: over.status ?? 'active',
        buyerStatus: over.buyerStatus ?? 'active',
        emailVerifiedAt: over.unverified ? null : new Date(),
        credential: {
          create: { passwordHash: await passwords.hash(OLD), hashAlgo: 'argon2id', params: {} },
        },
        grants: { create: { roleId: role.id, scopeType: 'self', scopeId: null } },
      },
    });
    ids.push(account.id);
    return { id: account.id, email };
  }

  const mailsOf = (key: string) =>
    enqueue.mock.calls.map(([job]) => job).filter((job) => job.key === key);
  const lastToken = () =>
    /#token=([\w-]+)/.exec(mailsOf('account.password_reset').at(-1)?.text ?? '')?.[1] ?? '';
  async function linkFor(email: string): Promise<string> {
    await service.sendResetLink({ email, portal: 'seller' });
    return lastToken();
  }
  const login = (email: string, password: string) =>
    identity.login({ email, password } as LoginRequest, {});
  const openSessions = (accountId: string) =>
    prisma.session.count({ where: { accountId, revokedAt: null } });
  const actions = async (accountId: string) =>
    (await prisma.auditEvent.findMany({ where: { targetId: accountId } })).map((e) => e.action);

  beforeAll(async () => {
    prisma = getPrismaClient();
    const px = prisma as PrismaService;
    redis = new RedisService(env);
    await redis.onModuleInit();
    const jwks = new JwksService(env);
    await jwks.onModuleInit();
    const audit = new AuditService(px);
    const accessTokens = new AccessTokenService(env, jwks);
    const mail = new MailService({ enqueue } as object as MailQueueService);
    passwords = new PasswordService(env);
    sessions = new SessionService(px, env, audit, redis, new SecretBoxService(env), accessTokens);
    limit = new SignInLimitService(redis, env);
    links = new PasswordResetService(px, env);
    identity = new IdentityService(
      px,
      env,
      passwords,
      new VerificationService(px, env),
      mail,
      sessions,
      accessTokens,
      audit,
      limit,
    );
    service = new AccountPasswordService(px, env, passwords, links, sessions, mail, audit, limit);
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    enqueue.mockReset().mockResolvedValue(undefined);
  });

  afterAll(async () => {
    const mine = { accountId: { in: ids } };
    await prisma.emailVerification.deleteMany({ where: mine });
    await prisma.session.deleteMany({ where: mine });
    await prisma.grant.deleteMany({ where: mine });
    await prisma.credential.deleteMany({ where: mine });
    await prisma.auditEvent.deleteMany({ where: { actorAccountId: { in: ids } } });
    await prisma.account.deleteMany({ where: { id: { in: ids } } });
    await redis.onModuleDestroy();
    await prisma.$disconnect();
  });

  it('a link replaces the password, ends every session and tells the owner', async () => {
    const a = await makeAccount('flow', { unverified: true });
    await sessions.create(a.id, {});
    await sessions.create(a.id, {});
    const first = await linkFor(a.email);
    const token = await linkFor(a.email);
    const mail = mailsOf('account.password_reset').at(-1);
    expect(mail?.text).toContain(`https://seller.test/en/reset-password#token=${token}`);
    expect(mail?.text).toContain('expires in 1 hour');

    await service.checkLink(token);
    await service.reset({ token, newPassword: NEW, portal: 'seller' });

    expect(await openSessions(a.id)).toBe(0);
    await expect(login(a.email, OLD)).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    // Signing in works at once: the link proved the address.
    await expect(login(a.email, NEW)).resolves.toMatchObject({ user: { emailVerified: true } });
    await expect(service.checkLink(token)).rejects.toMatchObject({
      code: 'PASSWORD_RESET_TOKEN_ALREADY_USED',
    });
    await expect(
      service.reset({ token: first, newPassword: OLD, portal: 'seller' }),
    ).rejects.toMatchObject({ code: 'PASSWORD_RESET_TOKEN_ALREADY_USED' });
    const notice = mailsOf('account.password_changed');
    expect(notice).toHaveLength(1);
    expect(notice[0]?.text).toContain('https://seller.test/en/forgot-password');
    expect(notice[0]?.text).not.toContain(token);
    expect(await actions(a.id)).toEqual(
      expect.arrayContaining(['identity.password_reset_requested', 'identity.password_reset']),
    );
  });

  it('only accounts that can sign in get a link', async () => {
    const yes = [
      await makeAccount('deletion', { buyerStatus: 'deletion_scheduled' }),
      await makeAccount('banned-seller', { buyerStatus: 'banned', seller: true }),
    ];
    const no = [
      await makeAccount('banned', { buyerStatus: 'banned' }),
      await makeAccount('suspended', { buyerStatus: 'suspended' }),
      await makeAccount('disabled', { status: 'disabled' }),
      await makeAccount('gone', { buyerStatus: 'anonymized' }),
      await makeAccount('staff', { plane: 'staff' }),
      { id: '', email: `itest-pw-nobody-${stamp}@shopnetic.test` },
    ];
    for (const { email } of [...yes, ...no]) {
      await service.sendResetLink({ email, portal: 'storefront' });
    }
    expect(enqueue.mock.calls.map(([job]) => job.to)).toEqual(yes.map((a) => a.email));
    expect(enqueue.mock.calls[0]?.[0].text).toContain('https://shop.test/en/reset-password#token=');
  });

  it('sends a few links per account, then none for a while', async () => {
    const a = await makeAccount('flood');
    for (let i = 0; i < RESET_LINKS_MAX + 2; i++) await linkFor(a.email);
    expect(mailsOf('account.password_reset')).toHaveLength(RESET_LINKS_MAX);
  });

  it('a link never works on the other plane, and is not used up there', async () => {
    const buyer = await makeAccount('plane');
    const staff = await makeAccount('plane-staff', { plane: 'staff' });
    const buyerToken = await linkFor(buyer.email);
    const staffToken = await links.issue(staff.id);
    const unknown = { code: 'PASSWORD_RESET_TOKEN_INVALID' };
    await expect(service.checkLink(staffToken)).rejects.toMatchObject(unknown);
    await expect(
      service.reset({ token: staffToken, newPassword: NEW, portal: 'seller' }),
    ).rejects.toMatchObject(unknown);
    await expect(links.consume(buyerToken, 'staff')).rejects.toMatchObject(unknown);
    await expect(links.peek(staffToken, 'staff')).resolves.toEqual({ accountId: staff.id });
    await expect(service.checkLink(buyerToken)).resolves.toBeUndefined();
  });

  it('expired links and accounts closed since the email are refused', async () => {
    const a = await makeAccount('late');
    const expired = await linkFor(a.email);
    await prisma.emailVerification.update({
      where: { tokenHash: hashOpaqueToken(expired) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(service.checkLink(expired)).rejects.toMatchObject({
      code: 'PASSWORD_RESET_TOKEN_EXPIRED',
    });
    const token = await linkFor(a.email);
    await prisma.account.update({ where: { id: a.id }, data: { buyerStatus: 'banned' } });
    await expect(
      service.reset({ token, newPassword: NEW, portal: 'seller' }),
    ).rejects.toMatchObject({ code: 'PASSWORD_RESET_TOKEN_INVALID' });
  });

  it('a refused password keeps the link; two at once: one wins', async () => {
    const a = await makeAccount('race');
    const token = await linkFor(a.email);
    vi.spyOn(passwords, 'assertNotBreached').mockRejectedValueOnce(
      new AppError('PASSWORD_BREACHED', 422),
    );
    const reset = (newPassword: string) => service.reset({ token, newPassword, portal: 'seller' });
    await expect(reset('password')).rejects.toMatchObject({ code: 'PASSWORD_BREACHED' });

    const tries = await Promise.allSettled([reset(NEW), reset(`${NEW}-2`)]);
    expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(1);
    expect(tries.find((t) => t.status === 'rejected')).toMatchObject({
      reason: { code: 'PASSWORD_RESET_TOKEN_ALREADY_USED' },
    });
    const winner = tries[0]?.status === 'fulfilled' ? NEW : `${NEW}-2`;
    await expect(login(a.email, winner)).resolves.toBeDefined();
  });

  it('a reset opens a sign-in closed by wrong tries', async () => {
    const a = await makeAccount('closed');
    for (let i = 0; i < SIGN_IN_TRIES; i++) await login(a.email, 'wrong').catch(() => undefined);
    await expect(login(a.email, OLD)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await service.reset({ token: await linkFor(a.email), newPassword: NEW, portal: 'seller' });
    await expect(login(a.email, NEW)).resolves.toBeDefined();
  });

  it('a mail queue that is down does not undo a change', async () => {
    const a = await makeAccount('queue');
    const token = await linkFor(a.email);
    enqueue.mockRejectedValue(new Error('queue down'));
    await service.reset({ token, newPassword: NEW, portal: 'seller' });
    await expect(login(a.email, NEW)).resolves.toBeDefined();
  });

  describe('change', () => {
    const change = (id: string, sessionId: string, currentPassword = OLD, newPassword = NEW) =>
      service.change(id, sessionId, { currentPassword, newPassword, portal: 'seller' });

    it('keeps this device, also after its token rotated, and ends the others', async () => {
      const a = await makeAccount('change');
      const here = await sessions.create(a.id, {});
      const there = await sessions.create(a.id, {});
      const token = await linkFor(a.email);
      const rotated = await identity.refresh(here.refreshToken, {});

      await change(a.id, here.sessionId);

      await expect(identity.readSession(rotated.session.refreshToken)).resolves.toBeDefined();
      await expect(identity.readSession(there.refreshToken)).rejects.toMatchObject({
        code: 'UNAUTHENTICATED',
      });
      await expect(service.checkLink(token)).rejects.toMatchObject({
        code: 'PASSWORD_RESET_TOKEN_ALREADY_USED',
      });
      await expect(login(a.email, NEW)).resolves.toBeDefined();
      expect(mailsOf('account.password_changed')).toHaveLength(1);
      expect(await actions(a.id)).toContain('identity.password_changed');
    });

    it('a wrong current password is 422, counts, and closes after ten', async () => {
      const a = await makeAccount('wrong');
      const { sessionId } = await sessions.create(a.id, {});
      for (let i = 0; i < SIGN_IN_TRIES; i++) {
        await expect(change(a.id, sessionId, 'wrong')).rejects.toMatchObject({
          code: 'INVALID_CREDENTIALS',
          status: 422,
        });
      }
      await expect(change(a.id, sessionId)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
      expect(await openSessions(a.id)).toBe(1);
      expect(mailsOf('account.password_changed')).toHaveLength(0);
      await limit.clear('marketplace', a.email);
    });

    it('two changes at once: one wins', async () => {
      const a = await makeAccount('twice');
      const { sessionId } = await sessions.create(a.id, {});
      const tries = await Promise.allSettled([
        change(a.id, sessionId),
        change(a.id, sessionId, OLD, `${NEW}-2`),
      ]);
      expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(1);
    });

    it('a device renewing its sign-in at the same moment does not slip through', async () => {
      for (let i = 0; i < 8; i++) {
        const a = await makeAccount(`rotate-${i}`);
        const here = await sessions.create(a.id, {});
        const there = await sessions.create(a.id, {});
        await Promise.allSettled([
          prisma.$transaction((tx) => sessions.revokeForNewPassword(a.id, tx, here.sessionId)),
          identity.refresh(there.refreshToken, {}),
        ]);
        expect(await openSessions(a.id)).toBe(1);
      }
    });
  });
});

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ARGON2_PARAMS } from '@shopnetic/auth';
import type {
  AuthPortal,
  ChangePasswordRequest,
  ForgotPasswordRequest,
  ResetPasswordRequest,
} from '@shopnetic/contracts';
import type { Account } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';

import { API_ENV, type ApiEnv } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { hasSellerGrant, signInRefusal } from './buyer-gate.js';
import type { RequestMeta } from './identity.service.js';
import { MailService } from './mail.service.js';
import { PasswordResetService } from './password-reset.service.js';
import { PasswordService } from './password.service.js';
import { SessionService } from './session.service.js';
import { SignInLimitService } from './sign-in-limit.service.js';

/** Links per account, on top of the limit per internet address: nobody can flood a mailbox. */
export const RESET_LINKS_MAX = 3;
export const RESET_LINKS_WINDOW_MS = 15 * 60_000;

/** RV-4: forgot, reset and change password for buyers and sellers. Staff have their own (`StaffAuthService`). */
@Injectable()
export class AccountPasswordService {
  private readonly logger = new Logger(AccountPasswordService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly passwords: PasswordService,
    private readonly links: PasswordResetService,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly limit: SignInLimitService,
  ) {}

  /**
   * Sends the link when the account may sign in. The caller must not wait for it: the time it
   * takes, or a mail queue that is down, would tell which addresses have an account.
   */
  async sendResetLink(input: ForgotPasswordRequest, meta: RequestMeta = {}): Promise<void> {
    const account = await this.prisma.account.findUnique({ where: { email: input.email } });
    if (!account || !(await this.maySignIn(account))) return;
    const since = new Date(Date.now() - RESET_LINKS_WINDOW_MS);
    if ((await this.links.countSince(account.id, since)) >= RESET_LINKS_MAX) return;

    const token = await this.links.issue(account.id);
    await this.audit.record({
      actorAccountId: account.id,
      action: 'identity.password_reset_requested',
      targetType: 'account',
      targetId: account.id,
      ...meta,
    });
    // After `#`: browsers keep that part to themselves, so no server log or referrer has the token.
    await this.mail.sendPasswordReset(
      account.email,
      `${this.portalUrl(input.portal)}/en/reset-password#token=${encodeURIComponent(token)}`,
      this.env.PASSWORD_RESET_TTL_HOURS,
    );
  }

  /** Whether the link still works. Does not use it up. */
  async checkLink(token: string): Promise<void> {
    await this.openLink(token);
  }

  async reset(input: ResetPasswordRequest, meta: RequestMeta = {}): Promise<void> {
    const account = await this.openLink(input.token);
    // Before the link is used up: a refused password must not cost the link.
    await this.passwords.assertNotBreached(input.newPassword);
    const passwordHash = await this.passwords.hash(input.newPassword);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      await this.links.consume(input.token, 'marketplace', tx);
      await tx.credential.upsert({
        where: { accountId: account.id },
        update: { passwordHash, params: ARGON2_PARAMS },
        create: {
          accountId: account.id,
          passwordHash,
          hashAlgo: 'argon2id',
          params: ARGON2_PARAMS,
        },
      });
      // The link came by email: the address is theirs.
      await tx.account.updateMany({
        where: { id: account.id, emailVerifiedAt: null },
        data: { emailVerifiedAt: now },
      });
      await this.sessions.revokeForNewPassword(account.id, tx);
      await this.audit.record(
        {
          actorAccountId: account.id,
          action: 'identity.password_reset',
          targetType: 'account',
          targetId: account.id,
          ...meta,
        },
        tx,
      );
    });
    await this.limit.clear('marketplace', account.email);
    this.notifyChanged(account.email, input.portal, now);
  }

  /** `sessionId`: the device that asks stays signed in. */
  async change(
    accountId: string,
    sessionId: string,
    input: ChangePasswordRequest,
    meta: RequestMeta = {},
  ): Promise<void> {
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      include: { credential: true },
    });
    if (!account?.credential) throw wrongPassword();
    const oldHash = account.credential.passwordHash;

    await this.limit.begin('marketplace', account.email);
    if (!(await this.passwords.verify(oldHash, input.currentPassword))) {
      const isClosed = await this.limit.failed('marketplace', account.email);
      await this.audit.record({
        actorAccountId: accountId,
        action: 'identity.password_change_failed',
        targetType: 'account',
        targetId: accountId,
        reason: `wrong password${isClosed ? ', sign-in closed for 15 minutes' : ''}`,
        ...meta,
      });
      throw wrongPassword();
    }
    await this.limit.clear('marketplace', account.email);
    await this.passwords.assertNotBreached(input.newPassword);
    const passwordHash = await this.passwords.hash(input.newPassword);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      // Only while the password that was checked is still the one in use.
      const changed = await tx.credential.updateMany({
        where: { accountId, passwordHash: oldHash },
        data: { passwordHash, params: ARGON2_PARAMS },
      });
      if (changed.count === 0) throw wrongPassword();
      await this.links.closeAll(accountId, tx);
      await this.sessions.revokeForNewPassword(accountId, tx, sessionId);
      await this.audit.record(
        {
          actorAccountId: accountId,
          action: 'identity.password_changed',
          targetType: 'account',
          targetId: accountId,
          ...meta,
        },
        tx,
      );
    });
    this.notifyChanged(account.email, input.portal, now);
  }

  /** The account of a link that works now. An account closed since then: the link is unknown. */
  private async openLink(token: string): Promise<Account> {
    const { accountId } = await this.links.peek(token, 'marketplace');
    const account = await this.prisma.account.findUnique({ where: { id: accountId } });
    if (!account || !(await this.maySignIn(account))) {
      throw new AppError('PASSWORD_RESET_TOKEN_INVALID', 400, { detail: 'account unavailable' });
    }
    return account;
  }

  /** Not confirmed yet or set to be deleted: yes, both can still get in. */
  private async maySignIn(account: Account): Promise<boolean> {
    if (account.plane !== 'marketplace' || account.status !== 'active') return false;
    if (account.deletedAt !== null || account.buyerStatus === 'anonymized') return false;
    const grants = await this.prisma.grant.findMany({
      where: { accountId: account.id },
      select: { role: { select: { key: true } } },
    });
    const ownsSeller = hasSellerGrant(grants.map((g) => ({ role: g.role.key })));
    return signInRefusal(account.buyerStatus, ownsSeller) === null;
  }

  /** The password is already changed: a mail queue that is down must not turn that into an error. */
  private notifyChanged(email: string, portal: AuthPortal, at: Date): void {
    this.mail
      .sendPasswordChanged(email, `${this.portalUrl(portal)}/en/forgot-password`, at)
      .catch((err: unknown) => {
        this.logger.error(
          `password-changed notice not queued: ${err instanceof Error ? err.message : 'unknown'}`,
        );
      });
  }

  private portalUrl(portal: AuthPortal): string {
    const url =
      portal === 'seller'
        ? (this.env.SELLER_APP_URL ?? 'http://localhost:3001')
        : this.env.APP_WEB_URL;
    return url.replace(/\/+$/, '');
  }
}

/** 422, not 401: a wrong password here must not sign the person out. */
function wrongPassword(): AppError {
  return new AppError('INVALID_CREDENTIALS', 422, { detail: 'the current password is wrong' });
}

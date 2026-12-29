import { Inject, Injectable } from '@nestjs/common';
import type {
  StaffLoginRequest,
  StaffSessionResponse,
  StaffTotpConfirmRequest,
  TotpConfirmResponse,
  TotpEnrolmentChallenge,
} from '@shopnetic/contracts';
import type { Account } from '@shopnetic/db';
import { PrismaService } from '../prisma/prisma.service.js';
import { API_ENV, authRelaxed, type ApiEnv } from '../config/env.js';
import { AppError } from '../common/app-error.js';
import { AuditService } from '../audit/audit.service.js';
import { PasswordService } from './password.service.js';
import { TotpService } from './totp.service.js';
import { SignInLimitService } from './sign-in-limit.service.js';
import { SessionService, type SessionContext, type IssuedSession } from './session.service.js';
import { AccessTokenService, STAFF_AUDIENCE } from './access-token.service.js';
import { MailService } from './mail.service.js';
import { PasswordResetService } from './password-reset.service.js';
import type { RequestMeta } from './identity.service.js';

type LoginOutcome =
  | { kind: 'session'; response: StaffSessionResponse; session: IssuedSession }
  | { kind: 'enrolment'; challenge: TotpEnrolmentChallenge };

@Injectable()
export class StaffAuthService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly passwords: PasswordService,
    private readonly totp: TotpService,
    private readonly sessions: SessionService,
    private readonly accessTokens: AccessTokenService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly passwordReset: PasswordResetService,
    private readonly limit: SignInLimitService,
  ) {}

  private staffRefreshTtlMs(): number {
    return this.env.AUTH_STAFF_REFRESH_TTL_HOURS * 3_600_000;
  }

  /** Step 1: password. Returns a session, or a TOTP challenge if not yet enrolled. */
  async login(input: StaffLoginRequest, ctx: SessionContext): Promise<LoginOutcome> {
    const account = await this.authenticatePassword(input.email, input.password, ctx);

    if (authRelaxed(this.env)) {
      const relaxed = await this.startSession(account, ctx);
      return { kind: 'session', ...relaxed };
    }

    if (!(await this.totp.isEnrolled(account.id))) {
      const { secret, otpauthUri } = await this.totp.beginEnrolment(account.id, account.email);
      return {
        kind: 'enrolment',
        challenge: { status: 'totp_enrolment_required', secret, otpauthUri },
      };
    }

    if (!input.code) {
      throw new AppError('MFA_REQUIRED', 401, { detail: 'authenticator code required' });
    }
    // Wrong codes count like wrong passwords.
    await this.limit.begin('staff', input.email);
    if (!(await this.totp.verifyLoginCode(account.id, input.code))) {
      await this.limit.failed('staff', input.email);
      await this.recordFailure(account.id, 'identity.staff_mfa_failed', ctx);
      throw new AppError('MFA_INVALID', 401, { detail: 'code did not match' });
    }

    const { response, session } = await this.startSession(account, ctx);
    return { kind: 'session', response, session };
  }

  /** Step 2 (first login only): confirm the authenticator, get recovery codes + a session. */
  async confirmEnrolment(
    input: StaffTotpConfirmRequest,
    ctx: SessionContext,
  ): Promise<{ response: TotpConfirmResponse; session: IssuedSession }> {
    const account = await this.authenticatePassword(input.email, input.password, ctx);
    const recoveryCodes = await this.totp.confirmEnrolment(account.id, input.code);

    await this.audit.record({
      actorAccountId: account.id,
      action: 'identity.totp_enrolled',
      targetType: 'account',
      targetId: account.id,
      ...pick(ctx),
    });

    const { response, session } = await this.startSession(account, ctx);
    return { response: { ...response, recoveryCodes }, session };
  }

  async refresh(
    presentedToken: string,
    ctx: SessionContext,
  ): Promise<{ tokens: StaffSessionResponse['tokens']; session: IssuedSession }> {
    return this.sessions.rotate(presentedToken, ctx, STAFF_AUDIENCE);
  }

  async logout(presentedToken: string | undefined): Promise<void> {
    if (presentedToken) await this.sessions.revokeByToken(presentedToken, 'logout');
  }

  /** Self-service password change — proven by supplying the current password,
   * not gated by a permission (every staff member may change their own).
   * Revokes every session on the account, this one included: the caller's
   * current access token stays valid until it naturally expires (it's a
   * self-contained JWT, not session-checked per request), but the next
   * refresh anywhere — this tab too — fails and lands back on login, so the
   * new password is the one that's actually in effect everywhere. */
  async changePassword(
    accountId: string,
    currentPassword: string,
    newPassword: string,
    ctx: RequestMeta = {},
  ): Promise<void> {
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      include: { credential: true },
    });
    if (!account?.credential) {
      throw new AppError('INVALID_CREDENTIALS', 401, { detail: 'no credential on file' });
    }
    if (!(await this.passwords.verify(account.credential.passwordHash, currentPassword))) {
      throw new AppError('INVALID_CREDENTIALS', 401, { detail: 'current password is wrong' });
    }
    await this.passwords.assertNotBreached(newPassword);

    await this.prisma.credential.update({
      where: { accountId },
      data: { passwordHash: await this.passwords.hash(newPassword) },
    });
    await this.sessions.revokeAllForAccount(accountId, 'password_change');
    await this.audit.record({
      actorAccountId: accountId,
      action: 'identity.staff_password_changed',
      targetType: 'account',
      targetId: accountId,
      ...pick(ctx),
    });
  }

  async readSession(presentedToken: string | undefined): Promise<StaffSessionResponse['user']> {
    if (!presentedToken) throw AppError.unauthenticated('UNAUTHENTICATED', 'no session cookie');
    const { accountId } = await this.sessions.resolveActive(presentedToken);
    const account = await this.prisma.account.findUnique({ where: { id: accountId } });
    if (!account || account.plane !== 'staff' || account.status !== 'active') {
      throw AppError.unauthenticated('UNAUTHENTICATED', 'account unavailable');
    }
    const authz = await this.authzFor(account.id);
    return toUser(account, authz.roles, authz.permissions);
  }

  /** Always resolves, whether or not the email belongs to an active staff
   * account — enumeration-safe, same shape as the buyer-plane register flow.
   * Only sends mail (and only issues a token) when it actually does. */
  async forgotPassword(email: string, ctx: SessionContext = {}): Promise<void> {
    const account = await this.prisma.account.findUnique({ where: { email } });
    if (!account || account.plane !== 'staff' || account.status !== 'active') return;

    const token = await this.passwordReset.issue(account.id);
    await this.mail.sendStaffPasswordReset(account.email, this.resetUrl(token));
    await this.audit.record({
      actorAccountId: account.id,
      action: 'identity.staff_password_reset_requested',
      targetType: 'account',
      targetId: account.id,
      ...pick(ctx),
    });
  }

  /** Read-only status check for a reset link — lets the frontend tell a
   * dead link (used/expired/unknown) apart from a live one the moment the
   * page loads, instead of only discovering it once the user fills in and
   * submits a form that was never going to work. */
  async checkResetToken(token: string): Promise<void> {
    await this.passwordReset.peek(token, 'staff');
  }

  async resetPassword(token: string, newPassword: string, ctx: SessionContext = {}): Promise<void> {
    // The link first, then the password, and only then is the link used up: a refused password
    // must not cost the link.
    await this.passwordReset.peek(token, 'staff');
    await this.passwords.assertNotBreached(newPassword);
    const { accountId } = await this.passwordReset.consume(token, 'staff');

    const { account } = await this.prisma.credential.update({
      where: { accountId },
      data: { passwordHash: await this.passwords.hash(newPassword) },
      select: { account: { select: { email: true } } },
    });
    // They proved the email is theirs.
    await this.limit.clear('staff', account.email);
    await this.sessions.revokeAllForAccount(accountId, 'password_change');
    await this.audit.record({
      actorAccountId: accountId,
      action: 'identity.staff_password_reset',
      targetType: 'account',
      targetId: accountId,
      ...pick(ctx),
    });
  }

  private resetUrl(token: string): string {
    return `${this.env.ADMIN_WEB_URL}/en/${this.env.ADMIN_BASE_PATH}/reset-password?token=${encodeURIComponent(token)}`;
  }

  private async authenticatePassword(
    email: string,
    password: string,
    ctx: SessionContext,
  ): Promise<Account> {
    await this.limit.begin('staff', email);
    const account = await this.prisma.account.findUnique({
      where: { email },
      include: { credential: true },
    });
    const ok = account?.credential
      ? await this.passwords.verify(account.credential.passwordHash, password)
      : await this.passwords.verifyDummy(password).then(() => false);

    if (!account || account.plane !== 'staff' || !account.credential || !ok) {
      const isClosed = await this.limit.failed('staff', email);
      await this.audit.record({
        actorAccountId: account?.plane === 'staff' ? account.id : null,
        action: 'identity.staff_login_failed',
        targetType: 'email',
        targetId: email,
        ...(isClosed ? { reason: 'sign-in closed for 15 minutes' } : {}),
        ...pick(ctx),
      });
      throw new AppError('INVALID_CREDENTIALS', 401, { detail: 'email or password is wrong' });
    }
    // Only the finished sign-in clears the count, else a known password would buy endless codes.
    await this.limit.takeBack('staff', email);
    if (account.status === 'anonymized') {
      throw new AppError('ACCOUNT_ANONYMIZED', 403, { detail: 'account has been anonymized' });
    }
    if (account.status !== 'active') {
      throw new AppError('ACCOUNT_LOCKED', 403, { detail: `account status is ${account.status}` });
    }
    return account;
  }

  private async startSession(
    account: Account,
    ctx: SessionContext,
  ): Promise<{ response: StaffSessionResponse; session: IssuedSession }> {
    const session = await this.sessions.create(account.id, ctx, this.staffRefreshTtlMs());
    const tokens = await this.accessTokens.issue(account.id, session.sessionId, STAFF_AUDIENCE);
    await this.audit.record({
      actorAccountId: account.id,
      action: 'identity.staff_session_created',
      targetType: 'session',
      targetId: session.sessionId,
      ...pick(ctx),
    });
    await this.limit.clear('staff', account.email);
    const authz = await this.authzFor(account.id);
    return {
      response: { tokens, user: toUser(account, authz.roles, authz.permissions) },
      session,
    };
  }

  private async recordFailure(
    accountId: string,
    action: string,
    ctx: SessionContext,
  ): Promise<void> {
    await this.audit.record({
      actorAccountId: accountId,
      action,
      targetType: 'account',
      targetId: accountId,
      ...pick(ctx),
    });
  }

  /** Distinct role keys and permission keys the account holds — drives
   * client-side nav and UI visibility; the API itself never trusts this,
   * `@RequirePermission` is the real gate. */
  private async authzFor(accountId: string): Promise<{ roles: string[]; permissions: string[] }> {
    const grants = await this.prisma.grant.findMany({
      where: { accountId },
      include: {
        role: {
          include: {
            permissions: {
              include: { permission: true },
            },
          },
        },
      },
    });
    const roles = [...new Set(grants.map((g) => g.role.key))];
    const permissions = [
      ...new Set(grants.flatMap((g) => g.role.permissions.map((rp) => rp.permission.key))),
    ];
    return { roles, permissions };
  }
}

function toUser(
  account: Account,
  roles: string[],
  permissions: string[],
): StaffSessionResponse['user'] {
  return {
    id: account.id,
    email: account.email,
    emailVerified: account.emailVerifiedAt !== null,
    roles,
    permissions,
  };
}

function pick(meta: RequestMeta): { ip?: string; correlationId?: string } {
  return {
    ...(meta.ip !== undefined ? { ip: meta.ip } : {}),
    ...(meta.correlationId !== undefined ? { correlationId: meta.correlationId } : {}),
  };
}

import { Injectable } from '@nestjs/common';
import type { StaffAccount, StaffRole, StaffSession } from '@shopnetic/contracts';
import type { Account } from '@shopnetic/db';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppError } from '../common/app-error.js';
import { AuditService } from '../audit/audit.service.js';
import { clampLimit, paginate } from '../common/pagination.js';
import {
  tokenizeForSql,
  buildTokenSearch,
  rankedOffsetFromCursor,
  rankedNextCursor,
} from '../common/text-search.js';
import { SessionService } from './session.service.js';
import type { RequestMeta } from './identity.service.js';

type AccountWithGrantsAndTotp = Account & {
  grants: { role: { key: string } }[];
  totpSecret: { confirmedAt: Date | null } | null;
};

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 100;

/**
 * The staff directory: list + the account-lifecycle actions a Super Admin
 * needs (`staff:manage` — enforced by the controller's `@RequirePermission`,
 * not here). Kept separate from `StaffAuthService` (the login/session flow)
 * and `StaffInviteService` (onboarding) — this is about *existing* accounts.
 */
@Injectable()
export class StaffAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  /** Ordered by `id`, not `createdAt` — a v7 UUID sorts by creation time the
   * same way `createdAt` would, but is the stable, unique field keyset
   * pagination actually needs. `q` is tokenized and scored the same way
   * Category List's search is (`buildTokenSearch`, shared) — matched
   * against `email` (the only free-text field a staff account has), a row
   * matching more tokens ranks first instead of landing wherever its `id`
   * happens to fall. A search re-ranks the result, so its `cursor` is an
   * offset instead of the normal `id` keyset bound for that one case
   * (`rankedOffsetFromCursor`/`rankedNextCursor`) — the non-search path is
   * unchanged.
   *
   * The ranking/pagination pass runs as raw SQL over just `id` (Prisma has
   * no way to `ORDER BY` a computed score), then the page's rows are
   * hydrated via a normal `findMany({ id: { in } })` for the `grants`/
   * `totpSecret` relations `toStaffAccount` needs — re-sorted back into the
   * SQL query's own order, since `id IN (...)` doesn't preserve it. */
  async list(
    cursor?: string,
    limit = DEFAULT_LIST_LIMIT,
    q?: string,
  ): Promise<{
    accounts: StaffAccount[];
    nextCursor?: string;
  }> {
    const take = clampLimit(limit, 1, MAX_LIST_LIMIT);
    const tokens = q ? tokenizeForSql(q) : [];
    const isSearch = tokens.length > 0;

    const params: unknown[] = [];
    const where = [`plane = 'staff'`, 'deleted_at IS NULL'];
    let scoreExpr = '0';
    if (isSearch) {
      const { whereSql, scoreSql } = buildTokenSearch(tokens, 'lower(email::text)', params);
      where.push(whereSql);
      scoreExpr = scoreSql;
    }
    if (cursor && !isSearch) {
      params.push(cursor);
      where.push(`id > $${params.length}::uuid`);
    }

    const offset = isSearch ? rankedOffsetFromCursor(cursor) : 0;
    const idRows = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT id
         FROM identity.account
        WHERE ${where.join(' AND ')}
        ORDER BY ${isSearch ? `${scoreExpr} DESC, ` : ''}id ASC
        LIMIT ${take + 1}${isSearch ? ` OFFSET ${offset}` : ''}`,
      ...params,
    );

    const { page: idPage, nextCursor: keysetCursor } = paginate(idRows, take);
    const nextCursor = isSearch ? rankedNextCursor(idRows.length, take, offset) : keysetCursor;

    const orderedIds = idPage.map((r) => r.id);
    const accounts = orderedIds.length
      ? await this.prisma.account.findMany({
          where: { id: { in: orderedIds } },
          include: { grants: { include: { role: true } }, totpSecret: true },
        })
      : [];
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const ordered = orderedIds.flatMap((id) => {
      const account = byId.get(id);
      return account ? [account] : [];
    });

    return { accounts: ordered.map(toStaffAccount), ...(nextCursor ? { nextCursor } : {}) };
  }

  /** One account by id, for a deep link's fetch-by-id lookup (the admin's
   * `useHighlightTarget`) — not scoped to `deleted_at IS NULL` the way
   * `list()` is, so it still resolves once an account's since been
   * anonymized/removed and dropped out of the directory entirely (there's
   * no "Archived" tab to view it from either way, unlike Brand/Option
   * Types/Category — this just keeps the deep link itself from 404ing). */
  async get(accountId: string): Promise<StaffAccount> {
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      include: { grants: { include: { role: true } }, totpSecret: true },
    });
    if (!account || account.plane !== 'staff') {
      throw new AppError('NOT_FOUND', 404, { detail: 'no such staff account' });
    }
    return toStaffAccount(account);
  }

  async changeRole(
    accountId: string,
    role: StaffRole,
    actorAccountId: string,
    meta: RequestMeta = {},
  ): Promise<StaffAccount> {
    this.assertNotSelf(accountId, actorAccountId, 'change your own role');
    const account = await this.requireStaffAccount(accountId);
    this.assertNotAnonymized(account);
    const roleRow = await this.prisma.role.findUniqueOrThrow({ where: { key: role } });

    const currentGrant = await this.prisma.grant.findFirst({
      where: { accountId, scopeType: 'global' },
      include: { role: true },
    });
    const currentRole = currentGrant?.role.key ?? null;

    await this.prisma.$transaction([
      this.prisma.grant.deleteMany({ where: { accountId, scopeType: 'global' } }),
      this.prisma.grant.create({
        data: { accountId, roleId: roleRow.id, scopeType: 'global', scopeId: null },
      }),
    ]);
    await this.audit.record({
      actorAccountId,
      action: 'identity.staff_role_changed',
      targetType: 'account',
      targetId: accountId,
      before: { role: currentRole },
      after: { role },
      ...pick(meta),
    });
    return this.view(accountId);
  }

  /** Both `locked` (an automatic lockout) and `disabled` (a deliberate
   * `deprovision`) come back via the same status flip — there's no
   * meaningful difference in the mechanism, only in why the account got
   * there, which the caller already knows from `status` and reflects in
   * the button copy ("Unlock" vs "Reactivate"). */
  async activate(
    accountId: string,
    actorAccountId: string,
    meta: RequestMeta = {},
  ): Promise<StaffAccount> {
    const account = await this.requireStaffAccount(accountId);
    this.assertNotAnonymized(account);
    if (account.status !== 'locked' && account.status !== 'disabled') {
      throw new AppError('VALIDATION_ERROR', 422, { detail: 'account is already active' });
    }
    await this.prisma.account.update({ where: { id: accountId }, data: { status: 'active' } });
    await this.audit.record({
      actorAccountId,
      action: 'identity.staff_activated',
      targetType: 'account',
      targetId: accountId,
      before: { status: account.status },
      after: { status: 'active' },
      ...pick(meta),
    });
    return this.view(accountId);
  }

  /** Clears the account's TOTP enrolment (and any recovery codes) so the next
   * login starts enrolment fresh — for someone locked out with no phone and
   * no recovery codes left. */
  async resetTotp(
    accountId: string,
    actorAccountId: string,
    meta: RequestMeta = {},
  ): Promise<StaffAccount> {
    const account = await this.requireStaffAccount(accountId);
    this.assertNotAnonymized(account);
    const existingSecret = await this.prisma.totpSecret.findUnique({
      where: { accountId },
      select: { confirmedAt: true },
    });
    const beforeEnrolled = existingSecret?.confirmedAt != null;

    await this.prisma.$transaction([
      this.prisma.recoveryCode.deleteMany({ where: { accountId } }),
      this.prisma.totpSecret.deleteMany({ where: { accountId } }),
    ]);
    await this.audit.record({
      actorAccountId,
      action: 'identity.staff_totp_reset',
      targetType: 'account',
      targetId: accountId,
      before: { totpEnrolled: beforeEnrolled },
      after: { totpEnrolled: false },
      ...pick(meta),
    });
    return this.view(accountId);
  }

  async deprovision(
    accountId: string,
    actorAccountId: string,
    meta: RequestMeta = {},
  ): Promise<StaffAccount> {
    this.assertNotSelf(accountId, actorAccountId, 'deprovision your own account');
    const account = await this.requireStaffAccount(accountId);
    this.assertNotAnonymized(account);
    await this.prisma.account.update({ where: { id: accountId }, data: { status: 'disabled' } });
    await this.sessions.revokeAllForAccount(accountId, 'admin');
    await this.audit.record({
      actorAccountId,
      action: 'identity.staff_deprovisioned',
      targetType: 'account',
      targetId: accountId,
      before: { status: account.status },
      after: { status: 'disabled' },
      ...pick(meta),
    });
    return this.view(accountId);
  }

  /** Another staff member's sessions — Super Admin only (the controller's
   * `@RequirePermission`). Viewing is unrestricted for self vs. others (no
   * `assertNotSelf`) — it's just redundant with `/me/sessions`, not risky
   * the way a revoke action pointed at yourself would be. */
  async listSessions(
    accountId: string,
    opts: { cursor?: string; limit?: number } = {},
  ): Promise<{ sessions: StaffSession[]; nextCursor?: string }> {
    await this.requireStaffAccount(accountId);
    return this.sessions.listForAccount(accountId, opts);
  }

  async revokeSession(
    accountId: string,
    sessionId: string,
    actorAccountId: string,
    meta: RequestMeta = {},
  ): Promise<void> {
    this.assertNotSelf(
      accountId,
      actorAccountId,
      'manage your own sessions — use the self-service view',
    );
    const account = await this.requireStaffAccount(accountId);
    this.assertNotAnonymized(account);
    if (!(await this.sessions.revokeById(sessionId, accountId, 'admin'))) return;
    await this.audit.record({
      actorAccountId,
      action: 'identity.staff_session_revoked',
      targetType: 'account',
      targetId: accountId,
      after: { sessionId },
      ...pick(meta),
    });
  }

  async revokeAllSessions(
    accountId: string,
    actorAccountId: string,
    meta: RequestMeta = {},
  ): Promise<void> {
    this.assertNotSelf(
      accountId,
      actorAccountId,
      'manage your own sessions — use the self-service view',
    );
    const account = await this.requireStaffAccount(accountId);
    this.assertNotAnonymized(account);
    await this.sessions.revokeAllForAccount(accountId, 'admin');
    await this.audit.record({
      actorAccountId,
      action: 'identity.staff_sessions_revoked_all',
      targetType: 'account',
      targetId: accountId,
      ...pick(meta),
    });
  }

  private assertNotSelf(accountId: string, actorAccountId: string, detail: string): void {
    if (accountId === actorAccountId) {
      throw new AppError('CANNOT_MODIFY_SELF', 409, { detail: `cannot ${detail}` });
    }
  }

  private assertNotAnonymized(account: Account): void {
    if (account.status === 'anonymized') {
      throw new AppError('ACCOUNT_ANONYMIZED', 409, {
        detail: 'cannot modify an anonymized staff account',
      });
    }
  }

  private async requireStaffAccount(accountId: string): Promise<Account> {
    const account = await this.prisma.account.findUnique({ where: { id: accountId } });
    if (!account || account.plane !== 'staff') {
      throw new AppError('NOT_FOUND', 404, { detail: 'no such staff account' });
    }
    return account;
  }

  private async view(accountId: string): Promise<StaffAccount> {
    const account = await this.prisma.account.findUniqueOrThrow({
      where: { id: accountId },
      include: { grants: { include: { role: true } }, totpSecret: true },
    });
    return toStaffAccount(account);
  }
}

function toStaffAccount(account: AccountWithGrantsAndTotp): StaffAccount {
  return {
    id: account.id,
    email: account.email,
    status: account.status,
    roles: [...new Set(account.grants.map((g) => g.role.key))] as StaffAccount['roles'],
    totpEnrolled: account.totpSecret?.confirmedAt != null,
    createdAt: account.createdAt.toISOString(),
  };
}

function pick(meta: RequestMeta): { ip?: string; correlationId?: string } {
  return {
    ...(meta.ip !== undefined ? { ip: meta.ip } : {}),
    ...(meta.correlationId !== undefined ? { correlationId: meta.correlationId } : {}),
  };
}

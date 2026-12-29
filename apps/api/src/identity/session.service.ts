import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma, Session } from '@shopnetic/db';
import type { AuthTokens, StaffSession } from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { AppError } from '../common/app-error.js';
import { AuditService } from '../audit/audit.service.js';
import { RedisService } from '../redis/redis.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { clampLimit, paginate } from '../common/pagination.js';
import { generateOpaqueToken, hashOpaqueToken } from './opaque-token.js';
import { parseUserAgent } from './user-agent.js';
import type { RequestMeta } from './identity.service.js';
import { AccessTokenService, STAFF_AUDIENCE, STOREFRONT_AUDIENCE } from './access-token.service.js';

function pick(meta: RequestMeta): { ip?: string; correlationId?: string } {
  return {
    ...(meta.ip !== undefined ? { ip: meta.ip } : {}),
    ...(meta.correlationId !== undefined ? { correlationId: meta.correlationId } : {}),
  };
}

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 100;

type SessionWithAccountEmail = Session & { account: { email: string } };

function toStaffSession(row: SessionWithAccountEmail, currentSessionId?: string): StaffSession {
  const { browser, os, deviceLabel } = parseUserAgent(row.userAgent);
  return {
    id: row.id,
    accountId: row.accountId,
    accountEmail: row.account.email,
    ip: row.ip,
    browser,
    os,
    deviceLabel,
    issuedAt: row.issuedAt.toISOString(),
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    expiresAt: row.expiresAt.toISOString(),
    isCurrent: row.id === currentSessionId,
  };
}

export interface SessionContext {
  ip?: string;
  userAgent?: string;
  correlationId?: string;
}

export interface IssuedSession {
  sessionId: string;
  accountId: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface RotatedSessionResult {
  session: IssuedSession;
  tokens: AuthTokens;
}

const gracePayloadSchema = z.object({
  sessionId: z.string(),
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresIn: z.number().int(),
  refreshExpiresAt: z.string(),
});
type GracePayload = z.infer<typeof gracePayloadSchema>;

class ConcurrentRotationRaceError extends Error {
  constructor() {
    super('Concurrent session rotation race detected');
    this.name = 'ConcurrentRotationRaceError';
  }
}

/**
 * Refresh-token sessions with rotation and reuse detection (plan/16 section 1).
 * One row per issued token; a `family_id` links a rotation chain. Presenting a
 * token that was already rotated out revokes the whole family.
 */
@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
    private readonly crypto: SecretBoxService,
    private readonly accessTokens: AccessTokenService,
  ) {}

  /** `refreshTtlMs` overrides the default (buyer) 30-day lifetime — staff pass 8h. */
  async create(
    accountId: string,
    ctx: SessionContext,
    refreshTtlMs: number = this.defaultRefreshTtlMs(),
  ): Promise<IssuedSession> {
    const refreshToken = generateOpaqueToken();
    const now = new Date();
    const refreshExpiresAt = new Date(now.getTime() + refreshTtlMs);
    const session = await this.prisma.session.create({
      data: {
        accountId,
        familyId: randomUUID(),
        refreshTokenHash: hashOpaqueToken(refreshToken),
        ip: ctx.ip ?? null,
        userAgent: ctx.userAgent ?? null,
        issuedAt: now,
        lastUsedAt: now,
        expiresAt: refreshExpiresAt,
      },
    });
    return { sessionId: session.id, accountId, refreshToken, refreshExpiresAt };
  }

  private async tryReadGracePayload(
    graceKey: string,
    accountId: string,
    familyId: string,
    maxAttempts = 1,
  ): Promise<RotatedSessionResult | null> {
    const graceTtl = this.env.REFRESH_ROTATION_GRACE_SECONDS ?? 15;
    if (graceTtl <= 0) return null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const cachedEncrypted = await this.redis.client.get(graceKey);
        if (cachedEncrypted) {
          const decrypted = this.crypto.decrypt(cachedEncrypted);
          const parsed = gracePayloadSchema.safeParse(JSON.parse(decrypted));
          if (parsed.success) {
            const cached = parsed.data;
            // K2: Check replacement session is still active (logout invalidates it)
            const replacement = await this.prisma.session.findUnique({
              where: { id: cached.sessionId },
            });
            if (
              !replacement ||
              replacement.revokedAt !== null ||
              replacement.expiresAt <= new Date()
            ) {
              throw new AppError('REFRESH_TOKEN_INVALID', 401, { detail: 'session revoked' });
            }

            this.logger.debug(
              `idempotent refresh rotation returned from grace window for family ${familyId}`,
            );
            return {
              session: {
                sessionId: cached.sessionId,
                accountId,
                refreshToken: cached.refreshToken,
                refreshExpiresAt: new Date(cached.refreshExpiresAt),
              },
              tokens: {
                accessToken: cached.accessToken,
                tokenType: 'Bearer',
                expiresIn: cached.expiresIn,
              },
            };
          }
        }
      } catch (err) {
        if (err instanceof AppError) throw err;
        /* retry on decrypt/parse transient error */
      }
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 25));
      }
    }
    return null;
  }

  async rotate(
    presentedToken: string,
    ctx: SessionContext,
    audience?: string,
  ): Promise<RotatedSessionResult> {
    const tokenHash = hashOpaqueToken(presentedToken);
    const graceTtl = this.env.REFRESH_ROTATION_GRACE_SECONDS ?? 15;
    const graceKey = `refresh:grace:${tokenHash}`;

    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: tokenHash },
      include: { account: true },
    });
    if (!session) {
      throw new AppError('REFRESH_TOKEN_INVALID', 401, { detail: 'unknown refresh token' });
    }
    // A session never crosses planes (plan/03): a marketplace refresh must not give a staff token
    // or the other way round. The session itself stays valid where it belongs.
    if (audience && (audience === STAFF_AUDIENCE) !== (session.account.plane === 'staff')) {
      throw new AppError('REFRESH_TOKEN_INVALID', 401, {
        detail: 'refresh token of another plane',
      });
    }

    if (session.revokedAt || session.replacedById) {
      if (session.revokedReason === 'rotation' && graceTtl > 0) {
        const revokedTimestamp = session.revokedAt?.getTime() ?? 0;
        const elapsedSec = (Date.now() - revokedTimestamp) / 1000;
        // K3: Poll briefly within the grace window to close commit->Redis gap
        if (elapsedSec <= graceTtl) {
          const graceResult = await this.tryReadGracePayload(
            graceKey,
            session.accountId,
            session.familyId,
            20,
          );
          if (graceResult) {
            return graceResult;
          }
          this.logger.warn(
            `grace window poll gave up for family ${session.familyId} within window (${elapsedSec.toFixed(1)}s <= ${graceTtl}s) — possible Redis outage or cache write failure`,
          );
        }
      }

      // One audit row per family: a family already revoked for reuse is only logged again.
      const alreadyFlagged =
        (await this.prisma.session.count({
          where: { familyId: session.familyId, revokedReason: 'reuse_detected' },
        })) > 0;
      await this.revokeFamily(session.familyId, 'reuse_detected');
      this.logger.warn(`refresh token reuse detected — revoked family ${session.familyId}`);
      if (!alreadyFlagged)
        await this.audit.record({
          actorAccountId: session.accountId,
          action: 'identity.token_reuse_detected',
          targetType: 'session_family',
          targetId: session.familyId,
          reason: 'rotated-out refresh token was presented again',
          ...(ctx.ip !== undefined ? { ip: ctx.ip } : {}),
          ...(ctx.correlationId !== undefined ? { correlationId: ctx.correlationId } : {}),
        });
      throw new AppError('SESSION_REVOKED', 401, {
        detail: 'refresh token reuse detected; all sessions in this family revoked',
      });
    }

    if (session.expiresAt <= new Date()) {
      throw new AppError('REFRESH_TOKEN_INVALID', 401, { detail: 'refresh token expired' });
    }

    const refreshToken = generateOpaqueToken();
    const now = new Date();
    // Preserve the session family's lifetime kind (buyer 30d vs staff 8h).
    const lifetimeMs = session.expiresAt.getTime() - session.issuedAt.getTime();
    const refreshExpiresAt = new Date(now.getTime() + lifetimeMs);

    let nextSessionId: string;

    try {
      const next = await this.prisma.$transaction(async (tx) => {
        const created = await tx.session.create({
          data: {
            accountId: session.accountId,
            familyId: session.familyId,
            refreshTokenHash: hashOpaqueToken(refreshToken),
            ip: ctx.ip ?? null,
            userAgent: ctx.userAgent ?? null,
            issuedAt: now,
            lastUsedAt: now,
            expiresAt: refreshExpiresAt,
          },
        });

        const updateRes = await tx.session.updateMany({
          where: {
            id: session.id,
            replacedById: null,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
            revokedReason: 'rotation',
            replacedById: created.id,
            lastUsedAt: now,
          },
        });

        if (updateRes.count !== 1) {
          throw new ConcurrentRotationRaceError();
        }

        return created;
      });

      nextSessionId = next.id;
    } catch (err) {
      if (err instanceof ConcurrentRotationRaceError) {
        const graceResult = await this.tryReadGracePayload(
          graceKey,
          session.accountId,
          session.familyId,
          20,
        );
        if (graceResult) {
          return graceResult;
        }
      }
      throw err;
    }

    const aud =
      audience ?? (session.account?.plane === 'staff' ? STAFF_AUDIENCE : STOREFRONT_AUDIENCE);
    const tokens = await this.accessTokens.issue(session.accountId, nextSessionId, aud);

    if (graceTtl > 0) {
      try {
        const gracePayload: GracePayload = {
          sessionId: nextSessionId,
          accessToken: tokens.accessToken,
          refreshToken,
          expiresIn: tokens.expiresIn,
          refreshExpiresAt: refreshExpiresAt.toISOString(),
        };
        const encrypted = this.crypto.encrypt(JSON.stringify(gracePayload));
        await this.redis.client.set(graceKey, encrypted, 'EX', graceTtl);
      } catch (err) {
        this.logger.warn(`failed to save grace window refresh token in redis: ${err}`);
      }
    }

    return {
      session: {
        sessionId: nextSessionId,
        accountId: session.accountId,
        refreshToken,
        refreshExpiresAt,
      },
      tokens,
    };
  }

  /** Read-only: returns the account for a still-valid refresh token, else throws. */
  async resolveActive(presentedToken: string): Promise<{ accountId: string }> {
    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: hashOpaqueToken(presentedToken) },
    });
    if (!session || session.revokedAt || session.replacedById || session.expiresAt <= new Date()) {
      throw new AppError('UNAUTHENTICATED', 401, { detail: 'no active session' });
    }
    return { accountId: session.accountId };
  }

  async revokeByToken(
    presentedToken: string,
    reason: 'logout' | 'password_change' | 'admin' = 'logout',
  ): Promise<void> {
    await this.prisma.session.updateMany({
      where: { refreshTokenHash: hashOpaqueToken(presentedToken), revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  /**
   * "Log out this one device", by the session id a list gave out. `scopeAccountId` is the account
   * the caller may act on: another account's session answers 404, like an id that does not exist.
   * Ends the whole family, because the device may have renewed its session since the list was
   * loaded. Returns false when the device was signed out already.
   */
  async revokeById(
    sessionId: string,
    scopeAccountId: string,
    reason: 'logout' | 'admin' = 'logout',
  ): Promise<boolean> {
    const session = await this.prisma.session.findFirst({
      where: { id: sessionId, accountId: scopeAccountId },
      select: { familyId: true },
    });
    if (!session) throw new AppError('NOT_FOUND', 404, { detail: 'session not found' });
    const ended = await this.endSessions(this.prisma, { familyId: session.familyId }, reason);
    return ended > 0;
  }

  /**
   * Is the device behind this session id still signed in? An access token names the session it was
   * made from, which has been replaced by a newer one of the same family after a renewal.
   */
  async isSignedIn(sessionId: string, accountId: string): Promise<boolean> {
    const session = await this.prisma.session.findFirst({
      where: { id: sessionId, accountId },
      select: { familyId: true },
    });
    if (!session) return false;
    const live = await this.prisma.session.findFirst({
      where: { familyId: session.familyId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    return live !== null;
  }

  /**
   * Runs twice: a renewal at the same moment holds the old row, and its new row is only visible to
   * the second statement.
   */
  private async endSessions(
    db: Pick<Prisma.TransactionClient, 'session'>,
    where: Prisma.SessionWhereInput,
    reason: 'logout' | 'admin' | 'password_change',
  ): Promise<number> {
    let ended = 0;
    for (let pass = 0; pass < 2; pass++) {
      const { count } = await db.session.updateMany({
        where: { ...where, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: reason },
      });
      ended += count;
    }
    return ended;
  }

  /** Every still-active session for an account — deprovisioning, a forced
   * password reset, "log out all other devices", etc. `ActorService` already
   * blocks a non-`active` account on its very next request regardless, so
   * this is belt-and-suspenders: it makes the account look signed-out
   * immediately rather than merely refuse to do anything the next time it
   * tries. `exceptSessionId` is for the self-service "log out everywhere
   * else" case — bulk-revoking your *own* current session mid-request would
   * lock you out of the very action you just took; there's no equivalent
   * exception when an admin bulk-revokes *someone else's* sessions, since
   * none of them can be the admin's own current one. */
  async revokeAllForAccount(
    accountId: string,
    reason: 'admin' | 'password_change' | 'logout',
    exceptSessionId?: string,
  ): Promise<void> {
    await this.prisma.session.updateMany({
      where: {
        accountId,
        revokedAt: null,
        ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
      },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  /**
   * After a password change: ends every sign-in of the account but `keepSessionId`'s device (the
   * whole family, its token may have rotated meanwhile). Runs in the caller's transaction.
   */
  async revokeForNewPassword(
    accountId: string,
    db: Prisma.TransactionClient,
    keepSessionId?: string,
  ): Promise<void> {
    const kept = keepSessionId
      ? await db.session.findFirst({
          where: { id: keepSessionId, accountId },
          select: { familyId: true },
        })
      : null;
    await this.endSessions(
      db,
      { accountId, ...(kept ? { familyId: { not: kept.familyId } } : {}) },
      'password_change',
    );
  }

  /** One account's still-valid sessions — the self-service "my devices" view,
   * and the same query an admin viewing another staff member's sessions
   * uses. Ordered `id desc` (UUIDv7, so newest-issued/rotated first) —
   * mirrors `StaffAccountsService.list()`'s own reasoning for using `id` as
   * the keyset-pagination cursor field: stable and unique, unlike
   * `lastUsedAt` which can tie or (per the schema) be null. */
  async listForAccount(
    accountId: string,
    opts: { cursor?: string; limit?: number; currentSessionId?: string } = {},
  ): Promise<{ sessions: StaffSession[]; nextCursor?: string }> {
    const take = clampLimit(opts.limit ?? DEFAULT_LIST_LIMIT, 1, MAX_LIST_LIMIT);
    const rows = await this.prisma.session.findMany({
      where: { accountId, revokedAt: null, expiresAt: { gt: new Date() } },
      include: { account: { select: { email: true } } },
      orderBy: { id: 'desc' },
      take: take + 1,
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    });
    const { page, nextCursor } = paginate(rows, take);
    return {
      sessions: page.map((r) => toStaffSession(r, opts.currentSessionId)),
      ...(nextCursor ? { nextCursor } : {}),
    };
  }

  /** Every staff account's still-valid sessions, flattened — the Super
   * Admin-only "All sessions" tab. Spans every staff account, including the
   * viewer's own, so `currentSessionId` matters here just as much as in
   * `listForAccount` — found live: the viewer's own current session showed
   * up unmarked and revocable through this list, same bug class as the
   * missing `isCurrent` would cause anywhere else. */
  async listAll(
    opts: { cursor?: string; limit?: number; currentSessionId?: string } = {},
  ): Promise<{ sessions: StaffSession[]; nextCursor?: string }> {
    const take = clampLimit(opts.limit ?? DEFAULT_LIST_LIMIT, 1, MAX_LIST_LIMIT);
    const rows = await this.prisma.session.findMany({
      where: { revokedAt: null, expiresAt: { gt: new Date() }, account: { plane: 'staff' } },
      include: { account: { select: { email: true } } },
      orderBy: { id: 'desc' },
      take: take + 1,
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    });
    const { page, nextCursor } = paginate(rows, take);
    return {
      sessions: page.map((r) => toStaffSession(r, opts.currentSessionId)),
      ...(nextCursor ? { nextCursor } : {}),
    };
  }

  /** Self-service: log out exactly one of the caller's own devices. Every
   * other staff-lifecycle self-action (`changePassword`, …) is audited the
   * same way — `actorAccountId` is the account acting on itself. */
  async revokeOwnSession(
    accountId: string,
    sessionId: string,
    meta: RequestMeta = {},
  ): Promise<void> {
    if (!(await this.revokeById(sessionId, accountId, 'logout'))) return;
    await this.audit.record({
      actorAccountId: accountId,
      action: 'identity.staff_session_revoked',
      targetType: 'account',
      targetId: accountId,
      after: { sessionId },
      ...pick(meta),
    });
  }

  /** Self-service: "log out everywhere else" — every session but the one
   * making this request. */
  async revokeOwnOtherSessions(
    accountId: string,
    currentSessionId: string,
    meta: RequestMeta = {},
  ): Promise<void> {
    await this.revokeAllForAccount(accountId, 'logout', currentSessionId);
    await this.audit.record({
      actorAccountId: accountId,
      action: 'identity.staff_sessions_revoked_all',
      targetType: 'account',
      targetId: accountId,
      after: { exceptCurrent: true },
      ...pick(meta),
    });
  }

  private async revokeFamily(familyId: string, reason: 'reuse_detected' | 'admin'): Promise<void> {
    await this.prisma.session.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  private defaultRefreshTtlMs(): number {
    return this.env.AUTH_REFRESH_TTL_DAYS * 86_400_000;
  }
}

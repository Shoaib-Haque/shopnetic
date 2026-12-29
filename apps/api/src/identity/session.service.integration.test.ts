import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { RedisService } from '../redis/redis.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { AccessTokenService } from './access-token.service.js';
import { JwksService } from '../crypto/jwks.service.js';
import type { ApiEnv } from '../config/env.js';
import { hashOpaqueToken } from './opaque-token.js';
import { AppError } from '../common/app-error.js';
import { SessionService } from './session.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('SessionService (integration)', () => {
  let prisma: PrismaClient;
  let sessions: SessionService;
  let sessionsWithGrace: SessionService;
  let redis: RedisService;
  let crypto: SecretBoxService;
  let accountId: string;
  let otherAccountId: string;
  const stamp = Date.now();

  beforeAll(async () => {
    prisma = getPrismaClient();
    const px = prisma as PrismaService;

    redis = new RedisService({
      REDIS_URL: process.env['REDIS_URL'] ?? 'redis://localhost:6380',
    } as ApiEnv);
    await redis.onModuleInit();

    crypto = new SecretBoxService({
      NODE_ENV: 'test',
      TOTP_ENC_KEY: Buffer.alloc(32, 1).toString('base64'),
    } as ApiEnv);

    const jwks = new JwksService({
      NODE_ENV: 'test',
      JWT_ISSUER: 'https://shopnetic.test',
      JWT_ACCESS_TTL_SECONDS: 900,
    } as ApiEnv);
    await jwks.onModuleInit();

    const accessTokens = new AccessTokenService({ JWT_ACCESS_TTL_SECONDS: 900 } as ApiEnv, jwks);

    const audit = new AuditService(px);

    sessions = new SessionService(
      px,
      {
        AUTH_REFRESH_TTL_DAYS: 30,
        REFRESH_ROTATION_GRACE_SECONDS: 0,
        JWT_ACCESS_TTL_SECONDS: 900,
      } as ApiEnv,
      audit,
      redis,
      crypto,
      accessTokens,
    );

    sessionsWithGrace = new SessionService(
      px,
      {
        AUTH_REFRESH_TTL_DAYS: 30,
        REFRESH_ROTATION_GRACE_SECONDS: 15,
        JWT_ACCESS_TTL_SECONDS: 900,
      } as ApiEnv,
      audit,
      redis,
      crypto,
      accessTokens,
    );

    const account = await prisma.account.create({
      data: { email: `itest-session-${stamp}@shopnetic.test`, plane: 'staff', status: 'active' },
    });
    accountId = account.id;
    const other = await prisma.account.create({
      data: {
        email: `itest-session-other-${stamp}@shopnetic.test`,
        plane: 'staff',
        status: 'active',
      },
    });
    otherAccountId = other.id;
  });

  afterAll(async () => {
    if (redis) {
      await redis.onModuleDestroy();
    }
    if (!prisma) return;
    const ids = [accountId, otherAccountId].filter(Boolean);
    await prisma.session.deleteMany({ where: { accountId: { in: ids } } });
    await prisma.auditEvent.deleteMany({ where: { actorAccountId: { in: ids } } });
    await prisma.account.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it("lists an account's own active sessions, marking the current one", async () => {
    const a = await sessions.create(accountId, { userAgent: 'itest-ua-a', ip: '1.1.1.1' });
    const b = await sessions.create(accountId, { userAgent: 'itest-ua-b', ip: '2.2.2.2' });

    const { sessions: list } = await sessions.listForAccount(accountId, {
      currentSessionId: a.sessionId,
    });
    const ids = list.map((s) => s.id);
    expect(ids).toContain(a.sessionId);
    expect(ids).toContain(b.sessionId);
    expect(list.find((s) => s.id === a.sessionId)?.isCurrent).toBe(true);
    expect(list.find((s) => s.id === b.sessionId)?.isCurrent).toBe(false);
  });

  it('parses the raw user agent into browser/os/deviceLabel', async () => {
    const s = await sessions.create(accountId, {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    });
    const { sessions: list } = await sessions.listForAccount(accountId);
    const row = list.find((r) => r.id === s.sessionId);
    expect(row?.browser).toBe('Chrome');
    expect(row?.os).toBe('macOS');
    expect(row?.deviceLabel).toBe('Chrome on macOS');
  });

  it('a null/missing user agent parses to "Unknown device" rather than throwing', async () => {
    const s = await sessions.create(accountId, {});
    const { sessions: list } = await sessions.listForAccount(accountId);
    const row = list.find((r) => r.id === s.sessionId);
    expect(row?.browser).toBeNull();
    expect(row?.os).toBeNull();
    expect(row?.deviceLabel).toBe('Unknown device');
  });

  it('revokeById is scoped to the given account — another account answers 404 and stays signed in (RV-34)', async () => {
    const mine = await sessions.create(accountId, {});
    const theirs = await sessions.create(otherAccountId, {});

    // wrong scope on purpose — accountId, not otherAccountId
    await expect(sessions.revokeById(theirs.sessionId, accountId, 'admin')).rejects.toMatchObject({
      status: 404,
    });
    const theirsRow = await prisma.session.findUniqueOrThrow({ where: { id: theirs.sessionId } });
    expect(theirsRow.revokedAt).toBeNull();

    await sessions.revokeById(mine.sessionId, accountId, 'admin');
    const mineRow = await prisma.session.findUniqueOrThrow({ where: { id: mine.sessionId } });
    expect(mineRow.revokedAt).not.toBeNull();
    expect(mineRow.revokedReason).toBe('admin');
  });

  it('revokeAllForAccount with exceptSessionId revokes every other session, keeping the excepted one active', async () => {
    const keep = await sessions.create(accountId, {});
    const gone1 = await sessions.create(accountId, {});
    const gone2 = await sessions.create(accountId, {});

    await sessions.revokeAllForAccount(accountId, 'logout', keep.sessionId);

    const rows = await prisma.session.findMany({
      where: { id: { in: [keep.sessionId, gone1.sessionId, gone2.sessionId] } },
    });
    expect(rows.find((r) => r.id === keep.sessionId)?.revokedAt).toBeNull();
    expect(rows.find((r) => r.id === gone1.sessionId)?.revokedAt).not.toBeNull();
    expect(rows.find((r) => r.id === gone2.sessionId)?.revokedAt).not.toBeNull();
  });

  it('revokeOwnSession revokes the row and writes an audit event', async () => {
    const s = await sessions.create(accountId, {});
    await sessions.revokeOwnSession(accountId, s.sessionId);

    const row = await prisma.session.findUniqueOrThrow({ where: { id: s.sessionId } });
    expect(row.revokedAt).not.toBeNull();
    expect(row.revokedReason).toBe('logout');

    const event = await prisma.auditEvent.findFirstOrThrow({
      where: { action: 'identity.staff_session_revoked', targetId: accountId },
      orderBy: { createdAt: 'desc' },
    });
    expect(event.after).toMatchObject({ sessionId: s.sessionId });
  });

  it('writes no audit row when nothing was signed out (RV-34)', async () => {
    const rows = () =>
      prisma.auditEvent.count({
        where: { action: 'identity.staff_session_revoked', targetId: accountId },
      });
    const s = await sessions.create(accountId, {});
    await sessions.revokeOwnSession(accountId, s.sessionId);
    const before = await rows();

    // The second click: signed out already.
    await sessions.revokeOwnSession(accountId, s.sessionId);
    await expect(sessions.revokeOwnSession(accountId, randomUUID())).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(await rows()).toBe(before);
  });

  it('knows a renewed device as signed in, and signs it out by its older session id', async () => {
    const first = await sessions.create(accountId, {});
    const renewed = await sessions.rotate(first.refreshToken, {});
    expect(await sessions.isSignedIn(first.sessionId, accountId)).toBe(true);
    expect(await sessions.isSignedIn(first.sessionId, otherAccountId)).toBe(false);

    await sessions.revokeOwnSession(accountId, first.sessionId);
    const row = await prisma.session.findUniqueOrThrow({
      where: { id: renewed.session.sessionId },
    });
    expect(row.revokedAt).not.toBeNull();
    expect(await sessions.isSignedIn(first.sessionId, accountId)).toBe(false);
    expect(await sessions.isSignedIn(renewed.session.sessionId, accountId)).toBe(false);
  });

  it('revokeOwnOtherSessions keeps only the current session and writes an audit event', async () => {
    const current = await sessions.create(accountId, {});
    const other = await sessions.create(accountId, {});

    await sessions.revokeOwnOtherSessions(accountId, current.sessionId);

    const rows = await prisma.session.findMany({
      where: { id: { in: [current.sessionId, other.sessionId] } },
    });
    expect(rows.find((r) => r.id === current.sessionId)?.revokedAt).toBeNull();
    expect(rows.find((r) => r.id === other.sessionId)?.revokedAt).not.toBeNull();

    const event = await prisma.auditEvent.findFirstOrThrow({
      where: { action: 'identity.staff_sessions_revoked_all', targetId: accountId },
      orderBy: { createdAt: 'desc' },
    });
    expect(event.after).toMatchObject({ exceptCurrent: true });
  });

  it('listAll spans multiple accounts (staff plane only)', async () => {
    const mine = await sessions.create(accountId, {});
    const other = await sessions.create(otherAccountId, {});

    const { sessions: list } = await sessions.listAll({ limit: 100 });
    const ids = list.map((s) => s.id);
    expect(ids).toContain(mine.sessionId);
    expect(ids).toContain(other.sessionId);
  });

  it("listAll marks the caller's own row isCurrent when currentSessionId is passed — it spans every account, including the viewer's own", async () => {
    const mine = await sessions.create(accountId, {});
    const other = await sessions.create(otherAccountId, {});

    const { sessions: list } = await sessions.listAll({
      limit: 100,
      currentSessionId: mine.sessionId,
    });
    expect(list.find((s) => s.id === mine.sessionId)?.isCurrent).toBe(true);
    expect(list.find((s) => s.id === other.sessionId)?.isCurrent).toBe(false);
  });

  it('listForAccount paginates with a cursor, never repeating a row', async () => {
    const created = [
      await sessions.create(accountId, {}),
      await sessions.create(accountId, {}),
      await sessions.create(accountId, {}),
    ];

    const seen = new Set<string>();
    let cursor: string | undefined;
    let guard = 0;
    do {
      const page = await sessions.listForAccount(accountId, {
        ...(cursor ? { cursor } : {}),
        limit: 2,
      });
      for (const s of page.sessions) {
        expect(seen.has(s.id)).toBe(false);
        seen.add(s.id);
      }
      cursor = page.nextCursor;
      guard += 1;
    } while (cursor && guard < 20);

    for (const c of created) expect(seen.has(c.sessionId)).toBe(true);
  });

  describe('refresh rotation with grace window', () => {
    it('concurrent rotate x2 -> one new session, both callers get the same tokens, family intact', async () => {
      const initial = await sessionsWithGrace.create(accountId, {});
      const token = initial.refreshToken;

      const [res1, res2] = await Promise.all([
        sessionsWithGrace.rotate(token, { ip: '127.0.0.1' }),
        sessionsWithGrace.rotate(token, { ip: '127.0.0.1' }),
      ]);

      expect(res1.session.sessionId).toBe(res2.session.sessionId);
      expect(res1.session.refreshToken).toBe(res2.session.refreshToken);
      expect(res1.tokens.accessToken).toBe(res2.tokens.accessToken);
      expect(res1.tokens.expiresIn).toBe(900);

      const initialSession = await prisma.session.findUniqueOrThrow({
        where: { id: initial.sessionId },
      });
      const dbSessions = await prisma.session.findMany({
        where: { familyId: initialSession.familyId },
      });
      // Exactly 2 sessions in this family: initial (rotated) and next (active)
      expect(dbSessions).toHaveLength(2);

      const oldSession = dbSessions.find((s) => s.id === initial.sessionId);
      expect(oldSession?.revokedAt).not.toBeNull();
      expect(oldSession?.revokedReason).toBe('rotation');
      expect(oldSession?.replacedById).toBe(res1.session.sessionId);

      const newSession = dbSessions.find((s) => s.id === res1.session.sessionId);
      expect(newSession?.revokedAt).toBeNull();
      expect(newSession?.replacedById).toBeNull();
    });

    it('reuse after grace window (expired grace key) -> family revoked + audit', async () => {
      const initial = await sessionsWithGrace.create(accountId, {});
      const rotated = await sessionsWithGrace.rotate(initial.refreshToken, {});

      // Simulate grace window expiration by deleting the Redis grace key
      const tokenHash = hashOpaqueToken(initial.refreshToken);
      await redis.client.del(`refresh:grace:${tokenHash}`);

      // Presenting the rotated token again after grace window triggers reuse detection
      let err: unknown;
      try {
        await sessionsWithGrace.rotate(initial.refreshToken, {});
      } catch (e) {
        err = e;
      }

      expect(err).toBeInstanceOf(AppError);
      if (err instanceof AppError) {
        expect(err.code).toBe('SESSION_REVOKED');
        expect(err.status).toBe(401);
      }

      // Verify the active session in the family was revoked with reuse_detected
      const rotatedSession = await prisma.session.findUniqueOrThrow({
        where: { id: rotated.session.sessionId },
      });
      expect(rotatedSession.revokedAt).not.toBeNull();
      expect(rotatedSession.revokedReason).toBe('reuse_detected');

      // Verify no active session remains in this family
      const initialRow = await prisma.session.findUniqueOrThrow({
        where: { id: initial.sessionId },
      });
      const activeCount = await prisma.session.count({
        where: { familyId: initialRow.familyId, revokedAt: null },
      });
      expect(activeCount).toBe(0);

      // Verify audit record was created
      const auditEvent = await prisma.auditEvent.findFirst({
        where: {
          action: 'identity.token_reuse_detected',
          targetType: 'session_family',
          actorAccountId: accountId,
        },
        orderBy: { createdAt: 'desc' },
      });
      expect(auditEvent).not.toBeNull();
      expect(auditEvent?.reason).toBe('rotated-out refresh token was presented again');

      // Presenting it again is still refused, but the family gets no second audit row.
      await expect(sessionsWithGrace.rotate(initial.refreshToken, {})).rejects.toMatchObject({
        code: 'SESSION_REVOKED',
      });
      expect(
        await prisma.auditEvent.count({
          where: {
            action: 'identity.token_reuse_detected',
            targetType: 'session_family',
            targetId: initialRow.familyId,
          },
        }),
      ).toBe(1);
    });

    it('step-1 guard: updateMany count 0 rolls back and safely returns grace tokens', async () => {
      const initial = await sessionsWithGrace.create(accountId, {});
      const tokenHash = hashOpaqueToken(initial.refreshToken);
      const replacementId = randomUUID();
      const initialSession = await prisma.session.findUniqueOrThrow({
        where: { id: initial.sessionId },
      });

      const dummyReplacement = await prisma.session.create({
        data: {
          id: replacementId,
          accountId,
          familyId: initialSession.familyId,
          refreshTokenHash: hashOpaqueToken(randomUUID()),
          issuedAt: new Date(),
          lastUsedAt: new Date(),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });

      // Pre-populate the grace key as if a concurrent winner committed just before
      const gracePayload = {
        sessionId: dummyReplacement.id,
        accessToken: 'grace-winner-access-token',
        refreshToken: 'grace-winner-refresh-token',
        expiresIn: 900,
        refreshExpiresAt: new Date(Date.now() + 86400000).toISOString(),
      };
      await redis.client.set(
        `refresh:grace:${tokenHash}`,
        crypto.encrypt(JSON.stringify(gracePayload)),
        'EX',
        15,
      );

      // Mutate the session row so updateMany matches 0 rows (simulating another tx committed rotation)
      await prisma.session.update({
        where: { id: initial.sessionId },
        data: {
          replacedById: dummyReplacement.id,
          revokedAt: new Date(),
          revokedReason: 'rotation',
        },
      });

      const res = await sessionsWithGrace.rotate(initial.refreshToken, {});
      expect(res.session.sessionId).toBe(dummyReplacement.id);
      expect(res.session.refreshToken).toBe('grace-winner-refresh-token');
      expect(res.tokens.accessToken).toBe('grace-winner-access-token');
    });

    it('grace path throws REFRESH_TOKEN_INVALID (401) if replacement session was logged out within grace window without revoking family', async () => {
      const logoutAccount = await prisma.account.create({
        data: {
          email: `itest-logout-grace-${Date.now()}@shopnetic.test`,
          plane: 'staff',
          status: 'active',
        },
      });
      try {
        const initial = await sessionsWithGrace.create(logoutAccount.id, {});
        const rotated = await sessionsWithGrace.rotate(initial.refreshToken, {});

        // User logs out the new active session within the 15s grace window
        await sessionsWithGrace.revokeOwnSession(logoutAccount.id, rotated.session.sessionId);

        // Replaying the old token within 15s must recognize the replacement is dead
        let err: unknown;
        try {
          await sessionsWithGrace.rotate(initial.refreshToken, {});
        } catch (e) {
          err = e;
        }

        expect(err).toBeInstanceOf(AppError);
        if (err instanceof AppError) {
          expect(err.code).toBe('REFRESH_TOKEN_INVALID');
          expect(err.status).toBe(401);
        }

        // Assert that this does NOT trigger a token_reuse_detected audit event
        const reuseEvent = await prisma.auditEvent.findFirst({
          where: {
            action: 'identity.token_reuse_detected',
            targetType: 'session_family',
            actorAccountId: logoutAccount.id,
          },
        });
        expect(reuseEvent).toBeNull();
      } finally {
        await prisma.session.deleteMany({ where: { accountId: logoutAccount.id } });
        await prisma.auditEvent.deleteMany({ where: { actorAccountId: logoutAccount.id } });
        await prisma.account.deleteMany({ where: { id: logoutAccount.id } });
      }
    });

    it('reuse branch polls Redis and recovers during the commit-to-redis window', async () => {
      const initial = await sessionsWithGrace.create(accountId, {});
      const tokenHash = hashOpaqueToken(initial.refreshToken);

      const nextSession = await prisma.session.create({
        data: {
          accountId,
          familyId: (await prisma.session.findUniqueOrThrow({ where: { id: initial.sessionId } }))
            .familyId,
          refreshTokenHash: hashOpaqueToken(randomUUID()),
          issuedAt: new Date(),
          lastUsedAt: new Date(),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });

      // Mark old session rotated in DB, but Redis grace key is not yet set
      await prisma.session.update({
        where: { id: initial.sessionId },
        data: {
          revokedAt: new Date(),
          revokedReason: 'rotation',
          replacedById: nextSession.id,
        },
      });

      // After 30ms, simulate winner setting grace key in Redis
      setTimeout(async () => {
        const gracePayload = {
          sessionId: nextSession.id,
          accessToken: 'winner-delayed-access-token',
          refreshToken: 'winner-delayed-refresh-token',
          expiresIn: 900,
          refreshExpiresAt: new Date(Date.now() + 86400000).toISOString(),
        };
        await redis.client.set(
          `refresh:grace:${tokenHash}`,
          crypto.encrypt(JSON.stringify(gracePayload)),
          'EX',
          15,
        );
      }, 30);

      // Calling rotate() hits the reuse branch, polls Redis, finds the key and returns tokens
      const res = await sessionsWithGrace.rotate(initial.refreshToken, {});
      expect(res.session.sessionId).toBe(nextSession.id);
      expect(res.session.refreshToken).toBe('winner-delayed-refresh-token');
      expect(res.tokens.accessToken).toBe('winner-delayed-access-token');
    });
  });
});

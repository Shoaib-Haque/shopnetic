import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Module, type Type } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import type { Actor } from '@shopnetic/auth';
import { AuthGuard } from '../auth/auth.guard.js';
import { BuyerActiveGuard } from '../auth/buyer-active.guard.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AllExceptionsFilter } from '../common/all-exceptions.filter.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { API_ENV, loadApiEnv } from '../config/env.js';
import { JwksService } from '../crypto/jwks.service.js';
import { ActorService } from '../identity/actor.service.js';
import { STAFF_AUDIENCE } from '../identity/access-token.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';

/**
 * A real Nest HTTP app for one or more controllers, with the real auth, permission and rate-limit
 * guards, the real error filter and fake services (no database, no Redis). Tests what the unit and
 * integration tests cannot: guards, pipes and status codes over HTTP.
 *
 * Vitest (esbuild) does not emit `design:paramtypes`, so the constructor types Nest injects by are
 * written here by hand: `deps` lists each controller's constructor parameters in order.
 */
export interface ControllerUnderTest {
  controller: Type;
  /** Leave `value` out to get the app's own provider (`JwksService`, `PrismaService`, …). */
  deps: { token: Type; value?: object }[];
}

export interface HttpApp {
  /** Sends a JSON request; the body comes back parsed (or `null` when there is none). */
  request(
    method: string,
    path: string,
    options?: {
      actor?: Actor;
      body?: unknown;
      token?: string;
      ip?: string;
      audience?: string;
      /** Extra request headers (for example `x-visitor-token`). */
      headers?: Record<string, string>;
    },
  ): Promise<{ status: number; body: unknown; headers: Headers }>;
  /** plan/43 BM-D7: makes `BuyerActiveGuard` refuse this account (suspended or banned buyer). */
  blockBuyer(accountId: string): void;
  close(): Promise<void>;
}

/** Rate-limit counts in memory, per key. */
class MemoryRedis {
  private readonly counts = new Map<string, number>();
  async hitFixedWindow(key: string, windowSeconds: number) {
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    return { count, resetIn: windowSeconds };
  }
}

function paramTypes(target: Type, types: unknown[]): void {
  Reflect.defineMetadata('design:paramtypes', types, target);
}

export async function startHttpApp(units: ControllerUnderTest[]): Promise<HttpApp> {
  const env = loadApiEnv({ NODE_ENV: 'test', DATABASE_URL: 'postgresql://localhost/unused' });
  const jwks = new JwksService(env);
  await jwks.onModuleInit();
  const actors = new Map<string, Actor>();
  const actorService = { forAccount: async (id: string) => actors.get(id) ?? null };
  // `BuyerActiveGuard` reads the buyer status; this database knows only the blocked ones.
  const blockedBuyers = new Set<string>();
  const buyerStatusDb = {
    account: {
      findUnique: async ({ where }: { where: { id: string } }) => ({
        buyerStatus: blockedBuyers.has(where.id) ? 'suspended' : 'active',
      }),
    },
  };

  paramTypes(AuthGuard, [JwksService, ActorService]);
  paramTypes(StaffAuthGuard, [JwksService, ActorService]);
  paramTypes(PermissionGuard, [Reflector]);
  paramTypes(BuyerActiveGuard, [PrismaService]);
  // The third parameter comes from `@Inject(API_ENV)`.
  paramTypes(RateLimitGuard, [Reflector, RedisService, Object]);
  for (const u of units)
    paramTypes(
      u.controller,
      u.deps.map((d) => d.token),
    );

  @Module({
    controllers: units.map((u) => u.controller),
    providers: [
      { provide: API_ENV, useValue: env },
      { provide: JwksService, useValue: jwks },
      { provide: ActorService, useValue: actorService },
      { provide: RedisService, useValue: new MemoryRedis() },
      { provide: PrismaService, useValue: buyerStatusDb },
      ...units.flatMap((u) =>
        u.deps.flatMap((d) => (d.value ? [{ provide: d.token, useValue: d.value }] : [])),
      ),
    ],
  })
  class HttpTestModule {}

  const app = await NestFactory.create<NestExpressApplication>(HttpTestModule, { logger: false });
  // As in main.ts: the address is the last one the header names.
  app.set('trust proxy', 1);
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.listen(0, '127.0.0.1');
  const server: Server = app.getHttpServer();
  const address: AddressInfo | string | null = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  const base = `http://127.0.0.1:${address.port}`;

  return {
    async request(method, path, options = {}) {
      let token = options.token;
      if (options.actor) {
        actors.set(options.actor.accountId, options.actor);
        token = await jwks.signAccessToken({
          subject: options.actor.accountId,
          sessionId: 'test-session',
          audience: options.audience ?? STAFF_AUDIENCE,
          expiresInSeconds: 300,
        });
      }
      const res = await fetch(base + path, {
        method,
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          // The rate limit counts per address.
          ...(options.ip ? { 'x-forwarded-for': options.ip } : {}),
          ...options.headers,
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
      const text = await res.text();
      let body: unknown = null;
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = text;
        }
      }
      return { status: res.status, body, headers: res.headers };
    },
    blockBuyer: (accountId) => blockedBuyers.add(accountId),
    close: () => app.close(),
  };
}

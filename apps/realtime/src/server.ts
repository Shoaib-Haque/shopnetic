import { createServer, type Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { Redis } from 'ioredis';
import {
  REALTIME_GATEWAY_CHANNEL,
  REALTIME_NOTIFICATION_CHANNEL,
  REALTIME_RENEW_SECONDS,
  REALTIME_TICKET_AUDIENCE,
  realtimeGatewayEventSchema,
  realtimeNotificationPushSchema,
  realtimeTicketClaimsSchema,
  type RealtimeAdminQueue,
  type RealtimeNamespace,
} from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';

export interface RealtimeEnv {
  PORT: number;
  REDIS_URL: string;
  API_BASE_URL: string;
  /** Must equal the API's `JWT_ISSUER`. */
  JWT_ISSUER: string;
  CORS_ORIGINS: string[];
  MAX_CONNECTIONS_PER_USER: number;
}

export function loadRealtimeEnv(raw: NodeJS.ProcessEnv = process.env): RealtimeEnv {
  const port = Number(raw['PORT'] ?? '4001');
  const maxConn = Number(raw['REALTIME_MAX_CONNECTIONS_PER_USER'] ?? '10');
  const origins = (
    raw['REALTIME_CORS_ORIGINS'] ??
    'http://localhost:3000,http://localhost:3001,http://localhost:3002'
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    PORT: Number.isFinite(port) && port > 0 ? port : 4001,
    REDIS_URL: raw['REDIS_URL'] ?? 'redis://localhost:6380',
    API_BASE_URL: (raw['API_BASE_URL'] ?? 'http://localhost:4000').replace(/\/+$/, ''),
    JWT_ISSUER: raw['JWT_ISSUER'] ?? 'https://shopnetic.local',
    CORS_ORIGINS: origins,
    MAX_CONNECTIONS_PER_USER: Number.isFinite(maxConn) && maxConn > 0 ? maxConn : 10,
  };
}

/** What a valid ticket opens (plan/15 section 3). */
export interface TicketGrant {
  accountId: string;
  ns: RealtimeNamespace;
  queues: RealtimeAdminQueue[];
}

export type TicketVerifier = (ticket: string) => Promise<TicketGrant>;

/**
 * Accepts only `realtime` tickets from the API's JWKS. An access token has another audience and
 * is refused, so the browser never needs one.
 */
export function createTicketVerifier(apiBaseUrl: string, issuer: string): TicketVerifier {
  const jwks = createRemoteJWKSet(new URL(`${apiBaseUrl}/.well-known/jwks.json`));
  return async (ticket: string) => {
    const { payload } = await jwtVerify(ticket, jwks, {
      audience: REALTIME_TICKET_AUDIENCE,
      issuer,
    });
    const claims = realtimeTicketClaimsSchema.parse(payload);
    return { accountId: claims.sub, ns: claims.ns, queues: claims.queues };
  };
}

interface SocketGrant {
  accountId: string;
  queues: RealtimeAdminQueue[];
  /** ms epoch; the socket is closed after this unless `auth:renew` moved it. */
  renewBy: number;
}

export interface RealtimeGateway {
  httpServer: HttpServer;
  io: SocketIOServer;
  close(): Promise<void>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How often expired sockets are looked for. */
const RENEW_SWEEP_MS = 15_000;
const TYPING_THROTTLE_MS = 3000;

export interface TypingMembersReader {
  smembers(key: string): Promise<string[]>;
}

export function createRealtimeGateway(
  env: RealtimeEnv,
  options: {
    verifyTicket?: TicketVerifier;
    skipRedis?: boolean;
    skipRedisAdapter?: boolean;
    typingMembersReader?: TypingMembersReader;
    /** Tests only. */
    renewSeconds?: number;
    renewSweepMs?: number;
  } = {},
): RealtimeGateway {
  const log = createLogger({ service: 'realtime' });
  const verifyTicket =
    options.verifyTicket ?? createTicketVerifier(env.API_BASE_URL, env.JWT_ISSUER);
  const renewMs = (options.renewSeconds ?? REALTIME_RENEW_SECONDS) * 1000;
  const connectionCounts = new Map<string, number>();

  const httpServer = createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.CORS_ORIGINS,
      credentials: true,
    },
  });

  const grants = new WeakMap<Socket, SocketGrant>();
  const grantOf = (socket: Socket): SocketGrant | null => grants.get(socket) ?? null;

  const attachAuth = (ns: RealtimeNamespace, roomPrefix: 'user' | 'seller' | 'staff') => {
    const nsp = io.of(`/${ns}`);
    nsp.use(async (socket: Socket, next) => {
      const auth = socket.handshake.auth as { token?: unknown } | undefined;
      const ticket = typeof auth?.token === 'string' ? auth.token : '';
      if (!ticket) {
        next(new Error('UNAUTHENTICATED'));
        return;
      }
      let grant: TicketGrant;
      try {
        grant = await verifyTicket(ticket);
      } catch {
        next(new Error('UNAUTHENTICATED'));
        return;
      }
      // A ticket opens exactly one namespace.
      if (grant.ns !== ns) {
        next(new Error('UNAUTHENTICATED'));
        return;
      }
      const capKey = `${ns}:${grant.accountId}`;
      const active = connectionCounts.get(capKey) ?? 0;
      if (active >= env.MAX_CONNECTIONS_PER_USER) {
        next(new Error('TOO_MANY_CONNECTIONS'));
        return;
      }
      connectionCounts.set(capKey, active + 1);
      socket.on('disconnect', () => {
        const cur = connectionCounts.get(capKey) ?? 0;
        if (cur <= 1) connectionCounts.delete(capKey);
        else connectionCounts.set(capKey, cur - 1);
      });
      grants.set(socket, {
        accountId: grant.accountId,
        queues: grant.queues,
        renewBy: Date.now() + renewMs,
      });
      await socket.join(`${roomPrefix}:${grant.accountId}`);
      next();
    });
    nsp.on('connection', (socket) => {
      // A new ticket for the same account and namespace extends the socket's life.
      socket.on('auth:renew', async (ticket: unknown) => {
        const current = grantOf(socket);
        if (typeof ticket !== 'string' || !current) return;
        try {
          const grant = await verifyTicket(ticket);
          if (grant.ns !== ns || grant.accountId !== current.accountId) return;
          current.renewBy = Date.now() + renewMs;
          current.queues = grant.queues;
          // Permissions may have shrunk since the last ticket.
          for (const room of socket.rooms) {
            const queue = room.startsWith('queue:') ? room.slice('queue:'.length) : null;
            if (queue && !current.queues.some((q) => q === queue)) void socket.leave(room);
          }
        } catch {
          // An invalid ticket is ignored; the deadline closes the socket.
        }
      });
    });
    return nsp;
  };

  const buyerNsp = attachAuth('buyer', 'user');
  const sellerNsp = attachAuth('seller', 'seller');
  const adminNsp = attachAuth('admin', 'staff');
  const catalogNsp = io.of('/catalog');

  // Closes sockets that did not renew in time (logout, revoked session, deactivated account).
  const renewSweep = setInterval(() => {
    const now = Date.now();
    for (const nsp of [buyerNsp, sellerNsp, adminNsp]) {
      for (const socket of nsp.sockets.values()) {
        const grant = grantOf(socket);
        if (grant && grant.renewBy < now) {
          socket.emit('auth:expired');
          socket.disconnect(true);
        }
      }
    }
  }, options.renewSweepMs ?? RENEW_SWEEP_MS);
  renewSweep.unref();

  adminNsp.on('connection', (socket) => {
    // Only the queues the staff member's permissions opened in the ticket.
    socket.on('queue:subscribe', (queueName: unknown) => {
      const grant = grantOf(socket);
      if (grant && typeof queueName === 'string' && grant.queues.some((q) => q === queueName)) {
        void socket.join(`queue:${queueName}`);
      }
    });
    socket.on('queue:unsubscribe', (queueName: unknown) => {
      if (typeof queueName === 'string') void socket.leave(`queue:${queueName}`);
    });
  });

  catalogNsp.on('connection', (socket) => {
    socket.on('product:subscribe', (productId: unknown) => {
      if (typeof productId === 'string' && UUID_REGEX.test(productId)) {
        void socket.join(`product:${productId}`);
      }
    });
    socket.on('product:unsubscribe', (productId: unknown) => {
      if (typeof productId === 'string' && UUID_REGEX.test(productId)) {
        void socket.leave(`product:${productId}`);
      }
    });
  });

  let subRedis: Redis | null = null;
  let cmdRedis: Redis | null = null;
  let adapterPubRedis: Redis | null = null;
  let adapterSubRedis: Redis | null = null;

  if (!options.skipRedis && !options.typingMembersReader) {
    cmdRedis = new Redis(env.REDIS_URL);
  }
  const typingMembersReader: TypingMembersReader | null = options.typingMembersReader ?? cmdRedis;

  const typingLastSent = new WeakMap<Socket, Map<string, number>>();
  const attachTyping = (nsp: ReturnType<SocketIOServer['of']>, side: 'buyer' | 'seller') => {
    nsp.on('connection', (socket) => {
      socket.on('thread:typing', async (raw: unknown) => {
        if (!typingMembersReader) return;
        const threadId =
          typeof raw === 'object' &&
          raw !== null &&
          'threadId' in raw &&
          typeof raw.threadId === 'string'
            ? raw.threadId
            : '';
        if (!UUID_REGEX.test(threadId)) return;

        const grant = grantOf(socket);
        if (!grant) return;

        const now = Date.now();
        let perThread = typingLastSent.get(socket);
        if (!perThread) {
          perThread = new Map<string, number>();
          typingLastSent.set(socket, perThread);
        }
        const prev = perThread.get(threadId) ?? 0;
        if (now - prev < TYPING_THROTTLE_MS) return;
        perThread.set(threadId, now);

        let members: string[];
        try {
          members = await typingMembersReader.smembers(`messaging:thread:${threadId}:members`);
        } catch {
          perThread.set(threadId, prev);
          return;
        }
        const selfToken = `${side}:${grant.accountId}`;
        if (!members.includes(selfToken)) {
          perThread.set(threadId, prev);
          return;
        }

        const targetPrefix = side === 'buyer' ? 'seller:' : 'buyer:';
        // A shop can have several people answering (plan/53 SD5).
        for (const token of members.filter((m) => m.startsWith(targetPrefix))) {
          const targetAccountId = token.slice(targetPrefix.length);
          if (!targetAccountId) continue;
          if (side === 'buyer') {
            sellerNsp.to(`seller:${targetAccountId}`).emit('message.typing', { threadId });
          } else {
            buyerNsp.to(`user:${targetAccountId}`).emit('message.typing', { threadId });
          }
        }
      });
    });
  };
  attachTyping(buyerNsp, 'buyer');
  attachTyping(sellerNsp, 'seller');

  if (!options.skipRedis) {
    if (!options.skipRedisAdapter) {
      adapterPubRedis = new Redis(env.REDIS_URL);
      adapterSubRedis = adapterPubRedis.duplicate();
      io.adapter(createAdapter(adapterPubRedis, adapterSubRedis));
    }

    subRedis = new Redis(env.REDIS_URL);
    void subRedis
      .subscribe(REALTIME_NOTIFICATION_CHANNEL, REALTIME_GATEWAY_CHANNEL)
      .catch((err: unknown) => {
        log.error(
          { err: err instanceof Error ? err.message : String(err) },
          'failed to subscribe to realtime channels',
        );
      });

    subRedis.on('message', (channel: string, raw: string) => {
      try {
        if (channel === REALTIME_NOTIFICATION_CHANNEL) {
          const parsed = realtimeNotificationPushSchema.safeParse(JSON.parse(raw));
          if (!parsed.success) return;
          const { audience, accountId, notification, unreadCount } = parsed.data;
          if (audience === 'buyer') {
            buyerNsp.to(`user:${accountId}`).emit('notification', { notification, unreadCount });
          } else if (audience === 'seller') {
            sellerNsp.to(`seller:${accountId}`).emit('notification', { notification, unreadCount });
          } else {
            adminNsp.to(`staff:${accountId}`).emit('notification', { notification, unreadCount });
          }
          return;
        }

        if (channel === REALTIME_GATEWAY_CHANNEL) {
          const parsed = realtimeGatewayEventSchema.safeParse(JSON.parse(raw));
          if (!parsed.success) return;
          const { namespace, room, event, data } = parsed.data;
          if (namespace === '/buyer') {
            buyerNsp.to(room).emit(event, data);
          } else if (namespace === '/seller') {
            sellerNsp.to(room).emit(event, data);
          } else if (namespace === '/admin') {
            adminNsp.to(room).emit(event, data);
          } else {
            catalogNsp.to(room).emit(event, data);
          }
        }
      } catch (err: unknown) {
        log.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'failed to process realtime message',
        );
      }
    });
  }

  return {
    httpServer,
    io,
    async close() {
      clearInterval(renewSweep);
      await io.close();
      if (subRedis) await subRedis.quit();
      if (cmdRedis) await cmdRedis.quit();
      if (adapterSubRedis) await adapterSubRedis.quit();
      if (adapterPubRedis) await adapterPubRedis.quit();
      await new Promise<void>((resolve) => {
        if (!httpServer.listening) {
          resolve();
          return;
        }
        httpServer.close(() => resolve());
      });
    },
  };
}

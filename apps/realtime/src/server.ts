import { createServer, type Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { Redis } from 'ioredis';
import {
  REALTIME_GATEWAY_CHANNEL,
  REALTIME_NOTIFICATION_CHANNEL,
  realtimeGatewayEventSchema,
  realtimeNotificationPushSchema,
} from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';

export interface RealtimeEnv {
  PORT: number;
  REDIS_URL: string;
  API_BASE_URL: string;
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
    CORS_ORIGINS: origins,
    MAX_CONNECTIONS_PER_USER: Number.isFinite(maxConn) && maxConn > 0 ? maxConn : 10,
  };
}

export type TokenAudience = 'storefront' | 'admin';

export type TokenVerifier = (
  token: string,
  audience: TokenAudience,
) => Promise<{ accountId: string }>;

export function createJwksVerifier(apiBaseUrl: string): TokenVerifier {
  const jwks = createRemoteJWKSet(new URL(`${apiBaseUrl}/.well-known/jwks.json`));
  return async (token: string, audience: TokenAudience) => {
    const { payload } = await jwtVerify(token, jwks, { audience });
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      throw new Error('missing sub');
    }
    return { accountId: payload.sub };
  };
}

export type OrderAuthorizer = (
  accountId: string,
  orderId: string,
  token: string,
) => Promise<boolean>;

export function createOrderAuthorizer(apiBaseUrl: string): OrderAuthorizer {
  return async (_accountId: string, orderId: string, token: string) => {
    try {
      const res = await fetch(`${apiBaseUrl}/orders/v1/${encodeURIComponent(orderId)}`, {
        method: 'GET',
        headers: { authorization: `Bearer ${token}` },
      });
      return res.ok;
    } catch {
      return false;
    }
  };
}

export interface RealtimeGateway {
  httpServer: HttpServer;
  io: SocketIOServer;
  close(): Promise<void>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUEUE_NAME_REGEX = /^[a-z0-9_-]{1,64}$/i;

export function createRealtimeGateway(
  env: RealtimeEnv,
  options: {
    verifyToken?: TokenVerifier;
    authorizeOrder?: OrderAuthorizer;
    skipRedis?: boolean;
    skipRedisAdapter?: boolean;
  } = {},
): RealtimeGateway {
  const log = createLogger({ service: 'realtime' });
  const verifyToken = options.verifyToken ?? createJwksVerifier(env.API_BASE_URL);
  const authorizeOrder = options.authorizeOrder ?? createOrderAuthorizer(env.API_BASE_URL);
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

  const attachAuth = (
    namespacePath: '/buyer' | '/seller' | '/admin',
    roomPrefix: 'user' | 'seller' | 'staff',
    audience: TokenAudience,
  ) => {
    const nsp = io.of(namespacePath);
    nsp.use(async (socket: Socket, next) => {
      const auth = socket.handshake.auth as { token?: unknown } | undefined;
      const token = typeof auth?.token === 'string' ? auth.token : '';
      if (!token) {
        next(new Error('UNAUTHENTICATED'));
        return;
      }
      try {
        const { accountId } = await verifyToken(token, audience);
        const capKey = `${namespacePath}:${accountId}`;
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
        socket.data = { accountId, token };
        await socket.join(`${roomPrefix}:${accountId}`);
        next();
      } catch {
        next(new Error('UNAUTHENTICATED'));
      }
    });
    return nsp;
  };

  const buyerNsp = attachAuth('/buyer', 'user', 'storefront');
  const sellerNsp = attachAuth('/seller', 'seller', 'storefront');
  const adminNsp = attachAuth('/admin', 'staff', 'admin');
  const catalogNsp = io.of('/catalog');

  buyerNsp.on('connection', (socket) => {
    socket.on('order:subscribe', async (orderId: unknown) => {
      if (typeof orderId !== 'string' || !UUID_REGEX.test(orderId)) return;
      const data = socket.data as { accountId?: string; token?: string };
      if (!data.accountId || !data.token) return;
      const allowed = await authorizeOrder(data.accountId, orderId, data.token);
      if (!allowed) {
        socket.emit('order:error', { orderId, code: 'FORBIDDEN' });
        return;
      }
      await socket.join(`order:${orderId}`);
    });
    socket.on('order:unsubscribe', (orderId: unknown) => {
      if (typeof orderId === 'string' && UUID_REGEX.test(orderId)) {
        void socket.leave(`order:${orderId}`);
      }
    });
  });

  adminNsp.on('connection', (socket) => {
    socket.on('queue:subscribe', (queueName: unknown) => {
      if (typeof queueName === 'string' && QUEUE_NAME_REGEX.test(queueName)) {
        void socket.join(`queue:${queueName}`);
      }
    });
    socket.on('queue:unsubscribe', (queueName: unknown) => {
      if (typeof queueName === 'string' && QUEUE_NAME_REGEX.test(queueName)) {
        void socket.leave(`queue:${queueName}`);
      }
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
  let adapterPubRedis: Redis | null = null;
  let adapterSubRedis: Redis | null = null;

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
      await io.close();
      if (subRedis) await subRedis.quit();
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

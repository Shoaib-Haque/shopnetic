import { createServer, type Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { Redis } from 'ioredis';
import {
  REALTIME_NOTIFICATION_CHANNEL,
  realtimeNotificationPushSchema,
} from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';

export interface RealtimeEnv {
  PORT: number;
  REDIS_URL: string;
  API_BASE_URL: string;
  CORS_ORIGINS: string[];
}

export function loadRealtimeEnv(raw: NodeJS.ProcessEnv = process.env): RealtimeEnv {
  const port = Number(raw['PORT'] ?? '4001');
  const origins = (raw['REALTIME_CORS_ORIGINS'] ?? 'http://localhost:3000,http://localhost:3001')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    PORT: Number.isFinite(port) && port > 0 ? port : 4001,
    REDIS_URL: raw['REDIS_URL'] ?? 'redis://localhost:6380',
    API_BASE_URL: (raw['API_BASE_URL'] ?? 'http://localhost:4000').replace(/\/+$/, ''),
    CORS_ORIGINS: origins,
  };
}

export type TokenVerifier = (token: string) => Promise<{ accountId: string }>;

export function createJwksVerifier(apiBaseUrl: string): TokenVerifier {
  const jwks = createRemoteJWKSet(new URL(`${apiBaseUrl}/.well-known/jwks.json`));
  return async (token: string) => {
    const { payload } = await jwtVerify(token, jwks, { audience: 'storefront' });
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      throw new Error('missing sub');
    }
    return { accountId: payload.sub };
  };
}

export interface RealtimeGateway {
  httpServer: HttpServer;
  io: SocketIOServer;
  close(): Promise<void>;
}

export function createRealtimeGateway(
  env: RealtimeEnv,
  options: {
    verifyToken?: TokenVerifier;
    skipRedis?: boolean;
  } = {},
): RealtimeGateway {
  const log = createLogger({ service: 'realtime' });
  const verifyToken = options.verifyToken ?? createJwksVerifier(env.API_BASE_URL);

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

  const attachAuth = (roomPrefix: 'user' | 'seller') => {
    const nsp = io.of(`/${roomPrefix === 'user' ? 'buyer' : 'seller'}`);
    nsp.use(async (socket: Socket, next) => {
      const auth = socket.handshake.auth as { token?: unknown } | undefined;
      const token = typeof auth?.token === 'string' ? auth.token : '';
      if (!token) {
        next(new Error('UNAUTHENTICATED'));
        return;
      }
      try {
        const { accountId } = await verifyToken(token);
        socket.data = { accountId };
        await socket.join(`${roomPrefix}:${accountId}`);
        next();
      } catch {
        next(new Error('UNAUTHENTICATED'));
      }
    });
    return nsp;
  };

  const buyerNsp = attachAuth('user');
  const sellerNsp = attachAuth('seller');

  let subRedis: Redis | null = null;
  if (!options.skipRedis) {
    subRedis = new Redis(env.REDIS_URL);
    void subRedis.subscribe(REALTIME_NOTIFICATION_CHANNEL).catch((err: unknown) => {
      log.error(
        { err: err instanceof Error ? err.message : String(err) },
        'failed to subscribe to realtime notification channel',
      );
    });
    subRedis.on('message', (_channel: string, raw: string) => {
      try {
        const parsed = realtimeNotificationPushSchema.safeParse(JSON.parse(raw));
        if (!parsed.success) return;
        const { audience, accountId, notification, unreadCount } = parsed.data;
        if (audience === 'buyer') {
          buyerNsp.to(`user:${accountId}`).emit('notification', { notification, unreadCount });
        } else {
          sellerNsp.to(`seller:${accountId}`).emit('notification', { notification, unreadCount });
        }
      } catch (err: unknown) {
        log.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'failed to process realtime notification message',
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

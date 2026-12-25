import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { io as ioClient } from 'socket.io-client';
import { REALTIME_GATEWAY_CHANNEL, REALTIME_NOTIFICATION_CHANNEL } from '@shopnetic/contracts';

const redisState = vi.hoisted(() => ({
  handlers: new Map<string, (channel: string, raw: string) => void>(),
}));

vi.mock('ioredis', () => ({
  Redis: class MockRedis {
    subscribe = vi.fn().mockResolvedValue(1);
    quit = vi.fn().mockResolvedValue('OK');
    duplicate = vi.fn(() => new MockRedis());
    on(event: string, fn: (channel: string, raw: string) => void) {
      redisState.handlers.set(event, fn);
    }
  },
}));

import {
  createRealtimeGateway,
  createTicketVerifier,
  loadRealtimeEnv,
  type RealtimeGateway,
  type TicketGrant,
} from './server.js';

const BUYER_ID = '0193a000-0000-7000-8000-000000000001';
const SELLER_ID = '0193a000-0000-7000-8000-000000000002';
const MEMBER_ID = '0193a000-0000-7000-8000-000000000005';
const STAFF_ID = '0193a000-0000-7000-8000-000000000003';
const PRODUCT_ID = '0193a000-0000-7000-8000-000000000004';
const NOTIF_ID = '0193a000-0000-7000-8000-000000000099';
const ORDER_ID = '0193a000-0000-7000-8000-000000000010';

/** Fake tickets: what each string opens. */
const TICKETS: Record<string, TicketGrant> = {
  'buyer-ticket': { accountId: BUYER_ID, ns: 'buyer', queues: [] },
  'buyer-ticket-2': { accountId: BUYER_ID, ns: 'buyer', queues: [] },
  'other-buyer-ticket': { accountId: SELLER_ID, ns: 'buyer', queues: [] },
  'seller-ticket': { accountId: SELLER_ID, ns: 'seller', queues: [] },
  'seller-member-ticket': { accountId: MEMBER_ID, ns: 'seller', queues: [] },
  'admin-disputes-ticket': { accountId: STAFF_ID, ns: 'admin', queues: ['disputes'] },
  'admin-no-queues-ticket': { accountId: STAFF_ID, ns: 'admin', queues: [] },
};

let gateway: RealtimeGateway | null = null;
let jwksServer: Server | null = null;

afterEach(async () => {
  redisState.handlers.clear();
  if (gateway) {
    await gateway.close();
    gateway = null;
  }
  if (jwksServer) {
    await new Promise<void>((resolve) => jwksServer?.close(() => resolve()));
    jwksServer = null;
  }
});

async function startTestGateway(
  opts: { maxConnections?: number; renewSeconds?: number; renewSweepMs?: number } = {},
) {
  const env = loadRealtimeEnv({
    PORT: '0',
    REALTIME_MAX_CONNECTIONS_PER_USER: String(opts.maxConnections ?? 10),
  });
  gateway = createRealtimeGateway(env, {
    skipRedisAdapter: true,
    verifyTicket: async (ticket) => {
      const grant = TICKETS[ticket];
      if (!grant) throw new Error('invalid ticket');
      return grant;
    },
    ...(opts.renewSeconds !== undefined ? { renewSeconds: opts.renewSeconds } : {}),
    ...(opts.renewSweepMs !== undefined ? { renewSweepMs: opts.renewSweepMs } : {}),
  });
  await new Promise<void>((resolve) => {
    gateway?.httpServer.listen(0, () => resolve());
  });
  const addr = gateway.httpServer.address();
  if (!addr || typeof addr === 'string') throw new Error('unexpected address');
  return `http://127.0.0.1:${addr.port}`;
}

function connectError(url: string, token: string): Promise<string> {
  return new Promise<string>((resolve) => {
    const client = ioClient(url, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
    });
    client.on('connect_error', (err) => {
      client.disconnect();
      resolve(err.message);
    });
    client.on('connect', () => {
      client.disconnect();
      resolve('CONNECTED');
    });
  });
}

function connected(url: string, token?: string) {
  const client = ioClient(url, {
    ...(token ? { auth: { token } } : {}),
    reconnection: false,
  });
  return new Promise<typeof client>((resolve) => client.on('connect', () => resolve(client)));
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('RealtimeGateway', () => {
  it('serves /health and rejects missing, invalid, or wrong-namespace tickets', async () => {
    const baseUrl = await startTestGateway();
    const health = await fetch(`${baseUrl}/health`);
    expect(health.status).toBe(200);

    expect(await connectError(`${baseUrl}/buyer`, '')).toBe('UNAUTHENTICATED');
    expect(await connectError(`${baseUrl}/buyer`, 'bad-ticket')).toBe('UNAUTHENTICATED');
    // A buyer ticket opens /buyer only.
    expect(await connectError(`${baseUrl}/admin`, 'buyer-ticket')).toBe('UNAUTHENTICATED');
    expect(await connectError(`${baseUrl}/seller`, 'buyer-ticket')).toBe('UNAUTHENTICATED');
    expect(await connectError(`${baseUrl}/buyer`, 'buyer-ticket')).toBe('CONNECTED');
  }, 15_000);

  it('fans out Redis notifications only to the matching namespace and account room', async () => {
    const baseUrl = await startTestGateway();
    const [buyerClient, sellerClient] = await Promise.all([
      connected(`${baseUrl}/buyer`, 'buyer-ticket'),
      connected(`${baseUrl}/seller`, 'seller-ticket'),
    ]);

    const receivedByBuyer: unknown[] = [];
    const receivedBySeller: unknown[] = [];
    buyerClient.on('notification', (msg) => receivedByBuyer.push(msg));
    sellerClient.on('notification', (msg) => receivedBySeller.push(msg));

    const onMessage = redisState.handlers.get('message');
    expect(onMessage).toBeDefined();

    onMessage!(
      REALTIME_NOTIFICATION_CHANNEL,
      JSON.stringify({
        accountId: SELLER_ID,
        audience: 'seller',
        unreadCount: 3,
        notification: {
          id: NOTIF_ID,
          type: 'seller.order_new',
          payload: { orderId: ORDER_ID, orderNumber: 'SN-10001' },
          readAt: null,
          createdAt: '2026-11-26T10:00:00.000Z',
        },
      }),
    );

    await wait(80);
    expect(receivedBySeller).toHaveLength(1);
    expect(receivedByBuyer).toHaveLength(0);

    buyerClient.disconnect();
    sellerClient.disconnect();
  });

  it('opens only the admin queues the ticket allows; routes catalog and buyer rooms', async () => {
    const baseUrl = await startTestGateway();
    const [adminClient, plainStaff, catalogClient, buyerClient] = await Promise.all([
      connected(`${baseUrl}/admin`, 'admin-disputes-ticket'),
      connected(`${baseUrl}/admin`, 'admin-no-queues-ticket'),
      connected(`${baseUrl}/catalog`),
      connected(`${baseUrl}/buyer`, 'buyer-ticket'),
    ]);

    adminClient.emit('queue:subscribe', 'disputes');
    adminClient.emit('queue:subscribe', 'reports');
    plainStaff.emit('queue:subscribe', 'disputes');
    catalogClient.emit('product:subscribe', PRODUCT_ID);
    await wait(50);

    const adminEvents: unknown[] = [];
    const plainStaffEvents: unknown[] = [];
    const catalogEvents: unknown[] = [];
    const buyerEvents: unknown[] = [];
    adminClient.on('dispute.updated', (d) => adminEvents.push(d));
    adminClient.on('report.new', (d) => adminEvents.push(d));
    plainStaff.on('dispute.updated', (d) => plainStaffEvents.push(d));
    catalogClient.on('stock.updated', (d) => catalogEvents.push(d));
    buyerClient.on('order.updated', (d) => buyerEvents.push(d));

    const onMessage = redisState.handlers.get('message')!;
    const publish = (event: object) => onMessage(REALTIME_GATEWAY_CHANNEL, JSON.stringify(event));
    publish({
      namespace: '/admin',
      room: 'queue:disputes',
      event: 'dispute.updated',
      data: { caseNumber: 'DISP-2026-0001' },
    });
    publish({ namespace: '/admin', room: 'queue:reports', event: 'report.new', data: { id: 'r' } });
    publish({
      namespace: '/catalog',
      room: `product:${PRODUCT_ID}`,
      event: 'stock.updated',
      data: { remaining: 2 },
    });
    publish({
      namespace: '/buyer',
      room: `user:${BUYER_ID}`,
      event: 'order.updated',
      data: { status: 'shipped' },
    });

    await wait(80);
    expect(adminEvents).toEqual([{ caseNumber: 'DISP-2026-0001' }]);
    expect(plainStaffEvents).toEqual([]);
    expect(catalogEvents).toEqual([{ remaining: 2 }]);
    expect(buyerEvents).toEqual([{ status: 'shipped' }]);

    for (const c of [adminClient, plainStaff, catalogClient, buyerClient]) c.disconnect();
  });

  it('enforces per-user connection cap', async () => {
    const baseUrl = await startTestGateway({ maxConnections: 2 });
    const c1 = await connected(`${baseUrl}/buyer`, 'buyer-ticket');
    const c2 = await connected(`${baseUrl}/buyer`, 'buyer-ticket');
    expect(await connectError(`${baseUrl}/buyer`, 'buyer-ticket')).toBe('TOO_MANY_CONNECTIONS');
    c1.disconnect();
    c2.disconnect();
  });

  it('closes a socket that does not renew its ticket, keeps one that does', async () => {
    const baseUrl = await startTestGateway({ renewSeconds: 1, renewSweepMs: 50 });
    const stale = await connected(`${baseUrl}/buyer`, 'buyer-ticket');
    const fresh = await connected(`${baseUrl}/buyer`, 'buyer-ticket');
    const stranger = await connected(`${baseUrl}/buyer`, 'buyer-ticket');
    const expired: string[] = [];
    stale.on('auth:expired', () => expired.push('stale'));
    stranger.on('auth:expired', () => expired.push('stranger'));

    const renew = setInterval(() => {
      fresh.emit('auth:renew', 'buyer-ticket-2');
      // Another account's ticket does not extend this socket.
      stranger.emit('auth:renew', 'other-buyer-ticket');
    }, 300);
    await wait(1600);
    clearInterval(renew);

    expect(expired.sort()).toEqual(['stale', 'stranger']);
    expect(stale.connected).toBe(false);
    expect(stranger.connected).toBe(false);
    expect(fresh.connected).toBe(true);
    fresh.disconnect();
  }, 10_000);
});

describe('createTicketVerifier', () => {
  async function jwks() {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
    jwksServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    await new Promise<void>((resolve) => jwksServer?.listen(0, () => resolve()));
    const addr = jwksServer.address();
    if (!addr || typeof addr === 'string') throw new Error('unexpected address');
    const sign = (aud: string, iss = 'https://shopnetic.local', claims: object = {}) =>
      new SignJWT({ sid: 's1', ...claims })
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setSubject(BUYER_ID)
        .setIssuer(iss)
        .setAudience(aud)
        .setIssuedAt()
        .setExpirationTime('60s')
        .sign(privateKey);
    return { url: `http://127.0.0.1:${addr.port}`, sign };
  }

  it('accepts a realtime ticket and refuses access tokens and foreign issuers', async () => {
    const { url, sign } = await jwks();
    const verify = createTicketVerifier(url, 'https://shopnetic.local');

    await expect(verify(await sign('realtime', undefined, { ns: 'buyer' }))).resolves.toEqual({
      accountId: BUYER_ID,
      ns: 'buyer',
      queues: [],
    });
    // A storefront access token (the old way) no longer opens a socket.
    await expect(verify(await sign('storefront', undefined, { ns: 'buyer' }))).rejects.toThrow();
    await expect(
      verify(await sign('realtime', 'https://evil.example', { ns: 'buyer' })),
    ).rejects.toThrow();
    // Unknown queues are not accepted.
    await expect(
      verify(await sign('realtime', undefined, { ns: 'admin', queues: ['everything'] })),
    ).rejects.toThrow();
  });
});

describe('thread:typing relay (MS3)', () => {
  const THREAD_ID = '0193a000-0000-7000-8000-000000000abc';

  async function setupTypingGateway(members: string[]) {
    let activeMembers = [...members];
    const env = loadRealtimeEnv({ PORT: '0' });
    gateway = createRealtimeGateway(env, {
      skipRedis: true,
      skipRedisAdapter: true,
      verifyTicket: async (t) => {
        const g = TICKETS[t];
        if (!g) throw new Error('invalid');
        return g;
      },
      typingMembersReader: {
        smembers: async () => activeMembers,
      },
    });
    await new Promise<void>((resolve) => {
      gateway!.httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = gateway.httpServer.address();
    if (!addr || typeof addr === 'string') throw new Error('bad addr');
    const url = `http://127.0.0.1:${addr.port}`;
    return {
      url,
      setMembers(next: string[]) {
        activeMembers = [...next];
      },
    };
  }

  function connectClient(url: string, ns: string, ticket: string) {
    return new Promise<ReturnType<typeof ioClient>>((resolve, reject) => {
      const c = ioClient(`${url}/${ns}`, {
        auth: { token: ticket },
        transports: ['websocket'],
      });
      c.once('connect', () => resolve(c));
      c.once('connect_error', reject);
    });
  }

  it('relays message.typing to the other side for members, throttles 3 events/1s to 1, ignores non-members and expired membership', async () => {
    const ctx = await setupTypingGateway([`buyer:${BUYER_ID}`, `seller:${SELLER_ID}`]);
    const buyer = await connectClient(ctx.url, 'buyer', 'buyer-ticket');
    const seller = await connectClient(ctx.url, 'seller', 'seller-ticket');
    const intruder = await connectClient(ctx.url, 'buyer', 'other-buyer-ticket');

    const sellerTyping: unknown[] = [];
    const buyerTyping: unknown[] = [];
    seller.on('message.typing', (d: unknown) => sellerTyping.push(d));
    buyer.on('message.typing', (d: unknown) => buyerTyping.push(d));

    // Non-member is ignored silently (no echo, no relay)
    intruder.emit('thread:typing', { threadId: THREAD_ID });
    await new Promise((r) => setTimeout(r, 80));
    expect(sellerTyping).toHaveLength(0);

    // Member sends 3 events in <1s -> throttled to 1 relay
    buyer.emit('thread:typing', { threadId: THREAD_ID });
    buyer.emit('thread:typing', { threadId: THREAD_ID });
    buyer.emit('thread:typing', { threadId: THREAD_ID });
    await new Promise((r) => setTimeout(r, 100));
    expect(sellerTyping).toEqual([{ threadId: THREAD_ID }]);
    expect(buyerTyping).toHaveLength(0);

    // Membership expires (Redis key expired -> empty smembers) -> seller typing is ignored
    ctx.setMembers([]);
    seller.emit('thread:typing', { threadId: THREAD_ID });
    await new Promise((r) => setTimeout(r, 80));
    expect(buyerTyping).toHaveLength(0);

    buyer.disconnect();
    seller.disconnect();
    intruder.disconnect();
  });

  it('reaches everyone who answers for the shop, and a member can type to the buyer (plan/53 SD5)', async () => {
    const ctx = await setupTypingGateway([
      `buyer:${BUYER_ID}`,
      `seller:${SELLER_ID}`,
      `seller:${MEMBER_ID}`,
    ]);
    const buyer = await connectClient(ctx.url, 'buyer', 'buyer-ticket');
    const owner = await connectClient(ctx.url, 'seller', 'seller-ticket');
    const member = await connectClient(ctx.url, 'seller', 'seller-member-ticket');
    const got: string[] = [];
    owner.on('message.typing', () => got.push('owner'));
    member.on('message.typing', () => got.push('member'));
    buyer.on('message.typing', () => got.push('buyer'));

    buyer.emit('thread:typing', { threadId: THREAD_ID });
    await new Promise((r) => setTimeout(r, 100));
    expect(got.sort()).toEqual(['member', 'owner']);
    member.emit('thread:typing', { threadId: THREAD_ID });
    await new Promise((r) => setTimeout(r, 100));
    expect(got).toContain('buyer');

    buyer.disconnect();
    owner.disconnect();
    member.disconnect();
  });
});

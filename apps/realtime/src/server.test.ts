import { afterEach, describe, expect, it, vi } from 'vitest';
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

import { createRealtimeGateway, loadRealtimeEnv, type RealtimeGateway } from './server.js';

const BUYER_ID = '0193a000-0000-7000-8000-000000000001';
const SELLER_ID = '0193a000-0000-7000-8000-000000000002';
const STAFF_ID = '0193a000-0000-7000-8000-000000000003';
const PRODUCT_ID = '0193a000-0000-7000-8000-000000000004';
const NOTIF_ID = '0193a000-0000-7000-8000-000000000099';
const ORDER_ID = '0193a000-0000-7000-8000-000000000010';

let gateway: RealtimeGateway | null = null;

afterEach(async () => {
  redisState.handlers.clear();
  if (gateway) {
    await gateway.close();
    gateway = null;
  }
});

async function startTestGateway(maxConnections = 10) {
  const env = loadRealtimeEnv({
    PORT: '0',
    REALTIME_MAX_CONNECTIONS_PER_USER: String(maxConnections),
  });
  gateway = createRealtimeGateway(env, {
    skipRedisAdapter: true,
    verifyToken: async (token, audience) => {
      if (audience === 'storefront' && token === 'buyer-token') return { accountId: BUYER_ID };
      if (audience === 'storefront' && token === 'other-buyer-token')
        return { accountId: SELLER_ID };
      if (audience === 'storefront' && token === 'seller-token') return { accountId: SELLER_ID };
      if (audience === 'admin' && token === 'admin-token') return { accountId: STAFF_ID };
      throw new Error('invalid token');
    },
    authorizeOrder: async (accountId, orderId) => accountId === BUYER_ID && orderId === ORDER_ID,
  });
  await new Promise<void>((resolve) => {
    gateway?.httpServer.listen(0, () => resolve());
  });
  const addr = gateway.httpServer.address();
  if (!addr || typeof addr === 'string') throw new Error('unexpected address');
  return `http://127.0.0.1:${addr.port}`;
}

describe('RealtimeGateway', () => {
  it('serves /health and rejects missing, invalid, or wrong-audience tokens', async () => {
    const baseUrl = await startTestGateway();
    const health = await fetch(`${baseUrl}/health`);
    expect(health.status).toBe(200);

    const rejectedBuyer = await new Promise<string>((resolve) => {
      const client = ioClient(`${baseUrl}/buyer`, {
        auth: { token: 'bad-token' },
        transports: ['websocket'],
        reconnection: false,
      });
      client.on('connect_error', (err) => {
        client.disconnect();
        resolve(err.message);
      });
    });
    expect(rejectedBuyer).toBe('UNAUTHENTICATED');

    const rejectedAdmin = await new Promise<string>((resolve) => {
      const client = ioClient(`${baseUrl}/admin`, {
        auth: { token: 'buyer-token' },
        transports: ['websocket'],
        reconnection: false,
      });
      client.on('connect_error', (err) => {
        client.disconnect();
        resolve(err.message);
      });
    });
    expect(rejectedAdmin).toBe('UNAUTHENTICATED');
  }, 15_000);

  it('fans out Redis notifications only to the matching namespace and account room', async () => {
    const baseUrl = await startTestGateway();
    const buyerClient = ioClient(`${baseUrl}/buyer`, {
      auth: { token: 'buyer-token' },
      reconnection: false,
    });
    const sellerClient = ioClient(`${baseUrl}/seller`, {
      auth: { token: 'seller-token' },
      reconnection: false,
    });

    await Promise.all([
      new Promise<void>((resolve) => buyerClient.on('connect', () => resolve())),
      new Promise<void>((resolve) => sellerClient.on('connect', () => resolve())),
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

    await new Promise((r) => setTimeout(r, 80));
    expect(receivedBySeller).toHaveLength(1);
    expect(receivedByBuyer).toHaveLength(0);

    buyerClient.disconnect();
    sellerClient.disconnect();
  });

  it('routes /admin queue rooms, /catalog product rooms, and /buyer order rooms via REALTIME_GATEWAY_CHANNEL', async () => {
    const baseUrl = await startTestGateway();
    const adminClient = ioClient(`${baseUrl}/admin`, {
      auth: { token: 'admin-token' },
      reconnection: false,
    });
    const catalogClient = ioClient(`${baseUrl}/catalog`, { reconnection: false });
    const buyerClient = ioClient(`${baseUrl}/buyer`, {
      auth: { token: 'buyer-token' },
      reconnection: false,
    });

    await Promise.all([
      new Promise<void>((resolve) => adminClient.on('connect', () => resolve())),
      new Promise<void>((resolve) => catalogClient.on('connect', () => resolve())),
      new Promise<void>((resolve) => buyerClient.on('connect', () => resolve())),
    ]);

    adminClient.emit('queue:subscribe', 'disputes');
    catalogClient.emit('product:subscribe', PRODUCT_ID);
    buyerClient.emit('order:subscribe', ORDER_ID);
    await new Promise((r) => setTimeout(r, 50));

    const adminEvents: unknown[] = [];
    const catalogEvents: unknown[] = [];
    const buyerOrderEvents: unknown[] = [];
    adminClient.on('dispute.updated', (d) => adminEvents.push(d));
    catalogClient.on('stock.updated', (d) => catalogEvents.push(d));
    buyerClient.on('order.updated', (d) => buyerOrderEvents.push(d));

    const onMessage = redisState.handlers.get('message');
    expect(onMessage).toBeDefined();

    onMessage!(
      REALTIME_GATEWAY_CHANNEL,
      JSON.stringify({
        namespace: '/admin',
        room: 'queue:disputes',
        event: 'dispute.updated',
        data: { caseNumber: 'DISP-2026-0001' },
      }),
    );
    onMessage!(
      REALTIME_GATEWAY_CHANNEL,
      JSON.stringify({
        namespace: '/catalog',
        room: `product:${PRODUCT_ID}`,
        event: 'stock.updated',
        data: { remaining: 2 },
      }),
    );
    onMessage!(
      REALTIME_GATEWAY_CHANNEL,
      JSON.stringify({
        namespace: '/buyer',
        room: `order:${ORDER_ID}`,
        event: 'order.updated',
        data: { status: 'shipped' },
      }),
    );

    await new Promise((r) => setTimeout(r, 80));
    expect(adminEvents).toEqual([{ caseNumber: 'DISP-2026-0001' }]);
    expect(catalogEvents).toEqual([{ remaining: 2 }]);
    expect(buyerOrderEvents).toEqual([{ status: 'shipped' }]);

    adminClient.disconnect();
    catalogClient.disconnect();
    buyerClient.disconnect();
  });

  it('enforces per-user connection cap', async () => {
    const baseUrl = await startTestGateway(2);
    const c1 = ioClient(`${baseUrl}/buyer`, {
      auth: { token: 'buyer-token' },
      reconnection: false,
    });
    const c2 = ioClient(`${baseUrl}/buyer`, {
      auth: { token: 'buyer-token' },
      reconnection: false,
    });
    await Promise.all([
      new Promise<void>((resolve) => c1.on('connect', () => resolve())),
      new Promise<void>((resolve) => c2.on('connect', () => resolve())),
    ]);

    const c3Error = await new Promise<string>((resolve) => {
      const c3 = ioClient(`${baseUrl}/buyer`, {
        auth: { token: 'buyer-token' },
        reconnection: false,
      });
      c3.on('connect_error', (err) => {
        c3.disconnect();
        resolve(err.message);
      });
    });
    expect(c3Error).toBe('TOO_MANY_CONNECTIONS');

    c1.disconnect();
    c2.disconnect();
  });

  it('rejects order:subscribe when buyer does not own the order', async () => {
    const baseUrl = await startTestGateway();
    const otherBuyer = ioClient(`${baseUrl}/buyer`, {
      auth: { token: 'other-buyer-token' },
      reconnection: false,
    });
    await new Promise<void>((resolve) => otherBuyer.on('connect', () => resolve()));

    const errPromise = new Promise<unknown>((resolve) => {
      otherBuyer.on('order:error', (err) => resolve(err));
    });
    otherBuyer.emit('order:subscribe', ORDER_ID);
    const errPayload = await errPromise;
    expect(errPayload).toEqual({ orderId: ORDER_ID, code: 'FORBIDDEN' });

    const received: unknown[] = [];
    otherBuyer.on('order.updated', (d) => received.push(d));
    const onMessage = redisState.handlers.get('message');
    onMessage!(
      REALTIME_GATEWAY_CHANNEL,
      JSON.stringify({
        namespace: '/buyer',
        room: `order:${ORDER_ID}`,
        event: 'order.updated',
        data: { status: 'shipped' },
      }),
    );
    await new Promise((r) => setTimeout(r, 60));
    expect(received).toHaveLength(0);

    otherBuyer.disconnect();
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { io as ioClient } from 'socket.io-client';
import { REALTIME_NOTIFICATION_CHANNEL } from '@shopnetic/contracts';

const redisState = vi.hoisted(() => ({
  handlers: new Map<string, (channel: string, raw: string) => void>(),
}));

vi.mock('ioredis', () => ({
  Redis: class MockRedis {
    subscribe = vi.fn().mockResolvedValue(1);
    quit = vi.fn().mockResolvedValue('OK');
    on(event: string, fn: (channel: string, raw: string) => void) {
      redisState.handlers.set(event, fn);
    }
  },
}));

import { createRealtimeGateway, loadRealtimeEnv, type RealtimeGateway } from './server.js';

const BUYER_ID = '0193a000-0000-7000-8000-000000000001';
const SELLER_ID = '0193a000-0000-7000-8000-000000000002';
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

async function startTestGateway() {
  const env = loadRealtimeEnv({ PORT: '0' });
  gateway = createRealtimeGateway(env, {
    verifyToken: async (token) => {
      if (token === 'buyer-token') return { accountId: BUYER_ID };
      if (token === 'seller-token') return { accountId: SELLER_ID };
      throw new Error('invalid token');
    },
  });
  await new Promise<void>((resolve) => {
    gateway?.httpServer.listen(0, () => resolve());
  });
  const addr = gateway.httpServer.address();
  if (!addr || typeof addr === 'string') throw new Error('unexpected address');
  return `http://127.0.0.1:${addr.port}`;
}

describe('RealtimeGateway', () => {
  it('serves /health and rejects missing or invalid tokens on namespaces', async () => {
    const baseUrl = await startTestGateway();
    const health = await fetch(`${baseUrl}/health`);
    expect(health.status).toBe(200);

    const rejected = await new Promise<string>((resolve) => {
      const client = ioClient(`${baseUrl}/buyer`, {
        auth: { token: 'bad-token' },
        reconnection: false,
      });
      client.on('connect_error', (err) => {
        client.disconnect();
        resolve(err.message);
      });
    });
    expect(rejected).toBe('UNAUTHENTICATED');
  });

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

    const handler = redisState.handlers.get('message');
    expect(handler).toBeDefined();
    handler?.(
      REALTIME_NOTIFICATION_CHANNEL,
      JSON.stringify({
        accountId: BUYER_ID,
        audience: 'buyer',
        unreadCount: 4,
        notification: {
          id: NOTIF_ID,
          type: 'buyer.parcel_delivered',
          payload: { orderId: ORDER_ID, orderNumber: 'SN-1' },
          readAt: null,
          createdAt: '2026-11-26T10:00:00.000Z',
        },
      }),
    );

    await vi.waitFor(() => expect(receivedByBuyer).toHaveLength(1));
    expect(receivedBySeller).toEqual([]);

    buyerClient.disconnect();
    sellerClient.disconnect();
  });
});

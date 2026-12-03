import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@shopnetic/db';
import { AllExceptionsFilter } from '../common/all-exceptions.filter.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StripeEventsQueueService } from '../queue/stripe-events-queue.service.js';
import { StripeWebhookController } from './stripe-webhook.controller.js';

const PLATFORM_SECRET = 'whsec_test_platform_secret_12345';
const CONNECT_SECRET = 'whsec_test_connect_secret_67890';

describe('StripeWebhookController (HTTP + rawBody)', () => {
  const storedEvents = new Map<
    string,
    {
      id: string;
      eventRef: string;
      type: string;
      accountRef: string | null;
      processedAt: Date | null;
    }
  >();
  const enqueuedJobs: Array<{ providerEventId: string; eventRef: string }> = [];

  const mockPrisma = {
    providerEvent: {
      create: vi.fn(
        async (args: { data: { eventRef: string; type: string; accountRef: string | null } }) => {
          if (storedEvents.has(args.data.eventRef)) {
            throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
              code: 'P2002',
              clientVersion: '6.3.1',
            });
          }
          const id = `pe_${storedEvents.size + 1}`;
          storedEvents.set(args.data.eventRef, {
            id,
            eventRef: args.data.eventRef,
            type: args.data.type,
            accountRef: args.data.accountRef,
            processedAt: null,
          });
          return { id };
        },
      ),
      findUnique: vi.fn(async (args: { where: { eventRef: string } }) => {
        const row = storedEvents.get(args.where.eventRef);
        return row ? { id: row.id, processedAt: row.processedAt } : null;
      }),
    },
  };

  const mockQueue = {
    removeFailed: vi.fn(async () => {}),
    enqueue: vi.fn(async (job: { providerEventId: string; eventRef: string }) => {
      enqueuedJobs.push(job);
    }),
  };

  const mockEnv = {
    STRIPE_WEBHOOK_SECRET: PLATFORM_SECRET,
    STRIPE_CONNECT_WEBHOOK_SECRET: CONNECT_SECRET,
  } as ApiEnv;

  @Module({
    controllers: [StripeWebhookController],
    providers: [
      { provide: PrismaService, useValue: mockPrisma },
      { provide: StripeEventsQueueService, useValue: mockQueue },
      { provide: API_ENV, useValue: mockEnv },
    ],
  })
  class TestWebhookModule {}

  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    Reflect.defineMetadata(
      'design:paramtypes',
      [PrismaService, StripeEventsQueueService, Object],
      StripeWebhookController,
    );
    app = await NestFactory.create(TestWebhookModule, { rawBody: true, logger: false });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    storedEvents.clear();
    enqueuedJobs.length = 0;
    vi.clearAllMocks();
  });

  function signPayload(payload: string, secret = PLATFORM_SECRET): string {
    return Stripe.webhooks.generateTestHeaderString({
      payload,
      secret,
    });
  }

  it('verifies good platform & Connect signatures, stores event once, and enqueues stripe-events', async () => {
    const payload = JSON.stringify({
      id: 'evt_test_1',
      object: 'event',
      type: 'charge.updated',
      livemode: false,
      created: 1700000000,
      data: { object: { id: 'ch_1' } },
    });
    const sig = signPayload(payload, PLATFORM_SECRET);

    const res1 = await fetch(`${baseUrl}/payments/v1/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': sig },
      body: payload,
    });
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({ received: true });
    expect(storedEvents.size).toBe(1);
    expect(enqueuedJobs).toEqual([{ providerEventId: 'pe_1', eventRef: 'evt_test_1' }]);

    // Connect secret also accepted
    const connectPayload = JSON.stringify({
      id: 'evt_connect_1',
      object: 'event',
      type: 'account.updated',
      account: 'acct_seller_1',
      livemode: false,
      created: 1700000001,
      data: { object: { id: 'acct_seller_1' } },
    });
    const connectSig = signPayload(connectPayload, CONNECT_SECRET);
    const res2 = await fetch(`${baseUrl}/payments/v1/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': connectSig },
      body: connectPayload,
    });
    expect(res2.status).toBe(200);
    expect(storedEvents.get('evt_connect_1')?.accountRef).toBe('acct_seller_1');
  });

  it('deduplicates repeated event_ref: returns 200, keeps one DB row, and enqueues once', async () => {
    const payload = JSON.stringify({
      id: 'evt_dup_1',
      object: 'event',
      type: 'charge.refunded',
      livemode: false,
      created: 1700000000,
      data: { object: { id: 'ch_2' } },
    });
    const sig = signPayload(payload);

    const first = await fetch(`${baseUrl}/payments/v1/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': sig },
      body: payload,
    });
    const stored = storedEvents.get('evt_dup_1');
    if (stored) stored.processedAt = new Date();
    const second = await fetch(`${baseUrl}/payments/v1/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': sig },
      body: payload,
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ received: true, duplicate: true });
    expect(storedEvents.size).toBe(1);
    expect(enqueuedJobs).toHaveLength(1);
  });

  it('rejects bad signature, missing signature, and re-serialised JSON with 400 and stores nothing', async () => {
    const prettyPayload = JSON.stringify(
      {
        id: 'evt_bad_1',
        object: 'event',
        type: 'charge.updated',
        livemode: false,
        created: 1700000000,
        data: { object: { id: 'ch_3' } },
      },
      null,
      2,
    );
    const sigForPretty = signPayload(prettyPayload);

    // 1) Missing signature
    const missingRes = await fetch(`${baseUrl}/payments/v1/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: prettyPayload,
    });
    expect(missingRes.status).toBe(400);

    // 2) Bad signature
    const badSigRes = await fetch(`${baseUrl}/payments/v1/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=deadbeef' },
      body: prettyPayload,
    });
    expect(badSigRes.status).toBe(400);

    // 3) Re-serialised body (compact JSON with signature from pretty JSON) -> proves rawBody matters
    const compactPayload = JSON.stringify(JSON.parse(prettyPayload));
    const reserializedRes = await fetch(`${baseUrl}/payments/v1/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': sigForPretty },
      body: compactPayload,
    });
    expect(reserializedRes.status).toBe(400);

    expect(storedEvents.size).toBe(0);
    expect(enqueuedJobs).toHaveLength(0);
  });

  it('refuses livemode: true events with 400 and stores nothing', async () => {
    const livePayload = JSON.stringify({
      id: 'evt_live_1',
      object: 'event',
      type: 'charge.updated',
      livemode: true,
      created: 1700000000,
      data: { object: { id: 'ch_live' } },
    });
    const sig = signPayload(livePayload);

    const res = await fetch(`${baseUrl}/payments/v1/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': sig },
      body: livePayload,
    });
    expect(res.status).toBe(400);
    expect(storedEvents.size).toBe(0);
    expect(enqueuedJobs).toHaveLength(0);
  });

  it('H2: enqueue throws on first call -> 500 + row stored; second delivery re-enqueues once when unprocessed and returns 200', async () => {
    const payload = JSON.stringify({
      id: 'evt_h2_1',
      object: 'event',
      type: 'charge.dispute.created',
      livemode: false,
      created: 1700000000,
      data: { object: { id: 'dp_h2' } },
    });
    const sig = signPayload(payload);

    mockQueue.enqueue.mockRejectedValueOnce(new Error('Redis connection lost'));
    const first = await fetch(`${baseUrl}/payments/v1/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': sig },
      body: payload,
    });
    expect(first.status).toBe(500);
    expect(storedEvents.size).toBe(1);
    expect(enqueuedJobs).toHaveLength(0);

    // Retry arrives: P2002 hits, processedAt is still null -> re-enqueues and returns 200
    const second = await fetch(`${baseUrl}/payments/v1/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': sig },
      body: payload,
    });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ received: true, duplicate: true });
    expect(enqueuedJobs).toEqual([{ providerEventId: 'pe_1', eventRef: 'evt_h2_1' }]);

    // Once processedAt is set, a third duplicate does NOT re-enqueue
    const stored = storedEvents.get('evt_h2_1');
    if (stored) stored.processedAt = new Date();
    const third = await fetch(`${baseUrl}/payments/v1/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': sig },
      body: payload,
    });
    expect(third.status).toBe(200);
    expect(enqueuedJobs).toHaveLength(1);
  });

  it('L2: duplicate unprocessed delivery calls removeFailed before enqueue', async () => {
    const payload = JSON.stringify({
      id: 'evt_l2_failed',
      object: 'event',
      type: 'account.updated',
      livemode: false,
      created: 1700000000,
      data: { object: { id: 'acct_l2' } },
    });
    const sig = signPayload(payload);

    mockQueue.removeFailed.mockClear();

    const first = await fetch(`${baseUrl}/payments/v1/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': sig },
      body: payload,
    });
    expect(first.status).toBe(200);
    expect(mockQueue.removeFailed).not.toHaveBeenCalled();

    const second = await fetch(`${baseUrl}/payments/v1/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': sig },
      body: payload,
    });
    expect(second.status).toBe(200);
    expect(mockQueue.removeFailed).toHaveBeenCalledWith('evt_l2_failed');
  });
});

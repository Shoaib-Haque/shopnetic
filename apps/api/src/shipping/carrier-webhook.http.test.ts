import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Logger, Module, type INestApplication } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { Prisma } from '@shopnetic/db';
import { buildCarrierWebhookPayload, signCarrierWebhookHmac } from '@shopnetic/payments';
import { AllExceptionsFilter } from '../common/all-exceptions.filter.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { API_ENV, loadApiEnv, type ApiEnv } from '../config/env.js';
import { CARRIER_CONFIG } from '../payment/label-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CarrierTrackingQueueService } from '../queue/carrier-tracking-queue.service.js';
import { RedisService } from '../redis/redis.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { CarrierWebhookController } from './carrier-webhook.controller.js';
import { LabelsAdminController } from './labels-admin.controller.js';
import { LabelsAdminService } from './labels-admin.service.js';

const WEBHOOK_TOKEN = 'test_carrier_webhook_token_at_least_32_chars_long';
const HMAC_SECRET = 'test_carrier_hmac_secret_value';

describe('Carrier webhook and lost-by-carrier HTTP (SH5a)', () => {
  let webhookApp: INestApplication;
  let webhookBaseUrl: string;
  let adminApp: HttpApp;
  let storedEvents: Map<
    string,
    { id: string; eventRef: string; labelId: string | null; processedAt: Date | null }
  >;
  let enqueuedJobs: Array<{ trackingEventId: string; eventRef: string; labelId: string | null }>;
  let removeFailedSpy: ReturnType<typeof vi.fn>;
  let lostSpy: ReturnType<typeof vi.fn>;
  let checkSpy: ReturnType<typeof vi.fn>;
  let testEnv: ApiEnv;

  beforeAll(async () => {
    storedEvents = new Map();
    enqueuedJobs = [];
    removeFailedSpy = vi.fn(async () => {});
    lostSpy = vi.fn(async () => ({
      boxId: '00000000-0000-0000-0000-000000000099',
      sellerCompensationMinor: 1800,
    }));
    checkSpy = vi.fn(async () => ({
      labelId: '00000000-0000-0000-0000-000000000088',
      clearedReason: 'carrier_problem',
    }));

    const fakePrisma = {
      shippingLabel: { findMany: vi.fn(async () => []) },
      trackingEvent: {
        create: vi.fn(async ({ data }: { data: { provider: string; eventRef: string } }) => {
          const key = `${data.provider}:${data.eventRef}`;
          if (storedEvents.has(key)) {
            throw new Prisma.PrismaClientKnownRequestError('Unique constraint', {
              code: 'P2002',
              clientVersion: '6.3.1',
            });
          }
          const row = {
            id: `evt-uuid-${storedEvents.size + 1}`,
            eventRef: data.eventRef,
            labelId: null,
            processedAt: null,
          };
          storedEvents.set(key, row);
          return row;
        }),
        findUnique: vi.fn(
          async ({
            where,
          }: {
            where: { provider_eventRef: { provider: string; eventRef: string } };
          }) =>
            storedEvents.get(
              `${where.provider_eventRef.provider}:${where.provider_eventRef.eventRef}`,
            ) ?? null,
        ),
      },
    };

    testEnv = loadApiEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://shopnetic:shopnetic@localhost:5433/shopnetic_test',
      REDIS_URL: 'redis://localhost:6380',
      CARRIER_PROVIDER: 'fake',
      CARRIER_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
      CARRIER_WEBHOOK_HMAC_SECRET: HMAC_SECRET,
    });

    const fakeQueue = {
      removeFailed: removeFailedSpy,
      enqueue: vi.fn(
        async (job: { trackingEventId: string; eventRef: string; labelId: string | null }) => {
          enqueuedJobs.push(job);
        },
      ),
    };
    const fakeCarrierCfg = {
      provider: 'fake' as const,
      sender: { email: 'support@shopnetic.test', phone: '+15550100100' },
    };

    Reflect.defineMetadata('design:paramtypes', [Reflector, RedisService, Object], RateLimitGuard);
    Reflect.defineMetadata(
      'design:paramtypes',
      [PrismaService, CarrierTrackingQueueService, Object, Object],
      CarrierWebhookController,
    );

    @Module({
      controllers: [CarrierWebhookController],
      providers: [
        Reflector,
        RateLimitGuard,
        { provide: API_ENV, useValue: testEnv },
        { provide: CARRIER_CONFIG, useValue: fakeCarrierCfg },
        { provide: PrismaService, useValue: fakePrisma },
        { provide: CarrierTrackingQueueService, useValue: fakeQueue },
        { provide: RedisService, useValue: { isEnabled: false } },
      ],
    })
    class TestWebhookModule {}

    webhookApp = await NestFactory.create(TestWebhookModule, { rawBody: true, logger: false });
    webhookApp.useGlobalFilters(new AllExceptionsFilter());
    await webhookApp.listen(0, '127.0.0.1');
    const addr = webhookApp.getHttpServer().address() as AddressInfo;
    webhookBaseUrl = `http://127.0.0.1:${addr.port}`;

    adminApp = await startHttpApp([
      {
        controller: LabelsAdminController,
        deps: [
          { token: LabelsAdminService, value: { lostByCarrier: lostSpy, markChecked: checkSpy } },
        ],
      },
    ]);
  });

  afterAll(async () => {
    await webhookApp?.close();
    await adminApp?.close();
  });

  it('rejects wrong or unset token with 404 and never logs token or rawBody', async () => {
    const logSpy = vi.spyOn(Logger.prototype, 'log');
    const warnSpy = vi.spyOn(Logger.prototype, 'warn');

    const body = buildCarrierWebhookPayload({
      carrier: 'usps',
      trackingNo: 'FAKE12345',
      status: 'TRANSIT',
      eventRef: 'evt-wrong-token',
    });
    const sig = signCarrierWebhookHmac(body, HMAC_SECRET);

    const wrongRes = await fetch(
      `${webhookBaseUrl}/shipping/v1/carrier/webhook/wrong-token-value-123456789012345`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Shippo-Signature': sig },
        body,
      },
    );
    expect(wrongRes.status).toBe(404);

    const prev = testEnv.CARRIER_WEBHOOK_TOKEN;
    testEnv.CARRIER_WEBHOOK_TOKEN = undefined;
    const unsetRes = await fetch(`${webhookBaseUrl}/shipping/v1/carrier/webhook/${WEBHOOK_TOKEN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Shippo-Signature': sig },
      body,
    });
    expect(unsetRes.status).toBe(404);
    testEnv.CARRIER_WEBHOOK_TOKEN = prev;

    const allLogs = [...logSpy.mock.calls, ...warnSpy.mock.calls].map((c) => JSON.stringify(c));
    for (const entry of allLogs) {
      expect(entry).not.toContain(WEBHOOK_TOKEN);
      expect(entry).not.toContain('FAKE12345');
      expect(entry).not.toContain('San Francisco');
    }
    logSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('rejects bad HMAC with 400 and live event under test key with 400', async () => {
    const body = buildCarrierWebhookPayload({
      carrier: 'usps',
      trackingNo: 'FAKE12345',
      status: 'TRANSIT',
      eventRef: 'evt-bad-hmac',
    });

    const badHmacRes = await fetch(
      `${webhookBaseUrl}/shipping/v1/carrier/webhook/${WEBHOOK_TOKEN}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Shippo-Signature': signCarrierWebhookHmac(body, 'wrong-hmac-secret'),
        },
        body,
      },
    );
    expect(badHmacRes.status).toBe(400);

    const liveBody = JSON.stringify({
      event: 'track_updated',
      test: false,
      data: {
        tracking_number: '9400111899223100000001',
        test: false,
        tracking_status: {
          object_id: 'evt-live-1',
          status: 'TRANSIT',
          substatus: null,
          status_date: '2026-12-18T12:00:00Z',
          location: { city: 'Chicago', state: 'IL', country: 'US' },
        },
      },
    });
    const liveRes = await fetch(`${webhookBaseUrl}/shipping/v1/carrier/webhook/${WEBHOOK_TOKEN}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Shippo-Signature': signCarrierWebhookHmac(liveBody, HMAC_SECRET),
      },
      body: liveBody,
    });
    expect(liveRes.status).toBe(400);
  });

  it('stores valid event once, enqueues once, ignores duplicate, and omits token/body/place from logs', async () => {
    const logSpy = vi.spyOn(Logger.prototype, 'log');
    const warnSpy = vi.spyOn(Logger.prototype, 'warn');

    const beforeCount = enqueuedJobs.length;
    const body = buildCarrierWebhookPayload({
      carrier: 'usps',
      trackingNo: 'FAKE99999',
      status: 'DELIVERED',
      eventRef: 'evt-ok-1',
    });
    const sig = signCarrierWebhookHmac(body, HMAC_SECRET);

    const first = await fetch(`${webhookBaseUrl}/shipping/v1/carrier/webhook/${WEBHOOK_TOKEN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Shippo-Signature': sig },
      body,
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ received: true });
    expect(enqueuedJobs.length).toBe(beforeCount + 1);

    // M2: while processedAt === null, repeated webhook re-queues (and calls removeFailed)
    const requeued = await fetch(`${webhookBaseUrl}/shipping/v1/carrier/webhook/${WEBHOOK_TOKEN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Shippo-Signature': sig },
      body,
    });
    expect(requeued.status).toBe(200);
    expect(await requeued.json()).toEqual({ received: true });
    expect(removeFailedSpy).toHaveBeenCalledWith('evt-ok-1');
    expect(enqueuedJobs.length).toBe(beforeCount + 2);

    // Once processedAt is set, repeat is a true duplicate and is not queued again
    const storedRow = storedEvents.get('fake:evt-ok-1');
    if (storedRow) storedRow.processedAt = new Date();
    const second = await fetch(`${webhookBaseUrl}/shipping/v1/carrier/webhook/${WEBHOOK_TOKEN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Shippo-Signature': sig },
      body,
    });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ received: true, duplicate: true });
    expect(enqueuedJobs.length).toBe(beforeCount + 2);

    const allLogs = [...logSpy.mock.calls, ...warnSpy.mock.calls].map((c) => JSON.stringify(c));
    for (const entry of allLogs) {
      expect(entry).not.toContain(WEBHOOK_TOKEN);
      expect(entry).not.toContain('FAKE99999');
      expect(entry).not.toContain('San Francisco');
    }
    logSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('enforces shipping:manage on POST /admin/v1/shipping/boxes/:id/lost', async () => {
    const staffWithout: Actor = {
      accountId: '00000000-0000-0000-0000-000000000001',
      plane: 'staff',
      grants: [{ role: Role.ADMIN, scopeType: 'global', scopeId: null, permissions: [] }],
    };
    const staffWith: Actor = {
      accountId: '00000000-0000-0000-0000-000000000001',
      plane: 'staff',
      grants: [
        {
          role: Role.ADMIN,
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.SHIPPING_MANAGE],
        },
      ],
    };

    const res403 = await adminApp.request(
      'POST',
      '/admin/v1/shipping/boxes/00000000-0000-0000-0000-000000000099/lost',
      {
        actor: staffWithout,
        body: { note: 'Carrier confirmed lost', expectedUpdatedAt: '2026-12-18T10:00:00.000Z' },
      },
    );
    expect(res403.status).toBe(403);

    const res400 = await adminApp.request(
      'POST',
      '/admin/v1/shipping/boxes/00000000-0000-0000-0000-000000000099/lost',
      {
        actor: staffWith,
        body: { note: '   ', expectedUpdatedAt: '2026-12-18T10:00:00.000Z' },
      },
    );
    expect(res400.status).toBe(422);

    const res200 = await adminApp.request(
      'POST',
      '/admin/v1/shipping/boxes/00000000-0000-0000-0000-000000000099/lost',
      {
        actor: staffWith,
        body: { note: 'Carrier confirmed lost', expectedUpdatedAt: '2026-12-18T10:00:00.000Z' },
      },
    );
    expect(res200.status).toBe(200);
    expect(lostSpy).toHaveBeenCalledTimes(1);

    // L1: POST /admin/v1/shipping/labels/:id/check
    const check403 = await adminApp.request(
      'POST',
      '/admin/v1/shipping/labels/00000000-0000-0000-0000-000000000088/check',
      { actor: staffWithout, body: { note: 'Checked' } },
    );
    expect(check403.status).toBe(403);

    const check422 = await adminApp.request(
      'POST',
      '/admin/v1/shipping/labels/00000000-0000-0000-0000-000000000088/check',
      { actor: staffWith, body: { note: '   ' } },
    );
    expect(check422.status).toBe(422);

    const check200 = await adminApp.request(
      'POST',
      '/admin/v1/shipping/labels/00000000-0000-0000-0000-000000000088/check',
      { actor: staffWith, body: { note: 'Verified with carrier' } },
    );
    expect(check200.status).toBe(200);
    expect(checkSpy).toHaveBeenCalledTimes(1);
  });
});

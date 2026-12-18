import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { FakeCarrierProvider } from './fake-carrier.js';
import { ShippoCarrierProvider, shippoCarrierToken } from './shippo-carrier.js';
import { signCarrierWebhookHmac, verifyCarrierWebhookHmac } from './webhook-hmac.js';
import { buildCarrierWebhookPayload, runCarrierSendEvent } from '../scripts/carrier-send-event.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureRaw = readFileSync(resolve(here, 'fixtures/shippo-track-updated.json'), 'utf8');

describe('SH5a carrier tracking provider & send-event', () => {
  const shippo = new ShippoCarrierProvider({ apiKey: 'shippo_test_unit' });

  it('parses Shippo track_updated fixture, strips street/name/zip from place, keeps test flag', () => {
    const res = shippo.parseTrackingEvent(fixtureRaw, {});
    expect(res.status).toBe('ok');
    if (res.status !== 'ok') return;
    expect(res.value).toEqual({
      eventRef: '82d197e02c7545f68fdb15f87e1df2ff',
      trackingNo: 'SHIPPO_TRANSIT',
      status: 'TRANSIT',
      substatus: 'information_received',
      eventAt: '2026-12-15T20:16:58.216Z',
      place: { city: 'San Francisco', state: 'CA', country: 'US' },
      isTest: true,
    });
    expect('zip' in res.value.place).toBe(false);
    expect('street1' in res.value.place).toBe(false);
  });

  it.each(['PRE_TRANSIT', 'TRANSIT', 'DELIVERED', 'RETURNED', 'FAILURE', 'UNKNOWN'] as const)(
    'parses status %s cleanly',
    (st) => {
      const body = buildCarrierWebhookPayload({
        carrier: 'usps',
        trackingNo: '9400111899223100000001',
        status: st === 'PRE_TRANSIT' || st === 'UNKNOWN' ? 'TRANSIT' : st,
        eventRef: `evt_${st}`,
        occurredAt: '2026-12-18T10:00:00.000Z',
      }).replace(
        `"status":"${st === 'PRE_TRANSIT' || st === 'UNKNOWN' ? 'TRANSIT' : st}"`,
        `"status":"${st}"`,
      );
      const res = shippo.parseTrackingEvent(body, {});
      expect(res.status).toBe('ok');
      if (res.status === 'ok') {
        expect(res.value.status).toBe(st);
        expect(res.value.isTest).toBe(true);
      }
    },
  );

  it('normalizes unknown carrier status strings to UNKNOWN', () => {
    const raw = JSON.stringify({
      event: 'track_updated',
      test: false,
      data: {
        tracking_number: 'TRK-1',
        test: false,
        tracking_status: {
          object_id: 'evt_unknown_1',
          status: 'OUT_FOR_DELIVERY',
          substatus: null,
          status_date: '2026-12-18T10:00:00Z',
          location: {
            name: 'Secret Name',
            street1: '123 Secret St',
            zip: '94103',
            city: 'Austin',
            state: 'TX',
            country: 'US',
          },
        },
      },
    });
    const res = shippo.parseTrackingEvent(raw, {});
    expect(res.status).toBe('ok');
    if (res.status !== 'ok') return;
    expect(res.value.status).toBe('UNKNOWN');
    expect(res.value.isTest).toBe(false);
    expect(res.value.place).toEqual({ city: 'Austin', state: 'TX', country: 'US' });
  });

  it('refuses malformed JSON or missing tracking_status', () => {
    expect(shippo.parseTrackingEvent('{bad json', {}).status).toBe('refused');
    expect(shippo.parseTrackingEvent(JSON.stringify({ event: 'other', data: {} }), {}).status).toBe(
      'refused',
    );
    expect(
      shippo.parseTrackingEvent(
        JSON.stringify({ event: 'track_updated', data: { tracking_number: '123' } }),
        {},
      ).status,
    ).toBe('refused');
  });

  it('FakeCarrierProvider.getTracking answers deterministically from tracking number without network', async () => {
    const fake = new FakeCarrierProvider();
    const t1 = await fake.getTracking('USPS', 'FAKE_DELIVERED_123');
    const t2 = await fake.getTracking('USPS', 'FAKE_RETURNED_123');
    const t3 = await fake.getTracking('USPS', 'FAKE0000000001');
    expect(t1.status === 'ok' && t1.value[0]?.status).toBe('DELIVERED');
    expect(t2.status === 'ok' && t2.value[0]?.status).toBe('RETURNED');
    expect(t3.status === 'ok' && t3.value[0]?.status).toBe('PRE_TRANSIT');
  });

  it('carrier:send-event refuses production and live Shippo keys, and signs a valid webhook', async () => {
    const fakePrisma = {
      shippingLabel: {
        findUnique: vi.fn(async () => ({
          id: '00000000-0000-0000-0000-000000000010',
          carrier: 'USPS',
          trackingNo: 'FAKE123456789',
          status: 'bought',
        })),
      },
    };
    const token = 'a'.repeat(32);
    const secret = 'hmac-secret-test-value';

    const prodCode = await runCarrierSendEvent({
      argv: ['--label', '00000000-0000-0000-0000-000000000010', '--status', 'TRANSIT'],
      env: { NODE_ENV: 'production', CARRIER_WEBHOOK_TOKEN: token },
      prisma: fakePrisma,
      write: () => {},
    });
    expect(prodCode).toBe(1);

    const liveCode = await runCarrierSendEvent({
      argv: ['--label', '00000000-0000-0000-0000-000000000010', '--status', 'TRANSIT'],
      env: {
        NODE_ENV: 'test',
        SHIPPO_API_KEY: 'shippo_live_123456',
        CARRIER_WEBHOOK_TOKEN: token,
      },
      prisma: fakePrisma,
      write: () => {},
    });
    expect(liveCode).toBe(1);

    let capturedBody = '';
    let capturedSig = '';
    const okCode = await runCarrierSendEvent({
      argv: ['--label', '00000000-0000-0000-0000-000000000010', '--status', 'DELIVERED'],
      env: {
        NODE_ENV: 'test',
        CARRIER_WEBHOOK_TOKEN: token,
        CARRIER_WEBHOOK_HMAC_SECRET: secret,
      },
      prisma: fakePrisma,
      fetch: async (_url, init) => {
        capturedBody = String(init?.body ?? '');
        const h = init?.headers as Record<string, string>;
        capturedSig = h['Shippo-Signature'] ?? '';
        return new Response(JSON.stringify({ received: true }), { status: 200 });
      },
      write: () => {},
    });
    expect(okCode).toBe(0);
    expect(
      verifyCarrierWebhookHmac(capturedBody, { 'shippo-signature': capturedSig }, secret),
    ).toBe(true);
    const parsed = shippo.parseTrackingEvent(capturedBody, {});
    expect(parsed.status).toBe('ok');
    if (parsed.status === 'ok') {
      expect(parsed.value.status).toBe('DELIVERED');
      expect(parsed.value.trackingNo).toBe('FAKE123456789');
    }
    // Bad HMAC rejected
    expect(
      verifyCarrierWebhookHmac(
        capturedBody,
        { 'shippo-signature': signCarrierWebhookHmac(capturedBody, 'wrong-secret') },
        secret,
      ),
    ).toBe(false);
  });

  it('M3: maps carrier display names to Shippo tracking path tokens', async () => {
    expect(shippoCarrierToken('USPS', 'shippo_test_123')).toBe('shippo');
    expect(shippoCarrierToken('UPS', 'shippo_test_123')).toBe('shippo');
    expect(shippoCarrierToken('USPS', 'shippo_live_123')).toBe('usps');
    expect(shippoCarrierToken('UPS', 'shippo_live_123')).toBe('ups');
    expect(shippoCarrierToken('FedEx', 'shippo_live_123')).toBe('fedex');
    expect(shippoCarrierToken('DHL Express', 'shippo_live_123')).toBe('dhl_express');

    let requestedUrl = '';
    const testShippo = new ShippoCarrierProvider({
      apiKey: 'shippo_test_123',
      fetch: async (url) => {
        requestedUrl = String(url);
        return new Response(
          JSON.stringify({
            carrier: 'shippo',
            tracking_number: 'SHIPPO_TRANSIT',
            test: true,
            tracking_status: {
              object_id: 'trk_1',
              status: 'TRANSIT',
              substatus: null,
              status_date: '2026-12-18T10:00:00Z',
              location: null,
            },
          }),
          { status: 200 },
        );
      },
    });
    const res = await testShippo.getTracking('USPS', 'SHIPPO_TRANSIT');
    expect(res.status).toBe('ok');
    expect(requestedUrl).toContain('/tracks/shippo/SHIPPO_TRANSIT');
  });
});

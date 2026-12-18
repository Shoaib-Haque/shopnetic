import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../carrier/shippo-carrier.js';
import { runCarrierProbe } from './carrier-probe.js';

const KEY = 'shippo_test_FAKEKEY0123456789';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

interface Options {
  firstCarrierRefused?: boolean;
  findMisses?: boolean;
}

/** A tiny Shippo: routes by method and path, buys a new label on every purchase. */
function fakeShippo(opts: Options = {}): { fetch: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const bought: { id: string; rate: string; metadata: string }[] = [];
  let seq = 0;
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? 'GET';
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const field = (name: string): string =>
      typeof body === 'object' && body !== null && name in body
        ? String(Reflect.get(body, name))
        : '';
    calls.push(`${method} ${url.pathname}`);
    if (url.hostname === 'deliver.goshippo.com') {
      return new Response(new TextEncoder().encode('%PDF-1.4 x'), {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      });
    }
    if (method === 'POST' && url.pathname === '/shipments/') {
      const to = Reflect.get(Object(body), 'address_to');
      const street = String(Reflect.get(Object(to), 'street1'));
      const from = Reflect.get(Object(body), 'address_from');
      const tag = Reflect.get(Object(from), 'email') === undefined ? '_nosender' : '';
      return json(201, {
        object_id: 'shp',
        status: 'SUCCESS',
        address_to: {
          validation_results: { is_valid: !street.startsWith('99999') },
        },
        rates: [
          {
            object_id: `rate_ups${tag}`,
            amount: '6.67',
            currency: 'USD',
            provider: 'UPS',
            servicelevel: { name: 'Ground Saver' },
            estimated_days: 2,
          },
          {
            object_id: `rate_usps${tag}`,
            amount: '6.77',
            currency: 'USD',
            provider: 'USPS',
            servicelevel: { name: 'Ground Advantage' },
            estimated_days: 2,
          },
        ],
      });
    }
    if (method === 'POST' && url.pathname === '/transactions/') {
      const rate = field('rate');
      if (rate.startsWith('0000')) return json(400, { rate: ['Rate not found.'] });
      if (rate.endsWith('_nosender')) {
        return json(201, {
          object_id: 'tx_ns',
          status: 'ERROR',
          messages: [{ code: 'sender_info_missing', text: 'Seller info missing email or phone' }],
        });
      }
      if (rate === 'rate_ups' && opts.firstCarrierRefused) {
        return json(201, {
          object_id: 'tx_err',
          status: 'ERROR',
          messages: [{ code: 'ups_registration_error', text: 'not registered' }],
        });
      }
      seq += 1;
      const tx = { id: `tx_${seq}`, rate, metadata: field('metadata') };
      bought.push(tx);
      return json(201, {
        object_id: tx.id,
        status: 'SUCCESS',
        rate,
        tracking_number: '9334620845500003235901',
        label_url: 'https://deliver.goshippo.com/l.pdf',
        metadata: tx.metadata,
      });
    }
    if (method === 'GET' && url.pathname === '/transactions/') {
      const rate = url.searchParams.get('rate') ?? '';
      const results = opts.findMisses
        ? []
        : bought
            .filter((b) => b.rate === rate)
            .map((b) => ({
              object_id: b.id,
              status: 'SUCCESS',
              rate,
              tracking_number: '9334620845500003235901',
              label_url: 'https://deliver.goshippo.com/l.pdf',
              metadata: b.metadata,
            }));
      return json(200, { results });
    }
    if (method === 'GET' && url.pathname.startsWith('/tracks/shippo/')) {
      const num = url.pathname.split('/').pop() ?? 'SHIPPO_UNKNOWN';
      const status = num.replace('SHIPPO_', '');
      return json(200, {
        carrier: 'shippo',
        tracking_number: num,
        test: true,
        tracking_status: {
          object_id: `trk_${num}`,
          status,
          substatus: null,
          status_date: '2026-12-18T10:00:00.000Z',
          location: { city: 'San Francisco', state: 'CA', country: 'US' },
        },
        tracking_history: [],
      });
    }
    if (method === 'POST' && url.pathname === '/refunds/') {
      const tx = field('transaction');
      if (tx.endsWith('#voided')) return json(400, { detail: 'already refunded' });
      const idx = bought.findIndex((b) => b.id === tx);
      if (idx >= 0) {
        const b = bought[idx];
        if (b) b.id = `${b.id}#voided`;
        return json(201, { object_id: `ref_${tx}`, status: 'SUCCESS' });
      }
      return json(400, { detail: 'Refund requests are not available for refunded labels' });
    }
    if (method === 'GET' && url.pathname.startsWith('/refunds/')) {
      return json(200, { object_id: 'ref', status: 'SUCCESS' });
    }
    if (method === 'POST' && url.pathname === '/tracks/') {
      return json(200, { tracking_status: { status: 'TRANSIT' } });
    }
    return json(404, { detail: 'Not found.' });
  });
  return { fetch: fn, calls };
}

async function run(env: Record<string, string>, f?: FetchLike) {
  const lines: string[] = [];
  const code = await runCarrierProbe({
    env,
    write: (l) => lines.push(l),
    runId: 'r1',
    ...(f ? { fetch: f } : {}),
  });
  return { code, out: lines.join('\n') };
}

describe('runCarrierProbe', () => {
  it('passes every must-have against a working Shippo and prints no key, address or phone', async () => {
    const { fetch } = fakeShippo();
    const { code, out } = await run({ SHIPPO_API_KEY: KEY }, fetch);
    expect(out).toContain('All must-haves passed.');
    expect(code).toBe(0);
    expect(out).toContain('buys a SECOND label (new id); list by rate shows 2');
    expect(out).toContain('refused address_invalid');
    for (const secret of [KEY, 'Mission', 'Clayton', '5553419393', 'Hippo']) {
      expect(out).not.toContain(secret);
    }
  });

  it('goes on with the next carrier when the chosen one refuses', async () => {
    const { fetch } = fakeShippo({ firstCarrierRefused: true });
    const { code, out } = await run({ SHIPPO_API_KEY: KEY }, fetch);
    expect(out).toContain(
      'INFO  b) buy UPS Ground Saver: refused carrier_account (ups_registration_error)',
    );
    expect(out).toContain('PASS  b) buy by rate (USPS)');
    expect(code).toBe(0);
  });

  it('fails when the label is not found by its rate', async () => {
    const { fetch } = fakeShippo({ findMisses: true });
    const { code, out } = await run({ SHIPPO_API_KEY: KEY }, fetch);
    expect(out).toContain('FAIL  c) label found by rate right after buying');
    expect(code).toBe(1);
  });

  it('runs nothing without a key or with a live key', async () => {
    const { fetch, calls } = fakeShippo();
    expect((await run({}, fetch)).out).toContain('Probe not run');
    const live = await run({ SHIPPO_API_KEY: 'shippo_live_SECRET123' }, fetch);
    expect(live.code).toBe(1);
    expect(live.out).not.toContain('SECRET');
    expect(calls).toHaveLength(0);
  });
});

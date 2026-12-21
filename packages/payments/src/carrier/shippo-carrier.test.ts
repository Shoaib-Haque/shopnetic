import { describe, expect, it, vi } from 'vitest';
import { ShippoCarrierProvider, type FetchLike } from './shippo-carrier.js';
import type { CarrierAddress, QuoteParams } from './types.js';

const KEY = 'shippo_test_FAKEKEY0123456789';

const from: CarrierAddress = {
  name: 'Shop One',
  street1: '1 Warehouse Way',
  city: 'Reno',
  state: 'NV',
  zip: '89501',
  country: 'US',
  phone: '+15550100100',
  email: 'support@shopnetic.test',
};
const to: CarrierAddress = {
  name: 'Buyer Person',
  street1: '965 Mission St',
  street2: 'Apt 2',
  city: 'San Francisco',
  state: 'CA',
  zip: '94103',
  country: 'US',
  phone: '+15550100200',
};
const quoteParams: QuoteParams = {
  from,
  to,
  box: { weightG: 800, lengthMm: 250, widthMm: 150, heightMm: 100 },
};

interface Sent {
  url: string;
  init: RequestInit | undefined;
}

/** A fetch that answers from a list and records what was sent. */
function fakeFetch(...answers: (Response | Error)[]): { fetch: FetchLike; sent: Sent[] } {
  const sent: Sent[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: input instanceof Request ? input.url : String(input), init });
    const next = answers.shift();
    if (!next) throw new Error('no more answers');
    if (next instanceof Error) throw next;
    return next;
  });
  return { fetch: fn, sent };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function bodyOf(s: Sent | undefined): unknown {
  const raw = s?.init?.body;
  return typeof raw === 'string' ? JSON.parse(raw) : undefined;
}

function headersOf(s: Sent | undefined): Headers {
  return new Headers(s?.init?.headers);
}

const rate = (id: string, amount: string, days: number | null, currency = 'USD') => ({
  object_id: id,
  amount,
  currency,
  provider: 'USPS',
  servicelevel: { name: 'Ground Advantage', token: 'usps_ground_advantage' },
  estimated_days: days,
});

const shipment = (rates: unknown[], isValid: boolean | null = true) => ({
  object_id: 'shp_1',
  status: 'SUCCESS',
  rates,
  address_to: { validation_results: isValid === null ? {} : { is_valid: isValid } },
});

const transaction = (over: Record<string, unknown> = {}) => ({
  object_id: 'tx_1',
  status: 'SUCCESS',
  rate: 'rate_1',
  tracking_number: '9334620845500003235901',
  tracking_url_provider: 'https://tools.usps.com/go/TrackConfirmAction?tLabels=1',
  label_url: 'https://deliver.goshippo.com/abc.pdf?Expires=1',
  metadata: 'label:0193f0aa-0000-7000-8000-000000000001',
  messages: [],
  ...over,
});

function provider(f: FetchLike) {
  return new ShippoCarrierProvider({ apiKey: KEY, fetch: f });
}

describe('ShippoCarrierProvider.quote', () => {
  it('sends g and mm as text, checks the address and never sends the buyer email', async () => {
    const { fetch, sent } = fakeFetch(json(201, shipment([rate('r1', '6.77', 2)])));
    const res = await provider(fetch).quote(quoteParams);
    expect(res).toEqual({
      status: 'ok',
      value: {
        shipmentRef: 'shp_1',
        rates: [
          {
            rateRef: 'r1',
            carrier: 'USPS',
            service: 'Ground Advantage',
            amountMinor: 677n,
            estDays: 2,
          },
        ],
      },
    });
    expect(sent[0]?.url).toBe('https://api.goshippo.com/shipments/');
    expect(headersOf(sent[0]).get('Authorization')).toBe(`ShippoToken ${KEY}`);
    expect(bodyOf(sent[0])).toMatchObject({
      parcels: [
        {
          length: '250',
          width: '150',
          height: '100',
          distance_unit: 'mm',
          weight: '800',
          mass_unit: 'g',
        },
      ],
      address_to: { validate: true, zip: '94103' },
      address_from: { email: 'support@shopnetic.test' },
      async: false,
    });
    expect(JSON.stringify(bodyOf(sent[0])).match(/"email"/g)).toHaveLength(1);
  });

  it('asks a return label in the outbound direction and keeps USPS rates only (SH-T75)', async () => {
    const ups = { ...rate('r2', '9.10', 3), provider: 'UPS' };
    const { fetch, sent } = fakeFetch(json(201, shipment([rate('r1', '6.77', 2), ups])));
    const res = await provider(fetch).quote({ ...quoteParams, isReturn: true });
    expect(res.status === 'ok' ? res.value.rates.map((r) => r.rateRef) : res).toEqual(['r1']);
    expect(bodyOf(sent[0])).toMatchObject({
      extra: { is_return: true },
      address_to: { zip: '94103' },
      address_from: { email: 'support@shopnetic.test' },
    });
  });

  it('sends no extra for an outbound quote and gives no_rate for a return without USPS', async () => {
    const ups = { ...rate('r2', '9.10', 3), provider: 'UPS' };
    const out = fakeFetch(json(201, shipment([ups])));
    await provider(out.fetch).quote(quoteParams);
    expect(bodyOf(out.sent[0])).not.toHaveProperty('extra');
    const ret = fakeFetch(json(201, shipment([ups])));
    expect(await provider(ret.fetch).quote({ ...quoteParams, isReturn: true })).toEqual({
      status: 'refused',
      code: 'no_rate',
    });
  });

  it('refuses a wrong address and gives no rate', async () => {
    const { fetch } = fakeFetch(json(201, shipment([rate('r1', '6.77', 2)], false)));
    expect(await provider(fetch).quote(quoteParams)).toEqual({
      status: 'refused',
      code: 'address_invalid',
    });
  });

  it('refuses when no carrier offers a rate', async () => {
    const { fetch } = fakeFetch(json(201, shipment([])));
    expect(await provider(fetch).quote(quoteParams)).toEqual({
      status: 'refused',
      code: 'no_rate',
    });
  });

  it('drops rates in another currency or with an unreadable price', async () => {
    const { fetch } = fakeFetch(
      json(
        201,
        shipment([rate('eur', '5.00', 2, 'EUR'), rate('bad', '5.001', 2), rate('ok', '9.10', 3)]),
      ),
    );
    const res = await provider(fetch).quote(quoteParams);
    expect(res.status === 'ok' && res.value.rates.map((r) => r.rateRef)).toEqual(['ok']);
  });

  it('keeps a rate without days as null', async () => {
    const { fetch } = fakeFetch(json(201, shipment([rate('r', '4.50', null)])));
    const res = await provider(fetch).quote(quoteParams);
    expect(res.status === 'ok' && res.value.rates[0]?.estDays).toBeNull();
  });

  it.each([
    ['a timeout', new DOMException('timed out', 'TimeoutError'), 'timeout'],
    ['a network error', new TypeError('fetch failed'), 'network'],
    ['a 500', json(500, { detail: 'boom' }), 'http_500'],
    ['a 429', json(429, { detail: 'slow down' }), 'http_429'],
    ['an unreadable answer', new Response('<html>', { status: 200 }), 'unreadable'],
    ['a wrong shape', json(201, { hello: 'world' }), 'unreadable'],
  ])('answers unknown on %s', async (_name, answer, reason) => {
    const { fetch } = fakeFetch(answer);
    expect(await provider(fetch).quote(quoteParams)).toEqual({ status: 'unknown', reason });
  });

  it('answers auth on a wrong key, without the key in the result', async () => {
    const { fetch } = fakeFetch(json(401, { detail: 'Token does not exist' }));
    const res = await provider(fetch).quote(quoteParams);
    expect(res).toEqual({ status: 'refused', code: 'auth' });
    expect(JSON.stringify(res)).not.toContain(KEY);
  });

  it('passes a timeout signal to every call', async () => {
    const { fetch, sent } = fakeFetch(json(201, shipment([rate('r1', '6.77', 2)])));
    await provider(fetch).quote(quoteParams);
    expect(sent[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('ShippoCarrierProvider.buyLabel', () => {
  it('buys by rate with our label id as the only metadata', async () => {
    const { fetch, sent } = fakeFetch(json(201, transaction()));
    const res = await provider(fetch).buyLabel({
      rateRef: 'rate_1',
      labelId: '0193f0aa-0000-7000-8000-000000000001',
    });
    expect(res).toEqual({
      status: 'ok',
      value: {
        transactionRef: 'tx_1',
        rateRef: 'rate_1',
        trackingNo: '9334620845500003235901',
        trackingUrl: 'https://tools.usps.com/go/TrackConfirmAction?tLabels=1',
        fileUrl: 'https://deliver.goshippo.com/abc.pdf?Expires=1',
        labelId: '0193f0aa-0000-7000-8000-000000000001',
      },
    });
    expect(bodyOf(sent[0])).toEqual({
      rate: 'rate_1',
      label_file_type: 'PDF_4x6',
      async: false,
      metadata: 'label:0193f0aa-0000-7000-8000-000000000001',
    });
  });

  it('refuses with the message codes only, never their text', async () => {
    const { fetch } = fakeFetch(
      json(
        201,
        transaction({
          status: 'ERROR',
          tracking_number: '',
          label_url: '',
          messages: [
            { source: 'USPS', code: 'sender_info_missing', text: 'Seller 1 Warehouse Way phone' },
          ],
        }),
      ),
    );
    const res = await provider(fetch).buyLabel({ rateRef: 'rate_1', labelId: 'l1' });
    expect(res).toEqual({
      status: 'refused',
      code: 'purchase_refused',
      detail: 'sender_info_missing',
    });
    expect(JSON.stringify(res)).not.toContain('Warehouse');
  });

  it('says carrier_account when the carrier account refuses (SH-T42a, probe)', async () => {
    const { fetch } = fakeFetch(
      json(
        201,
        transaction({
          status: 'ERROR',
          tracking_number: '',
          label_url: '',
          messages: [{ source: 'UPS', code: 'ups_registration_error', text: 'Not activated' }],
        }),
      ),
    );
    expect(await provider(fetch).buyLabel({ rateRef: 'rate_1', labelId: 'l1' })).toEqual({
      status: 'refused',
      code: 'carrier_account',
      detail: 'ups_registration_error',
    });
  });

  it('says not_found when the rate is unknown', async () => {
    const { fetch } = fakeFetch(json(400, { rate: ['Rate with supplied object_id not found.'] }));
    expect(await provider(fetch).buyLabel({ rateRef: 'x', labelId: 'l1' })).toEqual({
      status: 'refused',
      code: 'not_found',
    });
  });

  it('refuses another 400 as a refused purchase', async () => {
    const { fetch } = fakeFetch(json(400, { detail: 'bad' }));
    expect(await provider(fetch).buyLabel({ rateRef: 'x', labelId: 'l1' })).toEqual({
      status: 'refused',
      code: 'purchase_refused',
    });
  });

  it('answers unknown while the label is still queued', async () => {
    const { fetch } = fakeFetch(
      json(201, transaction({ status: 'QUEUED', tracking_number: '', label_url: '' })),
    );
    expect(await provider(fetch).buyLabel({ rateRef: 'rate_1', labelId: 'l1' })).toEqual({
      status: 'unknown',
      reason: 'status_queued',
    });
  });

  it('answers unknown on a timeout, so nobody buys again (SH-T39)', async () => {
    const { fetch, sent } = fakeFetch(new DOMException('timed out', 'TimeoutError'));
    expect(await provider(fetch).buyLabel({ rateRef: 'rate_1', labelId: 'l1' })).toEqual({
      status: 'unknown',
      reason: 'timeout',
    });
    expect(sent).toHaveLength(1);
  });
});

describe('ShippoCarrierProvider.findLabelsByRate', () => {
  it('lists every label bought with the rate', async () => {
    const { fetch, sent } = fakeFetch(
      json(200, {
        results: [
          transaction({ object_id: 'tx_b', metadata: 'label:second' }),
          transaction({ object_id: 'tx_a', metadata: 'label:first' }),
          transaction({ object_id: 'tx_err', status: 'ERROR', tracking_number: '' }),
        ],
      }),
    );
    const res = await provider(fetch).findLabelsByRate('rate_1');
    expect(res.status === 'ok' && res.value.map((l) => [l.transactionRef, l.labelId])).toEqual([
      ['tx_b', 'second'],
      ['tx_a', 'first'],
    ]);
    expect(sent[0]?.url).toBe('https://api.goshippo.com/transactions/?rate=rate_1&results=25');
  });

  it('gives an empty list when nothing was bought', async () => {
    const { fetch } = fakeFetch(json(200, { results: [] }));
    expect(await provider(fetch).findLabelsByRate('rate_1')).toEqual({ status: 'ok', value: [] });
  });

  it('answers unknown while a label of the rate is still queued', async () => {
    const { fetch } = fakeFetch(
      json(200, { results: [transaction({ status: 'WAITING', label_url: '' })] }),
    );
    expect(await provider(fetch).findLabelsByRate('rate_1')).toEqual({
      status: 'unknown',
      reason: 'queued',
    });
  });
});

describe('ShippoCarrierProvider void', () => {
  it('maps the void states', async () => {
    const { fetch, sent } = fakeFetch(
      json(201, { object_id: 'ref_1', status: 'QUEUED', transaction: 'tx_1' }),
      json(200, { object_id: 'ref_1', status: 'SUCCESS' }),
      json(200, { object_id: 'ref_1', status: 'ERROR' }),
    );
    const p = provider(fetch);
    expect(await p.voidLabel('tx_1')).toEqual({
      status: 'ok',
      value: { voidRef: 'ref_1', state: 'pending' },
    });
    expect(bodyOf(sent[0])).toEqual({ transaction: 'tx_1', async: false });
    expect(await p.voidStatus('ref_1')).toEqual({
      status: 'ok',
      value: { voidRef: 'ref_1', state: 'voided' },
    });
    expect(await p.voidStatus('ref_1')).toEqual({
      status: 'ok',
      value: { voidRef: 'ref_1', state: 'refused' },
    });
  });

  it('refuses a second void or one older than 90 days', async () => {
    const { fetch } = fakeFetch(
      json(400, { detail: 'Refund requests are not available for refunded labels' }),
    );
    expect(await provider(fetch).voidLabel('tx_1')).toEqual({
      status: 'refused',
      code: 'void_refused',
    });
  });

  it('answers unknown on an unknown void state', async () => {
    const { fetch } = fakeFetch(json(200, { object_id: 'ref_1', status: 'SOMETHING' }));
    expect(await provider(fetch).voidStatus('ref_1')).toEqual({
      status: 'unknown',
      reason: 'unreadable',
    });
  });
});

describe('ShippoCarrierProvider.downloadFile', () => {
  it('downloads from Shippo without sending the key', async () => {
    const { fetch, sent } = fakeFetch(
      new Response(new Uint8Array([37, 80, 68, 70]), {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      }),
    );
    const res = await provider(fetch).downloadFile('https://deliver.goshippo.com/a.pdf');
    expect(res.status === 'ok' && [...res.value.bytes]).toEqual([37, 80, 68, 70]);
    expect(JSON.stringify(sent[0]?.init)).not.toContain(KEY);
  });

  it.each([
    'http://deliver.goshippo.com/a.pdf',
    'https://evil.example.com/a.pdf',
    'https://goshippo.com.evil.example/a.pdf',
    'not a url',
  ])('refuses %s without calling it', async (url) => {
    const { fetch, sent } = fakeFetch();
    expect(await provider(fetch).downloadFile(url)).toEqual({
      status: 'refused',
      code: 'not_found',
    });
    expect(sent).toHaveLength(0);
  });

  it('answers unknown on an empty file', async () => {
    const { fetch } = fakeFetch(new Response(new Uint8Array([]), { status: 200 }));
    expect(await provider(fetch).downloadFile('https://deliver.goshippo.com/a.pdf')).toEqual({
      status: 'unknown',
      reason: 'file_size',
    });
  });
});

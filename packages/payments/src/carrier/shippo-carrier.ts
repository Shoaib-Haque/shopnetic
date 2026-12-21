import { z } from 'zod';
import {
  trackingStatusSchema,
  type ParsedTrackingEvent,
  type TrackingPlace,
  type TrackingStatus,
} from '@shopnetic/contracts';
import { moneyTextToMinor, RETURN_CARRIERS } from './rates.js';
import type {
  BoughtLabel,
  BuyParams,
  CarrierAddress,
  CarrierProvider,
  CarrierRate,
  CarrierRefusal,
  CarrierResult,
  LabelFile,
  Quote,
  QuoteParams,
  VoidAnswer,
  VoidState,
} from './types.js';

export type FetchLike = typeof fetch;

export const SHIPPO_BASE_URL = 'https://api.goshippo.com';
/** plan/50 SH-T33: 20 s for buying, 10 s for everything else. */
export const SHIPPO_BUY_TIMEOUT_MS = 20_000;
export const SHIPPO_TIMEOUT_MS = 10_000;
/** A 4x6 label PDF is about 200 KB; anything far bigger is not a label. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Label files come from Shippo's own file host (probe 2026-12-17: deliver.goshippo.com). */
const FILE_HOSTS = ['goshippo.com'];

const messageSchema = z.object({ code: z.string().nullish(), source: z.string().nullish() });

const rateSchema = z.object({
  object_id: z.string().min(1),
  amount: z.string(),
  currency: z.string(),
  provider: z.string(),
  servicelevel: z.object({ name: z.string().nullish(), token: z.string().nullish() }),
  estimated_days: z.number().int().nullish(),
});

const shipmentSchema = z.object({
  object_id: z.string().min(1),
  status: z.string(),
  rates: z.array(z.unknown()),
  address_to: z
    .object({
      validation_results: z.object({ is_valid: z.boolean().nullish() }).nullish(),
    })
    .nullish(),
});

const transactionSchema = z.object({
  object_id: z.string().min(1),
  status: z.string(),
  rate: z.union([z.string(), z.object({ object_id: z.string() })]).nullish(),
  tracking_number: z.string().nullish(),
  tracking_url_provider: z.string().nullish(),
  label_url: z.string().nullish(),
  metadata: z.string().nullish(),
  messages: z.array(messageSchema).nullish(),
});

const transactionListSchema = z.object({ results: z.array(transactionSchema) });

const rateErrorSchema = z.object({ rate: z.array(z.string()).min(1) });

const refundSchema = z.object({ object_id: z.string().min(1), status: z.string() });

const shippoLocationSchema = z
  .object({
    city: z.string().nullish(),
    state: z.string().nullish(),
    country: z.string().nullish(),
  })
  .nullish();

const shippoSubstatusSchema = z
  .union([
    z.string(),
    z.object({
      code: z.string().nullish(),
      text: z.string().nullish(),
    }),
  ])
  .nullish();

const shippoTrackingStatusSchema = z.object({
  object_id: z.string().min(1).max(128),
  status: z.string().min(1),
  substatus: shippoSubstatusSchema,
  status_date: z.string().datetime({ offset: true }),
  location: shippoLocationSchema,
});

const shippoTrackPayloadSchema = z.object({
  tracking_number: z.string().min(1).max(64),
  carrier: z.string().min(1).optional(),
  test: z.boolean().nullish(),
  tracking_status: shippoTrackingStatusSchema.nullish(),
  tracking_history: z.array(shippoTrackingStatusSchema).nullish(),
});

const shippoWebhookEnvelopeSchema = z.object({
  event: z.literal('track_updated'),
  test: z.boolean().nullish(),
  data: shippoTrackPayloadSchema,
});

function normalizeTrackingStatus(raw: string): TrackingStatus {
  const upper = raw.trim().toUpperCase();
  const parsed = trackingStatusSchema.safeParse(upper);
  return parsed.success ? parsed.data : 'UNKNOWN';
}

function normalizeSubstatus(raw: z.infer<typeof shippoSubstatusSchema>): string | null {
  if (!raw) return null;
  const text = typeof raw === 'string' ? raw : (raw.code ?? raw.text ?? '');
  const trimmed = text.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 80) : null;
}

function normalizePlace(loc: z.infer<typeof shippoLocationSchema>): TrackingPlace {
  if (!loc) return { city: null, state: null, country: null };
  const clean = (v: string | null | undefined, max: number): string | null => {
    const t = v?.trim();
    return t ? t.slice(0, max) : null;
  };
  return {
    city: clean(loc.city, 80),
    state: clean(loc.state, 32),
    country: clean(loc.country, 8),
  };
}

const CARRIER_TOKEN_MAP: Readonly<Record<string, string>> = {
  usps: 'usps',
  ups: 'ups',
  fedex: 'fedex',
  'dhl express': 'dhl_express',
  dhl_express: 'dhl_express',
  dhl: 'dhl_express',
  shippo: 'shippo',
};

/**
 * Maps a label's carrier display name to Shippo's `/tracks/{carrier}/{trackingNo}` path token
 * (plan/50 SH5a-fix M3). Under a `shippo_test_` key, Shippo rejects `usps`/`USPS` and requires
 * `'shippo'`; under live keys, lowercase carrier tokens (`usps`, `ups`, `fedex`, ...) are used.
 */
export function shippoCarrierToken(carrier: string, apiKey: string): string {
  const lower = carrier.trim().toLowerCase();
  if (apiKey.trim().startsWith('shippo_test_') || lower === 'shippo') {
    return 'shippo';
  }
  return CARRIER_TOKEN_MAP[lower] ?? lower.replace(/\s+/g, '_');
}

function toParsedTrackingEvent(
  trackingNo: string,
  item: z.infer<typeof shippoTrackingStatusSchema>,
  isTest: boolean,
): ParsedTrackingEvent {
  return {
    eventRef: item.object_id,
    trackingNo,
    status: normalizeTrackingStatus(item.status),
    substatus: normalizeSubstatus(item.substatus),
    eventAt: new Date(item.status_date).toISOString(),
    place: normalizePlace(item.location),
    isTest,
  };
}

type Transaction = z.infer<typeof transactionSchema>;

const METADATA_PREFIX = 'label:';

/** Only the message codes, never their text: it can repeat parts of an address (SH-T34). */
/** Message codes of a carrier account that cannot buy, e.g. `ups_registration_error` (probe). */
const CARRIER_ACCOUNT_CODE =
  /(^|,)[a-z0-9_]*(registration|carrier_account|account_not)[a-z0-9_]*(,|$)/;

function codesOf(messages: Transaction['messages']): string | undefined {
  const codes = (messages ?? []).map((m) => m.code ?? '').filter((c) => c.length > 0);
  return codes.length > 0 ? codes.join(',').slice(0, 48) : undefined;
}

function addressBody(address: CarrierAddress, validate: boolean): Record<string, unknown> {
  return {
    name: address.name,
    ...(address.company ? { company: address.company } : {}),
    street1: address.street1,
    ...(address.street2 ? { street2: address.street2 } : {}),
    city: address.city,
    state: address.state,
    zip: address.zip,
    country: address.country,
    ...(address.phone ? { phone: address.phone } : {}),
    ...(address.email ? { email: address.email } : {}),
    ...(validate ? { validate: true } : {}),
  };
}

function rateOf(raw: unknown): CarrierRate | null {
  const parsed = rateSchema.safeParse(raw);
  if (!parsed.success) return null;
  const r = parsed.data;
  // A price in another currency or an unreadable price is never offered (SH-T33).
  if (r.currency.toUpperCase() !== 'USD') return null;
  const amountMinor = moneyTextToMinor(r.amount);
  if (amountMinor === null) return null;
  return {
    rateRef: r.object_id,
    carrier: r.provider.slice(0, 40),
    service: (r.servicelevel.name ?? r.servicelevel.token ?? 'Standard').slice(0, 80),
    amountMinor,
    estDays: r.estimated_days ?? null,
  };
}

function boughtOf(t: Transaction): BoughtLabel | null {
  if (t.status !== 'SUCCESS' || !t.tracking_number || !t.label_url) return null;
  const rateRef = typeof t.rate === 'string' ? t.rate : (t.rate?.object_id ?? '');
  const meta = t.metadata ?? '';
  return {
    transactionRef: t.object_id,
    rateRef,
    trackingNo: t.tracking_number,
    trackingUrl: t.tracking_url_provider || null,
    fileUrl: t.label_url,
    labelId: meta.startsWith(METADATA_PREFIX) ? meta.slice(METADATA_PREFIX.length) : null,
  };
}

function voidStateOf(status: string): VoidState | null {
  switch (status) {
    case 'SUCCESS':
      return 'voided';
    case 'QUEUED':
    case 'PENDING':
      return 'pending';
    case 'ERROR':
      return 'refused';
    default:
      return null;
  }
}

type Http = { kind: 'answer'; status: number; body: unknown } | { kind: 'unknown'; reason: string };

/**
 * Shippo with plain `fetch` (plan/50 SH-T33). No SDK, every answer parsed with Zod, units g and mm
 * sent as text. Never logs; never sends the buyer's email.
 */
export class ShippoCarrierProvider implements CarrierProvider {
  readonly name = 'shippo' as const;
  private readonly apiKey: string;
  private readonly fetchFn: FetchLike;
  private readonly baseUrl: string;

  constructor(opts: { apiKey: string; fetch?: FetchLike; baseUrl?: string }) {
    this.apiKey = opts.apiKey;
    this.fetchFn = opts.fetch ?? fetch;
    this.baseUrl = opts.baseUrl ?? SHIPPO_BASE_URL;
  }

  private async call(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    timeoutMs: number,
  ): Promise<Http> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `ShippoToken ${this.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : 'error';
      return { kind: 'unknown', reason: name === 'TimeoutError' ? 'timeout' : 'network' };
    }
    if (res.status >= 500 || res.status === 429) {
      return { kind: 'unknown', reason: `http_${res.status}` };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(await res.text());
    } catch {
      return { kind: 'unknown', reason: 'unreadable' };
    }
    return { kind: 'answer', status: res.status, body: parsed };
  }

  /** A 4xx answer as a refusal. */
  private refusal<T>(status: number, fallback: CarrierRefusal): CarrierResult<T> {
    if (status === 401 || status === 403) return { status: 'refused', code: 'auth' };
    if (status === 404) return { status: 'refused', code: 'not_found' };
    return { status: 'refused', code: fallback };
  }

  async quote(params: QuoteParams): Promise<CarrierResult<Quote>> {
    const { box } = params;
    const http = await this.call(
      'POST',
      '/shipments/',
      {
        address_from: addressBody(params.from, false),
        address_to: addressBody(params.to, true),
        parcels: [
          {
            length: String(box.lengthMm),
            width: String(box.widthMm),
            height: String(box.heightMm),
            distance_unit: 'mm',
            weight: String(box.weightG),
            mass_unit: 'g',
          },
        ],
        // SH-T75: sent in the outbound direction; the reversed one is refused by USPS (probe).
        ...(params.isReturn ? { extra: { is_return: true } } : {}),
        async: false,
      },
      SHIPPO_TIMEOUT_MS,
    );
    if (http.kind === 'unknown') return { status: 'unknown', reason: http.reason };
    if (http.status >= 400) return this.refusal(http.status, 'no_rate');
    const parsed = shipmentSchema.safeParse(http.body);
    if (!parsed.success) return { status: 'unknown', reason: 'unreadable' };
    const shipment = parsed.data;
    if (shipment.address_to?.validation_results?.is_valid === false) {
      return { status: 'refused', code: 'address_invalid' };
    }
    if (shipment.status === 'QUEUED' || shipment.status === 'WAITING') {
      return { status: 'unknown', reason: 'queued' };
    }
    const rates = shipment.rates
      .map(rateOf)
      .filter((r): r is CarrierRate => r !== null)
      .filter((r) => !params.isReturn || RETURN_CARRIERS.has(r.carrier));
    if (rates.length === 0) return { status: 'refused', code: 'no_rate' };
    return { status: 'ok', value: { shipmentRef: shipment.object_id, rates } };
  }

  async buyLabel(params: BuyParams): Promise<CarrierResult<BoughtLabel>> {
    const http = await this.call(
      'POST',
      '/transactions/',
      {
        rate: params.rateRef,
        label_file_type: 'PDF_4x6',
        async: false,
        metadata: `${METADATA_PREFIX}${params.labelId}`,
      },
      SHIPPO_BUY_TIMEOUT_MS,
    );
    if (http.kind === 'unknown') return { status: 'unknown', reason: http.reason };
    if (http.status === 400) {
      // {"rate":["Rate with supplied object_id not found."]} (probe 2026-12-17)
      const rateGone = rateErrorSchema.safeParse(http.body).success;
      return { status: 'refused', code: rateGone ? 'not_found' : 'purchase_refused' };
    }
    if (http.status >= 400) return this.refusal(http.status, 'purchase_refused');
    const parsed = transactionSchema.safeParse(http.body);
    if (!parsed.success) return { status: 'unknown', reason: 'unreadable' };
    const t = parsed.data;
    if (t.status === 'ERROR') {
      const detail = codesOf(t.messages);
      const code =
        detail && CARRIER_ACCOUNT_CODE.test(detail) ? 'carrier_account' : 'purchase_refused';
      return { status: 'refused', code, ...(detail ? { detail } : {}) };
    }
    const label = boughtOf(t);
    // QUEUED / WAITING or a success without a file: look it up later by rate (SH-T39).
    if (!label) return { status: 'unknown', reason: `status_${t.status.toLowerCase()}` };
    return { status: 'ok', value: label };
  }

  async findLabelsByRate(rateRef: string): Promise<CarrierResult<BoughtLabel[]>> {
    const http = await this.call(
      'GET',
      `/transactions/?rate=${encodeURIComponent(rateRef)}&results=25`,
      undefined,
      SHIPPO_TIMEOUT_MS,
    );
    if (http.kind === 'unknown') return { status: 'unknown', reason: http.reason };
    if (http.status >= 400) return this.refusal(http.status, 'not_found');
    const parsed = transactionListSchema.safeParse(http.body);
    if (!parsed.success) return { status: 'unknown', reason: 'unreadable' };
    // Still being made: the answer is not known yet.
    if (parsed.data.results.some((t) => t.status === 'QUEUED' || t.status === 'WAITING')) {
      return { status: 'unknown', reason: 'queued' };
    }
    const labels = parsed.data.results.map(boughtOf).filter((l): l is BoughtLabel => l !== null);
    return { status: 'ok', value: labels };
  }

  private voidAnswer(body: unknown): CarrierResult<VoidAnswer> {
    const parsed = refundSchema.safeParse(body);
    if (!parsed.success) return { status: 'unknown', reason: 'unreadable' };
    const state = voidStateOf(parsed.data.status);
    if (!state) return { status: 'unknown', reason: 'unreadable' };
    return { status: 'ok', value: { voidRef: parsed.data.object_id, state } };
  }

  async voidLabel(transactionRef: string): Promise<CarrierResult<VoidAnswer>> {
    const http = await this.call(
      'POST',
      '/refunds/',
      { transaction: transactionRef, async: false },
      SHIPPO_TIMEOUT_MS,
    );
    if (http.kind === 'unknown') return { status: 'unknown', reason: http.reason };
    // 400: already voided, or older than 90 days (probe 2026-12-17).
    if (http.status === 400) return { status: 'refused', code: 'void_refused' };
    if (http.status >= 400) return this.refusal(http.status, 'void_refused');
    return this.voidAnswer(http.body);
  }

  async voidStatus(voidRef: string): Promise<CarrierResult<VoidAnswer>> {
    const http = await this.call(
      'GET',
      `/refunds/${encodeURIComponent(voidRef)}`,
      undefined,
      SHIPPO_TIMEOUT_MS,
    );
    if (http.kind === 'unknown') return { status: 'unknown', reason: http.reason };
    if (http.status >= 400) return this.refusal(http.status, 'not_found');
    return this.voidAnswer(http.body);
  }

  async downloadFile(fileUrl: string): Promise<CarrierResult<LabelFile>> {
    let url: URL;
    try {
      url = new URL(fileUrl);
    } catch {
      return { status: 'refused', code: 'not_found' };
    }
    const hostOk = FILE_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
    // The key never goes to the file host, and only to Shippo's own host over https.
    if (url.protocol !== 'https:' || !hostOk) return { status: 'refused', code: 'not_found' };
    let res: Response;
    try {
      res = await this.fetchFn(url.toString(), {
        method: 'GET',
        signal: AbortSignal.timeout(SHIPPO_TIMEOUT_MS),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : 'error';
      return { status: 'unknown', reason: name === 'TimeoutError' ? 'timeout' : 'network' };
    }
    if (res.status >= 500 || res.status === 429) {
      return { status: 'unknown', reason: `http_${res.status}` };
    }
    if (res.status >= 400) return { status: 'refused', code: 'not_found' };
    const buffer = new Uint8Array(await res.arrayBuffer());
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_FILE_BYTES) {
      return { status: 'unknown', reason: 'file_size' };
    }
    const contentType = res.headers.get('content-type') ?? 'application/pdf';
    return { status: 'ok', value: { bytes: buffer, contentType } };
  }

  parseTrackingEvent(
    rawBody: string,
    _headers: Readonly<Record<string, string | string[] | undefined>>,
  ): CarrierResult<ParsedTrackingEvent> {
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawBody);
    } catch {
      return { status: 'refused', code: 'invalid_payload', detail: 'malformed_json' };
    }
    const parsed = shippoWebhookEnvelopeSchema.safeParse(rawJson);
    if (!parsed.success) {
      return { status: 'refused', code: 'invalid_payload', detail: 'invalid_schema' };
    }
    const { data, test } = parsed.data;
    const item =
      data.tracking_status ??
      (data.tracking_history && data.tracking_history.length > 0
        ? data.tracking_history[data.tracking_history.length - 1]
        : null);
    if (!item) {
      return { status: 'refused', code: 'invalid_payload', detail: 'missing_tracking_status' };
    }
    const isTest = Boolean(test ?? data.test ?? false);
    return {
      status: 'ok',
      value: toParsedTrackingEvent(data.tracking_number, item, isTest),
    };
  }

  async getTracking(
    carrier: string,
    trackingNo: string,
  ): Promise<CarrierResult<ParsedTrackingEvent[]>> {
    const carrierToken = shippoCarrierToken(carrier, this.apiKey);
    const http = await this.call(
      'GET',
      `/tracks/${encodeURIComponent(carrierToken)}/${encodeURIComponent(trackingNo)}`,
      undefined,
      SHIPPO_TIMEOUT_MS,
    );
    if (http.kind === 'unknown') return { status: 'unknown', reason: http.reason };
    if (http.status >= 400) return this.refusal(http.status, 'not_found');
    const parsed = shippoTrackPayloadSchema.safeParse(http.body);
    if (!parsed.success) return { status: 'unknown', reason: 'unreadable' };
    const isTest = Boolean(parsed.data.test ?? false);
    const byRef = new Map<string, ParsedTrackingEvent>();
    for (const h of parsed.data.tracking_history ?? []) {
      byRef.set(h.object_id, toParsedTrackingEvent(parsed.data.tracking_number, h, isTest));
    }
    if (parsed.data.tracking_status) {
      const curr = toParsedTrackingEvent(
        parsed.data.tracking_number,
        parsed.data.tracking_status,
        isTest,
      );
      byRef.set(curr.eventRef, curr);
    }
    const events = [...byRef.values()].sort(
      (a, b) => new Date(a.eventAt).getTime() - new Date(b.eventAt).getTime(),
    );
    return { status: 'ok', value: events };
  }
}

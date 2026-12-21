import { createHash, randomUUID } from 'node:crypto';
import {
  trackingStatusSchema,
  type ParsedTrackingEvent,
  type TrackingStatus,
} from '@shopnetic/contracts';
import { RETURN_CARRIERS } from './rates.js';
import { ShippoCarrierProvider } from './shippo-carrier.js';
import type {
  BoughtLabel,
  BuyParams,
  CarrierProvider,
  CarrierRate,
  CarrierResult,
  LabelFile,
  Quote,
  QuoteParams,
  VoidAnswer,
} from './types.js';

/**
 * What the fake does is steered by the buyer's address line 2: `fake:<scenario>` (plan/50 SH4a
 * step 3). Without a marker everything works.
 *
 * | Scenario                 | Result                                                             |
 * | ------------------------ | ------------------------------------------------------------------ |
 * | `address_invalid`        | quote refused `address_invalid`                                    |
 * | `no_rates`               | quote refused `no_rate`                                            |
 * | `too_expensive`          | one rate of $75.00, 1 day                                          |
 * | `slow`                   | only rates of 9 days or more                                       |
 * | `buy_refused`            | buy refused `purchase_refused`                                     |
 * | `buy_unknown_bought`     | buy answers `unknown`, but the label exists (found by rate)        |
 * | `buy_unknown_not_bought` | buy answers `unknown` and nothing was bought                       |
 * | `void_refused`           | void is accepted as pending, then its status is `refused`          |
 * | `carrier_account`        | buying a UPS rate is refused `carrier_account` (SH-T42a)           |
 *
 * The scenario travels inside the rate, label and void ids, so the API and the workers (two
 * processes) see the same outcome. Labels bought normally are also kept in memory for
 * `findLabelsByRate` within one process.
 */
export const FAKE_CARRIER_SCENARIOS = [
  'address_invalid',
  'no_rates',
  'too_expensive',
  'slow',
  'buy_refused',
  'buy_unknown_bought',
  'buy_unknown_not_bought',
  'void_refused',
  'carrier_account',
] as const;
export type FakeCarrierScenario = (typeof FAKE_CARRIER_SCENARIOS)[number] | 'ok';

const MARKER = 'fake:';

function isScenario(value: string): value is (typeof FAKE_CARRIER_SCENARIOS)[number] {
  return FAKE_CARRIER_SCENARIOS.some((s) => s === value);
}

/** The scenario named in an address line 2, or `ok`. */
export function fakeScenarioOf(street2: string | null | undefined): FakeCarrierScenario {
  const text = (street2 ?? '').trim().toLowerCase();
  if (!text.startsWith(MARKER)) return 'ok';
  const name = text.slice(MARKER.length);
  return isScenario(name) ? name : 'ok';
}

function scenarioOfRef(ref: string): FakeCarrierScenario {
  const name = ref.split('.')[1] ?? '';
  return isScenario(name) ? name : 'ok';
}

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 24);
}

const FAKE_PDF = new TextEncoder().encode('%PDF-1.4\n% fake carrier label\n%%EOF\n');

interface FakeService {
  carrier: string;
  service: string;
  amountMinor: bigint;
  estDays: number | null;
}

const NORMAL: FakeService[] = [
  { carrier: 'USPS', service: 'Ground Advantage', amountMinor: 677n, estDays: 2 },
  { carrier: 'USPS', service: 'Priority Mail', amountMinor: 847n, estDays: 2 },
  { carrier: 'UPS', service: 'Next Day Air', amountMinor: 2547n, estDays: 1 },
  { carrier: 'UPS', service: 'Ground Saver', amountMinor: 510n, estDays: 6 },
  { carrier: 'USPS', service: 'Media Mail', amountMinor: 450n, estDays: null },
];
const SLOW: FakeService[] = [
  { carrier: 'USPS', service: 'Ground Slow', amountMinor: 600n, estDays: 9 },
  { carrier: 'UPS', service: 'Freight Slow', amountMinor: 900n, estDays: 12 },
];
const EXPENSIVE: FakeService[] = [
  { carrier: 'UPS', service: 'Freight', amountMinor: 7500n, estDays: 1 },
];

export class FakeCarrierProvider implements CarrierProvider {
  readonly name = 'fake' as const;
  /** Labels bought in this process, by rate. For tests and `findLabelsByRate`. */
  readonly bought = new Map<string, BoughtLabel>();
  readonly voided = new Set<string>();
  /** Every call, for tests that check nothing was bought twice. */
  readonly calls: { method: string; ref: string }[] = [];

  constructor() {
    if (process.env['NODE_ENV'] === 'production') {
      throw new Error('Refusing to boot FakeCarrierProvider in production (NODE_ENV=production)');
    }
  }

  async quote(params: QuoteParams): Promise<CarrierResult<Quote>> {
    const scenario = fakeScenarioOf(params.to.street2);
    this.calls.push({ method: 'quote', ref: scenario });
    if (scenario === 'address_invalid') return { status: 'refused', code: 'address_invalid' };
    if (scenario === 'no_rates') return { status: 'refused', code: 'no_rate' };
    const shipmentRef = `fake_shp.${scenario}.${randomUUID().replace(/-/g, '')}`;
    const all = scenario === 'too_expensive' ? EXPENSIVE : scenario === 'slow' ? SLOW : NORMAL;
    // Like Shippo: a return label is offered by USPS only (SH-T75).
    const services = params.isReturn ? all.filter((s) => RETURN_CARRIERS.has(s.carrier)) : all;
    if (services.length === 0) return { status: 'refused', code: 'no_rate' };
    const rates: CarrierRate[] = services.map((s, i) => ({
      rateRef: `fake_rate.${scenario}.${s.carrier}.${hash(`${shipmentRef}:${i}`)}`,
      carrier: s.carrier,
      service: s.service,
      amountMinor: s.amountMinor,
      estDays: s.estDays,
    }));
    return { status: 'ok', value: { shipmentRef, rates } };
  }

  private labelFor(rateRef: string, labelId: string | null): BoughtLabel {
    const transactionRef = `fake_tx.${scenarioOfRef(rateRef)}.${hash(rateRef)}`;
    return {
      transactionRef,
      rateRef,
      trackingNo: `FAKE${BigInt(`0x${hash(rateRef).slice(0, 12)}`)
        .toString()
        .padStart(15, '0')}`,
      trackingUrl: null,
      fileUrl: `fake://label/${transactionRef}`,
      labelId,
    };
  }

  async buyLabel(params: BuyParams): Promise<CarrierResult<BoughtLabel>> {
    const scenario = scenarioOfRef(params.rateRef);
    this.calls.push({ method: 'buyLabel', ref: params.rateRef });
    if (!params.rateRef.startsWith('fake_rate.')) return { status: 'refused', code: 'not_found' };
    if (scenario === 'buy_refused') return { status: 'refused', code: 'purchase_refused' };
    if (scenario === 'carrier_account' && params.rateRef.split('.')[2] === 'UPS') {
      return { status: 'refused', code: 'carrier_account', detail: 'ups_registration_error' };
    }
    if (scenario === 'buy_unknown_not_bought') return { status: 'unknown', reason: 'timeout' };
    const label = this.labelFor(params.rateRef, params.labelId);
    this.bought.set(params.rateRef, label);
    if (scenario === 'buy_unknown_bought') return { status: 'unknown', reason: 'timeout' };
    return { status: 'ok', value: label };
  }

  async findLabelsByRate(rateRef: string): Promise<CarrierResult<BoughtLabel[]>> {
    this.calls.push({ method: 'findLabelsByRate', ref: rateRef });
    const known = this.bought.get(rateRef);
    if (known) return { status: 'ok', value: [known] };
    // Another process bought it: only this scenario is known to exist without memory.
    if (scenarioOfRef(rateRef) === 'buy_unknown_bought') {
      return { status: 'ok', value: [this.labelFor(rateRef, null)] };
    }
    return { status: 'ok', value: [] };
  }

  async voidLabel(transactionRef: string): Promise<CarrierResult<VoidAnswer>> {
    this.calls.push({ method: 'voidLabel', ref: transactionRef });
    if (!transactionRef.startsWith('fake_tx.')) return { status: 'refused', code: 'not_found' };
    if (this.voided.has(transactionRef)) return { status: 'refused', code: 'void_refused' };
    this.voided.add(transactionRef);
    const voidRef = `fake_void.${scenarioOfRef(transactionRef)}.${hash(transactionRef)}`;
    return { status: 'ok', value: { voidRef, state: 'pending' } };
  }

  async voidStatus(voidRef: string): Promise<CarrierResult<VoidAnswer>> {
    this.calls.push({ method: 'voidStatus', ref: voidRef });
    if (!voidRef.startsWith('fake_void.')) return { status: 'refused', code: 'not_found' };
    const refused = scenarioOfRef(voidRef) === 'void_refused';
    return { status: 'ok', value: { voidRef, state: refused ? 'refused' : 'voided' } };
  }

  async downloadFile(fileUrl: string): Promise<CarrierResult<LabelFile>> {
    this.calls.push({ method: 'downloadFile', ref: fileUrl });
    if (!fileUrl.startsWith('fake://label/')) return { status: 'refused', code: 'not_found' };
    return { status: 'ok', value: { bytes: FAKE_PDF, contentType: 'application/pdf' } };
  }

  parseTrackingEvent(
    rawBody: string,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ): CarrierResult<ParsedTrackingEvent> {
    return new ShippoCarrierProvider({ apiKey: 'shippo_test_fake' }).parseTrackingEvent(
      rawBody,
      headers,
    );
  }

  async getTracking(
    carrier: string,
    trackingNo: string,
  ): Promise<CarrierResult<ParsedTrackingEvent[]>> {
    this.calls.push({ method: 'getTracking', ref: `${carrier}:${trackingNo}` });
    const upper = trackingNo.toUpperCase();
    let status: TrackingStatus = 'PRE_TRANSIT';
    for (const candidate of [
      'DELIVERED',
      'RETURNED',
      'FAILURE',
      'TRANSIT',
      'PRE_TRANSIT',
      'UNKNOWN',
    ] as const) {
      if (upper.includes(candidate)) {
        status = trackingStatusSchema.parse(candidate);
        break;
      }
    }
    const eventAt = new Date('2026-12-18T12:00:00.000Z').toISOString();
    return {
      status: 'ok',
      value: [
        {
          eventRef: `fake_chk.${hash(`${trackingNo}:${status}`)}`,
          trackingNo,
          status,
          substatus: null,
          eventAt,
          place: { city: 'San Francisco', state: 'CA', country: 'US' },
          isTest: true,
        },
      ],
    };
  }
}

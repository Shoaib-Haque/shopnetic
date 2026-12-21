import type { ParsedTrackingEvent } from '@shopnetic/contracts';

/**
 * Carrier service behind one interface (plan/50 SH-T22, SH-T32 to SH-T34, SH-T59). Every call
 * returns a result instead of throwing: `ok`, `refused` (the provider answered no; nothing was
 * bought or changed) or `unknown` (timeout, 5xx, network error, unreadable answer: the outcome is
 * not known).
 */
export type CarrierProviderName = 'fake' | 'shippo';

/** Why the provider said no. One code per failure mode (plan/50 SH4a step 5 maps them to errors). */
export type CarrierRefusal =
  /** The address of the buyer was checked and not found. */
  | 'address_invalid'
  /** No carrier offered a rate for this box and address. */
  | 'no_rate'
  /** The provider refused the purchase (sender data, rate gone). */
  | 'purchase_refused'
  /**
   * The carrier account refused the rate, e.g. UPS is not activated (probe 2026-12-17). The next
   * choice without that carrier is tried (SH-T42a).
   */
  | 'carrier_account'
  /** The provider does not know the id (rate, label, void request). */
  | 'not_found'
  /** The label can no longer be voided (already voided, or too old). */
  | 'void_refused'
  /** Webhook or tracking payload is malformed. */
  | 'invalid_payload'
  /** The key was not accepted. */
  | 'auth';

export type CarrierResult<T> =
  | { status: 'ok'; value: T }
  | { status: 'refused'; code: CarrierRefusal; detail?: string }
  | { status: 'unknown'; reason: string };

/** US address only in this phase. `email` is only ever Shopnetic's support email (SH-T34). */
export interface CarrierAddress {
  name: string;
  company?: string | null;
  street1: string;
  street2?: string | null;
  city: string;
  state: string;
  zip: string;
  country: 'US';
  phone?: string | null;
  email?: string | null;
}

/** Weight in g and size in mm, whole numbers (SH-T33, SH-T41). */
export interface BoxSize {
  weightG: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
}

export interface CarrierRate {
  rateRef: string;
  carrier: string;
  service: string;
  /** Cents, USD only. */
  amountMinor: bigint;
  /** Estimated days in transit; `null` when the carrier gives none. */
  estDays: number | null;
}

export interface QuoteParams {
  from: CarrierAddress;
  to: CarrierAddress;
  box: BoxSize;
  /**
   * A pay-on-use return label (plan/50 SH-T75). Still written in the outbound direction (from = the
   * seller's warehouse, to = the buyer); the provider turns it round. Only USPS rates are offered:
   * UPS return services are not on the account (probe 2026-12-21).
   */
  isReturn?: boolean;
}

export interface Quote {
  shipmentRef: string;
  rates: CarrierRate[];
}

export interface BuyParams {
  rateRef: string;
  /** Our label id; the only metadata sent (SH-T34). */
  labelId: string;
}

export interface BoughtLabel {
  transactionRef: string;
  rateRef: string;
  trackingNo: string;
  trackingUrl: string | null;
  fileUrl: string;
  /** Our label id as sent in the metadata, when the provider gives it back. */
  labelId: string | null;
}

export type VoidState = 'pending' | 'voided' | 'refused';

export interface VoidAnswer {
  voidRef: string;
  state: VoidState;
}

export interface LabelFile {
  bytes: Uint8Array;
  contentType: string;
}

export interface CarrierProvider {
  readonly name: CarrierProviderName;
  /** Rates for one box. The buyer's address is checked in the same call. */
  quote(params: QuoteParams): Promise<CarrierResult<Quote>>;
  /** Buys the label of a rate. Buying the same rate twice buys TWO labels (probe, 2026-12-17). */
  buyLabel(params: BuyParams): Promise<CarrierResult<BoughtLabel>>;
  /** Every label bought with this rate (SH-T39); empty when none. */
  findLabelsByRate(rateRef: string): Promise<CarrierResult<BoughtLabel[]>>;
  voidLabel(transactionRef: string): Promise<CarrierResult<VoidAnswer>>;
  voidStatus(voidRef: string): Promise<CarrierResult<VoidAnswer>>;
  downloadFile(fileUrl: string): Promise<CarrierResult<LabelFile>>;
  /** Parses a raw webhook body into a normalized tracking event (SH-T59). */
  parseTrackingEvent(
    rawBody: string,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ): CarrierResult<ParsedTrackingEvent>;
  /** Fetches current tracking history for a carrier tracking number (SH-T59, SH-T64). */
  getTracking(carrier: string, trackingNo: string): Promise<CarrierResult<ParsedTrackingEvent[]>>;
}

import type { AddressView } from '@shopnetic/contracts';
import { z } from 'zod';

/** Where a parcel ships from (a seller warehouse, US). */
export interface TaxShipFrom {
  line1: string;
  line2: string | null;
  city: string;
  state: string | null;
  postalCode: string;
  country: string;
}

/** One cart line as taxed: the amount after discounts (plan/34 T8), whole line, not per unit. */
export interface TaxLineInput {
  /** Checkout line id; Stripe's line `reference`. */
  ref: string;
  amountMinor: bigint;
  qty: number;
  taxCode: string;
}

/** One parcel (one seller): its lines and its shipping after discounts (plan/33 TX-T7). */
export interface TaxParcelInput {
  /** Seller id; one calculation per parcel. */
  key: string;
  lines: TaxLineInput[];
  shippingMinor: bigint;
  shipFrom: TaxShipFrom | null;
}

export interface TaxQuoteInput {
  address: AddressView;
  exempt: boolean;
  parcels: TaxParcelInput[];
}

/** What a provider returns for one parcel. */
export interface ProviderParcelTax {
  taxMinor: bigint;
  shippingTaxMinor: bigint;
  /** Tax per line ref, items only (no shipping tax). Empty for the fake provider. */
  lineTaxMinor: Map<string, bigint>;
  /** Stripe calculation id (`taxcalc_…`); null for the fake provider. */
  calculationRef: string | null;
  expiresAt: Date | null;
}

export interface ParcelTaxQuote extends ProviderParcelTax {
  key: string;
  hash: string;
}

export interface TaxProvider {
  readonly name: 'fake' | 'stripe_tax';
  quoteParcel(
    input: TaxQuoteInput,
    parcel: TaxParcelInput,
    hash: string,
  ): Promise<ProviderParcelTax>;
}

/** `checkout_session.tax_quote` (plan/33 TX-T8). Amounts are decimal strings (bigint). */
const minorString = z.string().regex(/^\d+$/);
export const storedParcelTaxSchema = z.object({
  hash: z.string().min(1),
  calculationRef: z.string().min(1),
  expiresAt: z.string().datetime().nullable(),
  taxMinor: minorString,
  shippingTaxMinor: minorString,
  lineTax: z.record(z.string(), minorString),
});
export const storedTaxQuoteSchema = z.object({
  v: z.literal(1),
  parcels: z.record(z.string(), storedParcelTaxSchema),
});
export type StoredTaxQuote = z.infer<typeof storedTaxQuoteSchema>;

/** Reads the stored cache; anything unreadable counts as no cache. */
export function parseStoredTaxQuote(raw: unknown): StoredTaxQuote | null {
  const parsed = storedTaxQuoteSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

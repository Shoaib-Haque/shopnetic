import { SHIPPING_TAX_CODE } from '@shopnetic/contracts';
import { classifyStripeTaxError, type StripeClient } from '@shopnetic/payments';
import type Stripe from 'stripe';
import type {
  ProviderParcelTax,
  TaxParcelInput,
  TaxProvider,
  TaxQuoteInput,
  TaxShipFrom,
} from './tax.types.js';

/** A tax call failed. `address`: the buyer must fix the address; otherwise tax is unavailable. */
export class TaxProviderError extends Error {
  constructor(
    readonly kind: 'address' | 'unavailable',
    message: string,
  ) {
    super(message);
    this.name = 'TaxProviderError';
  }
}

/** Half-up split of `tax` in the share `part / base` (same rounding as the ledger's `splitTax`). */
function shareHalfUp(tax: bigint, part: bigint, base: bigint): bigint {
  if (base === 0n) return 0n;
  return (2n * tax * part + base) / (2n * base);
}

/**
 * Dev and test provider (plan/33 TX-T6): a fixed rate on lines + shipping, half-up, as before
 * TX2. An exempt buyer pays 0. No calculation id, so nothing is cached or recorded.
 */
export class FakeTaxProvider implements TaxProvider {
  readonly name = 'fake' as const;

  constructor(private readonly rateBps: number) {}

  quoteParcel(input: TaxQuoteInput, parcel: TaxParcelInput): Promise<ProviderParcelTax> {
    const itemsMinor = parcel.lines.reduce((acc, l) => acc + l.amountMinor, 0n);
    const base = itemsMinor + parcel.shippingMinor;
    const taxMinor =
      input.exempt || base <= 0n ? 0n : (base * BigInt(this.rateBps) + 5000n) / 10000n;
    const itemsTaxMinor = shareHalfUp(taxMinor, itemsMinor, base);
    return Promise.resolve({
      taxMinor,
      shippingTaxMinor: taxMinor - itemsTaxMinor,
      lineTaxMinor: new Map(),
      calculationRef: null,
      expiresAt: null,
    });
  }
}

/** Stripe answers in 0.4 s on review (plan/33 section 3.1.1, check 13); 5 s is the limit (TX-T10). */
export const STRIPE_TAX_TIMEOUT_MS = 5_000;

type StripeTax = NonNullable<StripeClient['tax']>;

function stripeAddress(a: {
  line1: string;
  line2: string | null;
  city: string;
  state: string | null;
  postalCode: string;
  country: string;
}): Stripe.Tax.CalculationCreateParams.CustomerDetails.Address {
  return {
    line1: a.line1,
    ...(a.line2 ? { line2: a.line2 } : {}),
    city: a.city,
    ...(a.state ? { state: a.state } : {}),
    postal_code: a.postalCode,
    country: a.country,
  };
}

/**
 * Stripe Tax (plan/33 TX-T7): one calculation per parcel, amounts exclusive of tax, shipping in
 * the same calculation (it may be taxed only in the share of taxable items, probe check 7).
 * One retry on a network error or 5xx (with a new idempotency key: Stripe keeps a 5xx result for
 * the old one), then unavailable.
 */
export class StripeTaxProvider implements TaxProvider {
  readonly name = 'stripe_tax' as const;

  constructor(private readonly tax: StripeTax) {}

  async quoteParcel(
    input: TaxQuoteInput,
    parcel: TaxParcelInput,
    hash: string,
  ): Promise<ProviderParcelTax> {
    const params = this.params(input, parcel);
    let calc: Stripe.Tax.Calculation | null = null;
    for (let attempt = 0; attempt < 2 && calc === null; attempt++) {
      try {
        calc = await this.tax.calculations.create(params, {
          idempotencyKey: `tax-calc:${hash}${attempt === 0 ? '' : `:r${attempt}`}`,
          timeout: STRIPE_TAX_TIMEOUT_MS,
          maxNetworkRetries: 0,
        });
      } catch (err) {
        const kind = classifyStripeTaxError(err);
        const detail = err instanceof Error ? err.message : String(err);
        if (kind === 'address') throw new TaxProviderError('address', detail);
        if (kind === 'other' || attempt === 1) throw new TaxProviderError('unavailable', detail);
      }
    }
    if (calc === null || calc.id === null) {
      throw new TaxProviderError('unavailable', 'Stripe returned a calculation without an id');
    }
    const lines =
      calc.line_items && !calc.line_items.has_more
        ? calc.line_items.data
        : await this.tax.calculations.listLineItems(calc.id).catch((err: unknown) => {
            throw new TaxProviderError(
              'unavailable',
              err instanceof Error ? err.message : String(err),
            );
          });
    const lineTaxMinor = new Map<string, bigint>();
    for (const li of lines) {
      lineTaxMinor.set(li.reference, BigInt(li.amount_tax));
    }
    const shippingTaxMinor = BigInt(calc.shipping_cost?.amount_tax ?? 0);
    const taxMinor = BigInt(calc.tax_amount_exclusive);
    return {
      taxMinor,
      shippingTaxMinor,
      lineTaxMinor,
      calculationRef: calc.id,
      expiresAt: calc.expires_at ? new Date(calc.expires_at * 1000) : null,
    };
  }

  private params(input: TaxQuoteInput, parcel: TaxParcelInput): Stripe.Tax.CalculationCreateParams {
    const shipFrom: TaxShipFrom | null = parcel.shipFrom;
    return {
      currency: 'usd',
      line_items: parcel.lines.map((l) => ({
        amount: Number(l.amountMinor),
        quantity: l.qty,
        reference: l.ref,
        tax_code: l.taxCode,
        tax_behavior: 'exclusive',
      })),
      customer_details: {
        address: stripeAddress({ ...input.address, line2: input.address.line2 }),
        address_source: 'shipping',
        ...(input.exempt ? { taxability_override: 'customer_exempt' as const } : {}),
      },
      shipping_cost: {
        amount: Number(parcel.shippingMinor),
        tax_code: SHIPPING_TAX_CODE,
        tax_behavior: 'exclusive',
      },
      ...(shipFrom ? { ship_from_details: { address: stripeAddress(shipFrom) } } : {}),
      expand: ['line_items'],
    };
  }
}

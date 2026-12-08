import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { StripeClient } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { TAX_STRIPE_CLIENT } from './tax-codes.service.js';
import { FakeTaxProvider, StripeTaxProvider, TaxProviderError } from './tax-providers.js';
import type {
  ParcelTaxQuote,
  StoredTaxQuote,
  TaxParcelInput,
  TaxProvider,
  TaxQuoteInput,
} from './tax.types.js';

/** Placement asks Stripe again when the stored calculation ends within this time (TX-T8). */
export const PLACEMENT_MIN_REMAINING_MS = 24 * 60 * 60 * 1000;

export interface TaxQuoteOptions {
  /** The session's `tax_quote` (parsed). */
  cached?: StoredTaxQuote | null;
  /** A cached calculation must stay valid at least this long to be reused (default 0). */
  minRemainingMs?: number;
  now?: Date;
}

export interface TaxQuoteResult {
  /** Same order as the input parcels. */
  parcels: ParcelTaxQuote[];
  totalMinor: bigint;
  /** What to save as `checkout_session.tax_quote`; null when the provider has nothing to cache. */
  stored: StoredTaxQuote | null;
}

/** Hash of everything that changes a parcel's tax (TX-T8); the provider name is part of it. */
export function parcelTaxHash(
  provider: string,
  input: TaxQuoteInput,
  parcel: TaxParcelInput,
): string {
  const a = input.address;
  const payload = {
    provider,
    to: [a.line1, a.line2 ?? '', a.city, a.state, a.postalCode, a.country],
    exempt: input.exempt,
    from: parcel.shipFrom,
    shipping: parcel.shippingMinor.toString(),
    lines: [...parcel.lines]
      .sort((x, y) => (x.ref < y.ref ? -1 : x.ref > y.ref ? 1 : 0))
      .map((l) => [l.ref, l.amountMinor.toString(), l.qty, l.taxCode]),
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/**
 * Sales tax per parcel (plan/33 TX-T6–T10). `TAX_PROVIDER=fake` keeps the fixed rate for dev and
 * tests; `stripe_tax` asks Stripe, one calculation per parcel, in parallel, reusing the session's
 * stored calculation when nothing changed. Never call it inside a database transaction.
 */
@Injectable()
export class TaxService {
  private readonly logger = new Logger(TaxService.name);
  private readonly provider: TaxProvider | null;

  constructor(
    @Optional() @Inject(API_ENV) env?: ApiEnv,
    @Optional() @Inject(TAX_STRIPE_CLIENT) stripe?: StripeClient | null,
  ) {
    if (env?.TAX_PROVIDER === 'stripe_tax') {
      const tax = stripe?.tax;
      if (tax) {
        this.provider = new StripeTaxProvider(tax);
      } else {
        // Never fall back to a guessed amount (TX-D3): every quote fails until a key is set.
        this.logger.error('TAX_PROVIDER=stripe_tax but STRIPE_SECRET_KEY is not set');
        this.provider = null;
      }
    } else {
      this.provider = new FakeTaxProvider(env?.TAX_FAKE_RATE_BPS ?? 825);
    }
  }

  get providerName(): 'fake' | 'stripe_tax' | 'none' {
    return this.provider?.name ?? 'none';
  }

  /**
   * Throws `TAX_UNAVAILABLE` (503) or `TAX_ADDRESS_INVALID` (422); nothing is guessed.
   */
  async quote(input: TaxQuoteInput, options: TaxQuoteOptions = {}): Promise<TaxQuoteResult> {
    const provider = this.provider;
    if (!provider) {
      throw new AppError('TAX_UNAVAILABLE', 503, { detail: 'Tax provider is not configured' });
    }
    const now = options.now ?? new Date();
    const minRemainingMs = options.minRemainingMs ?? 0;
    const cachedParcels = options.cached?.parcels ?? {};

    let parcels: ParcelTaxQuote[];
    try {
      parcels = await Promise.all(
        input.parcels.map(async (parcel): Promise<ParcelTaxQuote> => {
          const hash = parcelTaxHash(provider.name, input, parcel);
          const hit = cachedParcels[parcel.key];
          if (
            hit &&
            hit.hash === hash &&
            (hit.expiresAt === null ||
              new Date(hit.expiresAt).getTime() - now.getTime() > minRemainingMs)
          ) {
            return {
              key: parcel.key,
              hash,
              taxMinor: BigInt(hit.taxMinor),
              shippingTaxMinor: BigInt(hit.shippingTaxMinor),
              lineTaxMinor: new Map(Object.entries(hit.lineTax).map(([k, v]) => [k, BigInt(v)])),
              calculationRef: hit.calculationRef,
              expiresAt: hit.expiresAt ? new Date(hit.expiresAt) : null,
            };
          }
          const quoted = await provider.quoteParcel(input, parcel, hash);
          return { key: parcel.key, hash, ...quoted };
        }),
      );
    } catch (err) {
      if (err instanceof TaxProviderError) {
        this.logger.warn(`Tax quote failed (${err.kind}): ${err.message}`);
        if (err.kind === 'address') {
          throw new AppError('TAX_ADDRESS_INVALID', 422, {
            detail: 'Tax could not be worked out for this shipping address',
          });
        }
        throw new AppError('TAX_UNAVAILABLE', 503, { detail: 'Tax could not be calculated' });
      }
      throw err;
    }

    const storedParcels: StoredTaxQuote['parcels'] = {};
    for (const p of parcels) {
      if (p.calculationRef === null) continue;
      storedParcels[p.key] = {
        hash: p.hash,
        calculationRef: p.calculationRef,
        expiresAt: p.expiresAt?.toISOString() ?? null,
        taxMinor: p.taxMinor.toString(),
        shippingTaxMinor: p.shippingTaxMinor.toString(),
        lineTax: Object.fromEntries([...p.lineTaxMinor].map(([k, v]) => [k, v.toString()])),
      };
    }
    return {
      parcels,
      totalMinor: parcels.reduce((acc, p) => acc + p.taxMinor, 0n),
      stored: Object.keys(storedParcels).length > 0 ? { v: 1, parcels: storedParcels } : null,
    };
  }
}

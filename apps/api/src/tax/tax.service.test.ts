import Stripe from 'stripe';
import type { AddressView } from '@shopnetic/contracts';
import type { StripeClient } from '@shopnetic/payments';
import { describe, expect, it, vi } from 'vitest';
import type { ApiEnv } from '../config/env.js';
import { AppError } from '../common/app-error.js';
import { PLACEMENT_MIN_REMAINING_MS, TaxService, parcelTaxHash } from './tax.service.js';
import type { TaxParcelInput, TaxQuoteInput } from './tax.types.js';

const address: AddressView = {
  id: '01a21092-0000-7000-8000-000000000001',
  accountId: '01a21092-0000-7000-8000-000000000002',
  fullName: 'Test Buyer',
  line1: '100 Congress Ave',
  line2: null,
  city: 'Austin',
  state: 'TX',
  postalCode: '78701',
  phone: null,
  country: 'US',
  isDefault: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

function parcel(key: string, lines: [string, number][], shipping: number): TaxParcelInput {
  return {
    key,
    lines: lines.map(([ref, amount]) => ({
      ref,
      amountMinor: BigInt(amount),
      qty: 1,
      taxCode: 'txcd_99999999',
    })),
    shippingMinor: BigInt(shipping),
    shipFrom: null,
  };
}

function input(parcels: TaxParcelInput[], exempt = false): TaxQuoteInput {
  return { address, exempt, parcels };
}

const fakeEnv = { TAX_PROVIDER: 'fake', TAX_FAKE_RATE_BPS: 825 } as const satisfies Partial<ApiEnv>;

describe('TaxService with the fake provider', () => {
  const service = new TaxService(fakeEnv as ApiEnv);

  it('quotes 825 bps half-up on lines + shipping, per parcel', async () => {
    const res = await service.quote(
      input([
        parcel(
          'a',
          [
            ['l1', 5000],
            ['l2', 3000],
          ],
          2000,
        ),
        parcel('b', [['l3', 2000]], 399),
        parcel('c', [['l4', 0]], 0),
      ]),
    );
    expect(res.parcels.map((p) => p.taxMinor)).toEqual([825n, 198n, 0n]);
    expect(res.totalMinor).toBe(1023n);
    // Items share of 825 on 8000/10000 = 660 -> shipping 165.
    expect(res.parcels[0]?.shippingTaxMinor).toBe(165n);
    expect(res.stored).toBeNull();
  });

  it('charges an exempt buyer nothing', async () => {
    const res = await service.quote(input([parcel('a', [['l1', 5000]], 599)], true));
    expect(res.totalMinor).toBe(0n);
  });
});

function calculation(over: Partial<Stripe.Tax.Calculation> = {}): Stripe.Tax.Calculation {
  return {
    id: 'taxcalc_1',
    object: 'tax.calculation',
    amount_total: 0,
    currency: 'usd',
    customer: null,
    customer_details: {} as Stripe.Tax.Calculation.CustomerDetails,
    expires_at: Math.floor(Date.parse('2027-03-01T00:00:00Z') / 1000),
    livemode: false,
    shipping_cost: {
      amount: 599,
      amount_tax: 49,
      tax_behavior: 'exclusive',
      tax_code: 'txcd_92010001',
    },
    ship_from_details: null,
    tax_amount_exclusive: 462,
    tax_amount_inclusive: 0,
    tax_breakdown: [],
    tax_date: 0,
    line_items: {
      object: 'list',
      data: [{ reference: 'l1', amount_tax: 413 } as Stripe.Tax.CalculationLineItem],
      has_more: false,
      url: '',
    },
    ...over,
  } as Stripe.Tax.Calculation;
}

function stripeEnv(): ApiEnv {
  return { TAX_PROVIDER: 'stripe_tax', TAX_FAKE_RATE_BPS: 825 } as ApiEnv;
}

function stripeWith(create: ReturnType<typeof vi.fn>): StripeClient {
  return {
    customers: { create: vi.fn() },
    paymentMethods: { attach: vi.fn(), detach: vi.fn() },
    paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
    refunds: { create: vi.fn() },
    tax: {
      settings: { retrieve: vi.fn(), update: vi.fn() },
      registrations: { list: vi.fn(), create: vi.fn() },
      calculations: { create, listLineItems: vi.fn() },
      transactions: {
        createFromCalculation: vi.fn(),
        createReversal: vi.fn(),
        retrieve: vi.fn(),
        listLineItems: vi.fn(),
      },
      codes: { retrieve: vi.fn(), list: vi.fn() },
    },
  };
}

describe('TaxService with Stripe Tax', () => {
  it('maps a calculation per parcel and returns a cache entry', async () => {
    const create = vi.fn().mockResolvedValue(calculation());
    const service = new TaxService(stripeEnv(), stripeWith(create));
    const res = await service.quote(input([parcel('seller-a', [['l1', 5000]], 599)]));
    expect(res.totalMinor).toBe(462n);
    expect(res.parcels[0]).toMatchObject({
      calculationRef: 'taxcalc_1',
      shippingTaxMinor: 49n,
    });
    expect(res.parcels[0]?.lineTaxMinor.get('l1')).toBe(413n);
    expect(res.stored?.parcels['seller-a']?.calculationRef).toBe('taxcalc_1');
    const [params, opts] = create.mock.calls[0] as [
      Stripe.Tax.CalculationCreateParams,
      Stripe.RequestOptions,
    ];
    expect(params.line_items[0]).toMatchObject({
      amount: 5000,
      reference: 'l1',
      tax_behavior: 'exclusive',
    });
    expect(params.shipping_cost).toMatchObject({ amount: 599, tax_code: 'txcd_92010001' });
    expect(params.customer_details?.address_source).toBe('shipping');
    expect(opts).toMatchObject({ timeout: 5000, maxNetworkRetries: 0 });
  });

  it('sends customer_exempt for an exempt buyer', async () => {
    const create = vi.fn().mockResolvedValue(calculation({ tax_amount_exclusive: 0 }));
    const service = new TaxService(stripeEnv(), stripeWith(create));
    await service.quote(input([parcel('a', [['l1', 5000]], 599)], true));
    const [params] = create.mock.calls[0] as [Stripe.Tax.CalculationCreateParams];
    expect(params.customer_details?.taxability_override).toBe('customer_exempt');
  });

  it('reuses a stored calculation with the same inputs, and re-asks near expiry at placement', async () => {
    const create = vi.fn().mockResolvedValue(calculation());
    const service = new TaxService(stripeEnv(), stripeWith(create));
    const q = input([parcel('a', [['l1', 5000]], 599)]);
    const first = await service.quote(q);
    const again = await service.quote(q, {
      cached: first.stored,
      now: new Date('2026-12-08T00:00:00Z'),
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(again.totalMinor).toBe(462n);

    await service.quote(q, {
      cached: first.stored,
      minRemainingMs: PLACEMENT_MIN_REMAINING_MS,
      now: new Date('2027-02-28T12:00:00Z'),
    });
    expect(create).toHaveBeenCalledTimes(2);

    const changed = input([parcel('a', [['l1', 4000]], 599)]);
    await service.quote(changed, { cached: first.stored });
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('retries once on a network error with a new idempotency key', async () => {
    const create = vi
      .fn()
      .mockRejectedValueOnce(
        new Stripe.errors.StripeConnectionError({ type: 'api_error', message: 'socket' }),
      )
      .mockResolvedValueOnce(calculation());
    const service = new TaxService(stripeEnv(), stripeWith(create));
    const res = await service.quote(input([parcel('a', [['l1', 5000]], 599)]));
    expect(res.totalMinor).toBe(462n);
    const keys = create.mock.calls.map((c) => (c[1] as Stripe.RequestOptions).idempotencyKey);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('gives 503 TAX_UNAVAILABLE after two failures, never a guessed amount', async () => {
    const create = vi
      .fn()
      .mockRejectedValue(new Stripe.errors.StripeAPIError({ type: 'api_error', message: '500' }));
    const service = new TaxService(stripeEnv(), stripeWith(create));
    const err = await service
      .quote(input([parcel('a', [['l1', 5000]], 599)]))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: 'TAX_UNAVAILABLE', status: 503 });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('gives 422 TAX_ADDRESS_INVALID when Stripe cannot place the address', async () => {
    const create = vi.fn().mockRejectedValue(
      new Stripe.errors.StripeInvalidRequestError({
        type: 'invalid_request_error',
        code: 'customer_tax_location_invalid',
        message: 'location',
      }),
    );
    const service = new TaxService(stripeEnv(), stripeWith(create));
    const err = await service
      .quote(input([parcel('a', [['l1', 5000]], 599)]))
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'TAX_ADDRESS_INVALID', status: 422 });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('fails every quote when stripe_tax is set without a key', async () => {
    const service = new TaxService(stripeEnv(), null);
    await expect(service.quote(input([parcel('a', [['l1', 5000]], 599)]))).rejects.toMatchObject({
      code: 'TAX_UNAVAILABLE',
    });
  });
});

describe('parcelTaxHash', () => {
  it('changes with the address, exemption and amounts, not with line order', () => {
    const p = parcel(
      'a',
      [
        ['l1', 5000],
        ['l2', 100],
      ],
      599,
    );
    const base = parcelTaxHash('stripe_tax', input([p]), p);
    const reordered = { ...p, lines: [...p.lines].reverse() };
    expect(parcelTaxHash('stripe_tax', input([reordered]), reordered)).toBe(base);
    expect(parcelTaxHash('stripe_tax', input([p], true), p)).not.toBe(base);
    expect(parcelTaxHash('fake', input([p]), p)).not.toBe(base);
    expect(
      parcelTaxHash(
        'stripe_tax',
        { ...input([p]), address: { ...address, postalCode: '97201' } },
        p,
      ),
    ).not.toBe(base);
  });
});

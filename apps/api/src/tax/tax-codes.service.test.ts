import type Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import type { StripeClient } from '@shopnetic/payments';
import {
  FALLBACK_TAX_CODES,
  TAX_CODES_CACHE_KEY,
  TAX_CODES_TTL_SECONDS,
  TaxCodesService,
  type TaxCodesCache,
} from './tax-codes.service.js';

function stripeWith(list: () => Promise<Stripe.TaxCode[]>): StripeClient {
  const unused = vi.fn();
  return {
    customers: { create: unused },
    paymentMethods: { attach: unused, detach: unused },
    paymentIntents: { create: unused, retrieve: unused, capture: unused, cancel: unused },
    refunds: { create: unused },
    tax: {
      settings: { retrieve: unused, update: unused },
      registrations: { list: unused, create: unused },
      calculations: { create: unused, listLineItems: unused },
      transactions: {
        createFromCalculation: unused,
        createReversal: unused,
        retrieve: unused,
        listLineItems: unused,
      },
      codes: { retrieve: unused, list: vi.fn(list) },
    },
  };
}

function fakeRedis(initial: string | null = null) {
  const store = new Map<string, string>();
  if (initial !== null) store.set(TAX_CODES_CACHE_KEY, initial);
  const set = vi.fn(async (key: string, value: string, _ttl: number) => {
    store.set(key, value);
  });
  const redis: TaxCodesCache = { get: async (key) => store.get(key) ?? null, set };
  return { redis, set };
}

const code = (id: string, name: string): Stripe.TaxCode =>
  ({ id, name, description: `${name} description`, object: 'tax_code' }) as Stripe.TaxCode;

describe('TaxCodesService (plan/33 TX-T4)', () => {
  it('uses the fallback list without a Stripe key', async () => {
    const svc = new TaxCodesService(null);
    expect(await svc.list()).toEqual(FALLBACK_TAX_CODES);
    await expect(svc.assertKnown('txcd_30011000')).resolves.toBeUndefined();
    await expect(svc.assertKnown(null)).resolves.toBeUndefined();
    await expect(svc.assertKnown('txcd_12345678')).rejects.toMatchObject({
      code: 'TAX_CODE_UNKNOWN',
      status: 422,
    });
  });

  it('reads Stripe once, sorts by name, drops bad ids and caches for 24 h', async () => {
    const list = vi.fn(async () => [
      code('txcd_99999999', 'General - Tangible Goods'),
      code('txcd_30011000', 'Clothing & Footwear'),
      code('not_a_code', 'Broken'),
    ]);
    const stripe = stripeWith(list);
    const { redis, set } = fakeRedis();
    const svc = new TaxCodesService(stripe, redis);
    const first = await svc.list();
    expect(first.map((c) => c.id)).toEqual(['txcd_30011000', 'txcd_99999999']);
    expect(set).toHaveBeenCalledWith(
      TAX_CODES_CACHE_KEY,
      JSON.stringify(first),
      TAX_CODES_TTL_SECONDS,
    );
    await svc.list();
    expect(stripe.tax?.codes.list).toHaveBeenCalledTimes(1);
  });

  it('answers 503 when Stripe fails and nothing is cached; names fall back to null', async () => {
    const svc = new TaxCodesService(
      stripeWith(async () => {
        throw new Error('network');
      }),
      fakeRedis().redis,
    );
    await expect(svc.list()).rejects.toMatchObject({ code: 'TAX_CODES_UNAVAILABLE', status: 503 });
    await expect(svc.assertKnown('txcd_99999999')).rejects.toMatchObject({ status: 503 });
    expect(
      await svc.withName({ code: 'txcd_99999999', source: 'default', categoryId: null }),
    ).toEqual({
      code: 'txcd_99999999',
      source: 'default',
      categoryId: null,
      name: null,
    });
  });

  it('ignores a broken cache entry and reads Stripe again', async () => {
    const stripe = stripeWith(async () => [code('txcd_99999999', 'General - Tangible Goods')]);
    const svc = new TaxCodesService(stripe, fakeRedis('{not json').redis);
    expect((await svc.list()).map((c) => c.id)).toEqual(['txcd_99999999']);
  });
});

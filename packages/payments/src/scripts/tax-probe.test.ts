import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import type { StripeClient } from '../provider/stripe-client.js';
import { US_SALES_TAX_STATES } from '../tax/us-sales-tax-states.js';
import { parseTaxProbeArgs, runTaxProbe, SHIPPING_TAX_CODE } from './tax-probe.js';

const FAKE_KEY = 'sk_test_FAKEKEYVALUE123456789';
const CLOTHING = 'txcd_30011000';
const NOW = Date.UTC(2026, 11, 8);

/** Rate in basis points for (state, tax code); exempt buyers and OR pay nothing. */
function rateBps(state: string, code: string): number {
  if (state === 'OR') return 0;
  if (code === CLOTHING && (state === 'NY' || state === 'PA')) return 0;
  return { TX: 825, NY: 888, PA: 600 }[state] ?? 500;
}

function fakeClient(opts: { ready?: boolean; failCalc?: boolean } = {}) {
  const ready = opts.ready ?? true;
  const lineItemsByCalc = new Map<string, Stripe.Tax.CalculationLineItem[]>();
  const calcById = new Map<string, Stripe.Tax.Calculation>();
  const usedRefs = new Set<string>();
  let seq = 0;

  const calcCreate = vi.fn(async (p: Stripe.Tax.CalculationCreateParams) => {
    if (opts.failCalc) {
      throw new Stripe.errors.StripeInvalidRequestError({
        message: 'Stripe Tax is not active',
        type: 'invalid_request_error',
        code: 'stripe_tax_inactive',
      });
    }
    seq += 1;
    const id = `taxcalc_${seq}`;
    const state = String(p.customer_details?.address?.state ?? '');
    const exempt = p.customer_details?.taxability_override === 'customer_exempt';
    const items = p.line_items.map((li, i) => {
      const code = li.tax_code ?? '';
      const t = exempt ? 0 : Math.round((li.amount * rateBps(state, code)) / 10_000);
      return {
        id: `${id}_li_${i}`,
        reference: li.reference ?? '',
        amount: li.amount,
        amount_tax: t,
        tax_code: code,
      } as Stripe.Tax.CalculationLineItem;
    });
    const ship = p.shipping_cost?.amount ?? 0;
    const shipTax = exempt ? 0 : Math.round((ship * rateBps(state, 'ship')) / 10_000);
    const tax = items.reduce((s, li) => s + li.amount_tax, 0) + shipTax;
    lineItemsByCalc.set(id, items);
    const calc = {
      id,
      tax_amount_exclusive: tax,
      amount_total: items.reduce((s, li) => s + li.amount, 0) + ship + tax,
      expires_at: NOW / 1000 + 90 * 86_400,
      shipping_cost: { amount: ship, amount_tax: shipTax },
      tax_breakdown: [
        {
          amount: tax,
          taxability_reason: exempt ? 'customer_exempt' : 'standard_rated',
          tax_rate_details: {
            state,
            country: 'US',
            percentage_decimal: (rateBps(state, 'x') / 100).toFixed(2),
          },
        },
      ],
    } as Stripe.Tax.Calculation;
    calcById.set(id, calc);
    return calc;
  });

  const transactionLines = new Map<string, Stripe.Tax.TransactionLineItem[]>();
  const createFromCalculation = vi.fn(
    async (p: Stripe.Tax.TransactionCreateFromCalculationParams) => {
      if (usedRefs.has(p.reference)) {
        throw new Stripe.errors.StripeInvalidRequestError({
          message: 'reference already used',
          type: 'invalid_request_error',
          code: 'tax_transaction_reference_reused',
        });
      }
      usedRefs.add(p.reference);
      const id = `tax_${p.reference}`;
      transactionLines.set(
        id,
        (lineItemsByCalc.get(p.calculation) ?? []).map(
          (li) =>
            ({
              id: `tli_${li.id}`,
              reference: li.reference,
              amount: li.amount,
              amount_tax: li.amount_tax,
            }) as Stripe.Tax.TransactionLineItem,
        ),
      );
      return {
        id,
        type: 'transaction',
        reference: p.reference,
        shipping_cost: calcById.get(p.calculation)?.shipping_cost,
      } as Stripe.Tax.Transaction;
    },
  );
  const createReversal = vi.fn(
    async (p: Stripe.Tax.TransactionCreateReversalParams) =>
      ({
        id: `tax_${p.reference}`,
        type: 'reversal',
        reference: p.reference,
        reversal: { original_transaction: p.original_transaction },
      }) as Stripe.Tax.Transaction,
  );

  const client: StripeClient = {
    customers: { create: vi.fn() },
    paymentMethods: { attach: vi.fn(), detach: vi.fn() },
    paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
    refunds: { create: vi.fn() },
    tax: {
      settings: {
        retrieve: vi.fn(
          async () =>
            ({
              status: ready ? 'active' : 'pending',
              status_details: {},
              head_office: { address: { state: 'TX', postal_code: '78701', country: 'US' } },
            }) as Stripe.Tax.Settings,
        ),
        update: vi.fn(),
      },
      registrations: {
        list: vi.fn(async () =>
          (ready ? US_SALES_TAX_STATES : []).map(
            (state) =>
              ({
                id: `taxreg_${state}`,
                country: 'US',
                status: 'active',
                country_options: { us: { state, type: 'state_sales_tax' } },
              }) as Stripe.Tax.Registration,
          ),
        ),
        create: vi.fn(),
      },
      calculations: {
        create: calcCreate,
        listLineItems: vi.fn(async (id: string) => lineItemsByCalc.get(id) ?? []),
      },
      transactions: {
        createFromCalculation,
        createReversal,
        retrieve: vi.fn(),
        listLineItems: vi.fn(async (id: string) => transactionLines.get(id) ?? []),
      },
      codes: {
        retrieve: vi.fn(async (id: string) => ({ id, name: `Name of ${id}` }) as Stripe.TaxCode),
        list: vi.fn(),
      },
    },
  };
  return { client, calcCreate, createFromCalculation, createReversal };
}

async function run(argv: string[], client: StripeClient) {
  const lines: string[] = [];
  const code = await runTaxProbe(argv, {
    env: { STRIPE_SECRET_KEY: FAKE_KEY },
    createClient: () => client,
    write: (l) => lines.push(l),
    runId: 'r1',
    now: () => NOW,
  });
  return { code, out: lines.join('\n') };
}

describe('parseTaxProbeArgs', () => {
  it('defaults the clothing code and checks its shape', () => {
    expect(parseTaxProbeArgs([])).toEqual({ ok: true, args: { 'clothing-code': CLOTHING } });
    expect(parseTaxProbeArgs(['--clothing-code=clothes'])).toMatchObject({ ok: false });
    expect(parseTaxProbeArgs(['--x=1'])).toMatchObject({ ok: false });
  });
});

describe('runTaxProbe', () => {
  it('runs every step and reverses with negative amounts', async () => {
    const f = fakeClient();
    const r = await run([], f.client);
    expect(r.code).toBe(0);
    expect(r.out).toContain('1. Tax settings: status=active head_office=TX 78701');
    expect(r.out).toContain(
      `2. US state sales tax registrations: ${US_SALES_TAX_STATES.length}; missing from the list: none`,
    );
    // TX: 4000 + 2x2000 at 8.25 % + 599 shipping at 8.25 % = 330 + 330 + 49
    expect(r.out).toContain('4. TX full address: id=taxcalc_1 tax=709');
    expect(r.out).toContain('5. TX ZIP only: tax=709 same_as_full=yes');
    expect(r.out).toMatch(/6\. OR \(no sales tax\): id=taxcalc_3 tax=0 /);
    expect(r.out).toContain('7. TX exempt buyer: tax=0');
    expect(r.out).toContain(`clothing:5000->0(${CLOTHING})`);
    expect(r.out).toContain(
      '11. Same calculation + reference again (new idempotency key): refused type=invalid_request_error code=tax_transaction_reference_reused',
    );
    expect(r.out).toContain(
      '13. Full reversal: sale=tax_probe-r1-sale-2 reversal=tax_probe-r1-refund-2 type=reversal',
    );
    expect(r.out).not.toContain(FAKE_KEY);

    const first = f.calcCreate.mock.calls[0]?.[0];
    expect(first?.shipping_cost).toEqual({ amount: 599, tax_code: SHIPPING_TAX_CODE });
    expect(first?.ship_from_details?.address.state).toBe('TX');
    expect(first?.line_items.every((li) => li.tax_behavior === 'exclusive')).toBe(true);

    const partial = f.createReversal.mock.calls[0]?.[0];
    expect(partial).toMatchObject({
      mode: 'partial',
      original_transaction: 'tax_probe-r1-sale-1',
      line_items: [{ reference: 'line-1', amount: -4000, amount_tax: -330 }],
    });
    expect(f.createReversal.mock.calls[1]?.[0]).toMatchObject({ mode: 'full' });
  });

  it('stops with 2 when Stripe Tax is not set up', async () => {
    const f = fakeClient({ ready: false });
    const r = await run([], f.client);
    expect(r.code).toBe(2);
    expect(r.out).toContain('Run stripe:tax-setup first');
    expect(f.calcCreate).not.toHaveBeenCalled();
  });

  it('reports a Stripe error with the step number', async () => {
    const r = await run([], fakeClient({ failCalc: true }).client);
    expect(r.code).toBe(1);
    expect(r.out).toContain('Step 4 failed: type=invalid_request_error code=stripe_tax_inactive');
  });
});

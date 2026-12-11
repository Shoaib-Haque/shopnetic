import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import type { StripeClient } from '../provider/stripe-client.js';
import { runReturnProbe } from './return-probe.js';

const FAKE_TEST_KEY = 'sk_test_FAKEKEYVALUE123456789';

function fakeClient() {
  let captured = 0;
  let refunded = 0;
  let refSeq = 0;
  const refunds = new Map<string, Stripe.Refund>();
  const txLines = new Map<string, Stripe.Tax.TransactionLineItem[]>();
  const txMap = new Map<string, Stripe.Tax.Transaction>();

  const client: StripeClient = {
    customers: { create: vi.fn() },
    paymentMethods: { attach: vi.fn(), detach: vi.fn() },
    paymentIntents: {
      create: vi.fn(async (p) => {
        captured = p.amount;
        return {
          id: 'pi_test_1',
          amount: p.amount,
          status: 'requires_capture',
        } as Stripe.PaymentIntent;
      }),
      retrieve: vi.fn(),
      capture: vi.fn(async (id) => {
        return {
          id,
          amount: captured,
          amount_received: captured,
          status: 'succeeded',
        } as Stripe.PaymentIntent;
      }),
      cancel: vi.fn(),
    },
    refunds: {
      create: vi.fn(async (p) => {
        const amt = p.amount ?? 0;
        if (refunded + amt > captured) {
          throw new Stripe.errors.StripeInvalidRequestError({
            message: 'Refund amount exceeds available amount',
            type: 'invalid_request_error',
            code: 'charge_already_refunded',
          });
        }
        refunded += amt;
        refSeq += 1;
        const r = { id: `re_test_${refSeq}`, amount: amt, status: 'succeeded' } as Stripe.Refund;
        refunds.set(r.id, r);
        return r;
      }),
      retrieve: vi.fn(async (id) => refunds.get(id)!),
    },
    tax: {
      settings: { retrieve: vi.fn(), update: vi.fn() },
      registrations: { list: vi.fn(), create: vi.fn() },
      calculations: {
        create: vi.fn(async () => ({ id: 'taxcalc_rt_1' }) as Stripe.Tax.Calculation),
        listLineItems: vi.fn(async () => []),
      },
      transactions: {
        createFromCalculation: vi.fn(async (p) => {
          const tx = {
            id: `tax_${p.reference}`,
            type: 'transaction',
            reference: p.reference,
            shipping_cost: { amount: 499, amount_tax: 41 },
          } as Stripe.Tax.Transaction;
          txMap.set(tx.id, tx);
          txLines.set(tx.id, [
            {
              id: 'tli_1',
              reference: 'line-tee-qty2',
              amount: 2000,
              amount_tax: 165,
              quantity: 2,
            } as Stripe.Tax.TransactionLineItem,
            {
              id: 'tli_2',
              reference: 'line-mug-qty1',
              amount: 1000,
              amount_tax: 83,
              quantity: 1,
            } as Stripe.Tax.TransactionLineItem,
          ]);
          return tx;
        }),
        createReversal: vi.fn(async (p: Stripe.Tax.TransactionCreateReversalParams) => {
          const rev = {
            id: `tax_${p.reference}`,
            type: 'reversal',
            reference: p.reference,
          } as Stripe.Tax.Transaction;
          txMap.set(rev.id, rev);
          txLines.set(
            rev.id,
            (p.line_items ?? []).map(
              (li, i) =>
                ({
                  id: `tli_rev_${i}`,
                  reference: li.reference ?? '',
                  amount: li.amount,
                  amount_tax: li.amount_tax,
                  quantity: li.quantity ?? 1,
                }) as Stripe.Tax.TransactionLineItem,
            ),
          );
          return rev;
        }),
        retrieve: vi.fn(async (id) => txMap.get(id)!),
        listLineItems: vi.fn(async (id) => txLines.get(id) ?? []),
      },
      codes: { retrieve: vi.fn(), list: vi.fn() },
    },
  };
  return client;
}

describe('runReturnProbe', () => {
  it('refuses when STRIPE_SECRET_KEY is missing or live', async () => {
    const linesMissing: string[] = [];
    const codeMissing = await runReturnProbe({
      env: {},
      createClient: () => fakeClient(),
      write: (l) => linesMissing.push(l),
      runId: 'r1',
    });
    expect(codeMissing).toBe(1);
    expect(linesMissing[0]).toContain('STRIPE_SECRET_KEY is required');

    const linesLive: string[] = [];
    const codeLive = await runReturnProbe({
      env: { STRIPE_SECRET_KEY: 'sk_live_SECRET123' },
      createClient: () => fakeClient(),
      write: (l) => linesLive.push(l),
      runId: 'r2',
    });
    expect(codeLive).toBe(1);
    expect(linesLive[0]).toContain('Live Stripe keys');
    expect(linesLive.join('\n')).not.toContain('sk_live_SECRET123');
  });

  it('runs all 7 probe steps and prints the summary with a mocked provider', async () => {
    const lines: string[] = [];
    let tick = 1000;
    const code = await runReturnProbe({
      env: { STRIPE_SECRET_KEY: FAKE_TEST_KEY },
      createClient: () => fakeClient(),
      write: (l) => lines.push(l),
      runId: 'abc123',
      now: () => (tick += 10),
    });

    expect(code).toBe(0);
    const out = lines.join('\n');
    expect(out).not.toContain(FAKE_TEST_KEY);
    expect(out).toContain('1. PaymentIntent captured: id=pi_test_1 amount=3499');
    expect(out).toContain('2. Partial refund #1: id=re_test_1 amount=581 status=succeeded');
    expect(out).toContain('3. Partial refund #2: id=re_test_2 amount=1000 status=succeeded');
    expect(out).toContain(
      '4. Over-capture refund refused as expected: type=invalid_request_error code=charge_already_refunded',
    );
    expect(out).toContain('5. Tax sale recorded: id=tax_rt_probe_sale_abc123');
    expect(out).toContain(
      '6. Partial tax reversal (1 unit of qty-2): id=tax_rt_probe_rev_line_abc123 items=1 amt=-1000 tax=-83',
    );
    expect(out).toContain(
      '7. Partial tax reversal (shipping only): id=tax_rt_probe_rev_ship_abc123 ship_amt=-499 ship_tax=-41',
    );
    expect(out).toContain('Summary: over_refund_code=charge_already_refunded');
  });
});

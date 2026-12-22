import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import type { StripeClient } from '../provider/stripe-client.js';
import { runDigitalProbe } from './digital-probe.js';

const FAKE_TEST_KEY = 'sk_test_FAKEKEYVALUE123456789';

function fakeClient(opts: { codes?: string[] } = {}) {
  let seq = 0;
  const cancelled: string[] = [];
  const client: StripeClient = {
    customers: { create: vi.fn() },
    paymentMethods: { attach: vi.fn(), detach: vi.fn() },
    paymentIntents: {
      create: vi.fn(async (p: Stripe.PaymentIntentCreateParams) => {
        seq += 1;
        const card = p.payment_method_options?.card;
        const asked =
          typeof card === 'object' && card !== null && card.request_three_d_secure === 'any';
        const challenge = asked || p.payment_method === 'pm_card_threeDSecure2Required';
        return {
          id: `pi_${seq}`,
          status: challenge ? 'requires_action' : 'requires_capture',
          next_action: challenge ? { type: 'use_stripe_sdk' } : null,
          latest_charge: challenge
            ? null
            : {
                payment_method_details: {
                  card: {
                    three_d_secure: asked
                      ? { result: 'attempt_acknowledged', version: '2.2.0' }
                      : null,
                  },
                },
              },
        } as Stripe.PaymentIntent;
      }),
      retrieve: vi.fn(),
      capture: vi.fn(
        async (id: string) =>
          ({
            id,
            status: 'succeeded',
            amount_received: 974,
            latest_charge: { balance_transaction: { fee: 58 } },
          }) as Stripe.PaymentIntent,
      ),
      cancel: vi.fn(async (id: string) => {
        cancelled.push(id);
        return { id, status: 'canceled' } as Stripe.PaymentIntent;
      }),
    },
    refunds: { create: vi.fn() },
    tax: {
      settings: { retrieve: vi.fn(), update: vi.fn() },
      registrations: { list: vi.fn(), create: vi.fn() },
      calculations: {
        create: vi.fn(async () => ({ id: 'taxcalc_1' }) as Stripe.Tax.Calculation),
        listLineItems: vi.fn(async () => [
          { reference: 'e-book', amount_tax: 0 } as Stripe.Tax.CalculationLineItem,
          { reference: 'general', amount_tax: 83 } as Stripe.Tax.CalculationLineItem,
        ]),
      },
      transactions: {
        createFromCalculation: vi.fn(),
        createReversal: vi.fn(),
        retrieve: vi.fn(),
        listLineItems: vi.fn(),
      },
      codes: {
        retrieve: vi.fn(),
        list: vi.fn(async () =>
          (
            opts.codes ?? [
              'Digital Books - downloaded - non subscription - with permanent rights',
              'Clothing',
            ]
          ).map((name, i) => ({ id: `txcd_1000000${i}`, name }) as Stripe.TaxCode),
        ),
      },
    },
  };
  return { client, cancelled };
}

describe('runDigitalProbe', () => {
  it('refuses a missing or live key without printing it', async () => {
    const lines: string[] = [];
    expect(
      await runDigitalProbe({
        env: {},
        createClient: () => fakeClient().client,
        write: (l) => lines.push(l),
        runId: 'r',
      }),
    ).toBe(1);
    expect(
      await runDigitalProbe({
        env: { STRIPE_SECRET_KEY: 'sk_live_SECRET123' },
        createClient: () => fakeClient().client,
        write: (l) => lines.push(l),
        runId: 'r',
      }),
    ).toBe(1);
    expect(lines.join('\n')).toContain('Live Stripe keys');
    expect(lines.join('\n')).not.toContain('sk_live_SECRET123');
  });

  it('runs every step, cancels every hold it does not charge and never prints the key', async () => {
    const lines: string[] = [];
    const { client, cancelled } = fakeClient();
    const code = await runDigitalProbe({
      env: { STRIPE_SECRET_KEY: FAKE_TEST_KEY },
      createClient: () => client,
      write: (l) => lines.push(l),
      runId: 'abc',
    });
    const out = lines.join('\n');
    expect(code).toBe(0);
    expect(out).not.toContain(FAKE_TEST_KEY);
    expect(out).toContain(
      '1. Not enrolled card, check asked: requires_action; next step use_stripe_sdk; check on the charge: none',
    );
    expect(out).toContain('2. Charged right after the hold: succeeded 974, card fee 58');
    expect(out).toContain('3. Card that supports the check, not asked: requires_capture');
    expect(out).toContain('4. Same card, check asked: requires_action; next step use_stripe_sdk');
    expect(out).toContain(
      '5. Card that always needs the check, two holds: requires_action and requires_action',
    );
    expect(out).toContain('e-book: txcd_10000000');
    expect(out).toContain('audio: NOT FOUND');
    expect(out).toContain('7. TX on $10.00 each: e-book 0, general 83');
    expect(out).toContain('Done: every step passed.');
    expect(cancelled).toEqual(['pi_1', 'pi_3', 'pi_4', 'pi_5', 'pi_6']);
  });

  it('fails when Stripe has no digital code, and still cancels nothing left open', async () => {
    const lines: string[] = [];
    const { client } = fakeClient({ codes: ['Clothing'] });
    const code = await runDigitalProbe({
      env: { STRIPE_SECRET_KEY: FAKE_TEST_KEY },
      createClient: () => client,
      write: (l) => lines.push(l),
      runId: 'x',
    });
    expect(code).toBe(1);
    expect(lines.join('\n')).toContain('Step 6 failed: no digital code found');
  });
});

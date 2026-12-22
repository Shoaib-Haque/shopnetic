import Stripe from 'stripe';
import { assertTestStripeKey, type StripeClient } from '../provider/stripe-client.js';
import { GENERAL_GOODS_TAX_CODE } from '../tax/us-sales-tax-states.js';
import { PROBE_ADDRESSES } from './tax-probe.js';

/**
 * Test-mode probe for digital goods (plan/51 DG0). Proves what DG2 and DG3 build on:
 * 1. A manual-capture hold with the extra bank check asked for (`request_three_d_secure: any`)
 *    on a card that is not enrolled: does it still need the browser step?
 * 2. A hold without the check, charged right after it was made, with the card fee.
 * 3. A card that supports the check, not asked for: held without a challenge.
 * 4. The same card, asked for: the buyer has to pass a challenge (needs a browser).
 * 5. Two holds with a card that always needs the check: each one needs its own challenge.
 * 6. Stripe's tax codes for digital goods (names with digital, electronic, download, software).
 * 7. Tax of the chosen digital codes against general goods for buyers in TX, NY and PA.
 *
 * Every hold it makes is charged or cancelled. Opt-in only; refuses without `sk_test_` /
 * `rk_test_` and never prints keys.
 */

export interface DigitalProbeDeps {
  env: Readonly<Record<string, string | undefined>>;
  createClient(secretKey: string): StripeClient;
  write(line: string): void;
  runId: string;
}

/**
 * Codes DG uses (plan/51 DG-T24). "Permanent rights": the downloaded copy stays on the buyer's
 * device; only downloading again ends after a year.
 */
export const DIGITAL_CODE_PATTERNS: readonly { label: string; pattern: RegExp }[] = [
  {
    label: 'e-book',
    pattern: /^digital books - downloaded - non subscription - with permanent rights$/i,
  },
  {
    label: 'audio',
    pattern: /^digital audio works - downloaded - non subscription - with permanent rights$/i,
  },
  {
    label: 'video',
    pattern:
      /^digital audio visual works - downloaded - non subscription - with permanent rights$/i,
  },
  {
    label: 'image',
    pattern:
      /^digital photographs\/images - downloaded - non subscription - with permanent rights$/i,
  },
  { label: 'software key', pattern: /^downloadable software - personal use$/i },
  {
    label: 'game key',
    pattern: /^video games - downloaded - non subscription - with permanent rights$/i,
  },
];

const DIGITAL_NAME = /digital|electronic|download|software|video games/i;

export const PROBE_STATES = {
  TX: PROBE_ADDRESSES.austinTx,
  NY: PROBE_ADDRESSES.newYorkNy,
  PA: PROBE_ADDRESSES.philadelphiaPa,
} as const;

class ProbeStepError extends Error {}

function chargeOf(pi: Stripe.PaymentIntent): Stripe.Charge | null {
  return typeof pi.latest_charge === 'object' && pi.latest_charge !== null
    ? pi.latest_charge
    : null;
}

function threeDsLine(pi: Stripe.PaymentIntent): string {
  const tds = chargeOf(pi)?.payment_method_details?.card?.three_d_secure ?? null;
  return tds ? `result=${tds.result ?? 'none'} version=${tds.version ?? 'none'}` : 'none';
}

export async function runDigitalProbe(deps: DigitalProbeDeps): Promise<number> {
  const { write, runId: run } = deps;
  const key = deps.env['STRIPE_SECRET_KEY'];
  if (!key) {
    write('STRIPE_SECRET_KEY is required (test-mode key: sk_test_ or rk_test_).');
    return 1;
  }
  try {
    assertTestStripeKey(key);
  } catch (err) {
    write(err instanceof Error ? err.message : 'Invalid Stripe key');
    return 1;
  }
  const client = deps.createClient(key);
  const tax = client.tax;
  if (!tax) {
    write('This Stripe client has no Stripe Tax calls.');
    return 1;
  }
  const open = new Set<string>();
  const hold = async (step: string, pm: string, ask: boolean) => {
    const pi = await client.paymentIntents.create(
      {
        amount: 974,
        currency: 'usd',
        capture_method: 'manual',
        payment_method: pm,
        confirm: true,
        allowed_payment_method_types: ['card'],
        ...(ask ? { payment_method_options: { card: { request_three_d_secure: 'any' } } } : {}),
        description: `Shopnetic DG0 digital probe ${run} ${step}`,
        metadata: { probe: 'dg0', step },
        expand: ['latest_charge'],
      },
      { idempotencyKey: `digital-probe:${run}:${step}` },
    );
    if (pi.status === 'requires_capture' || pi.status === 'requires_action') open.add(pi.id);
    return pi;
  };
  const cancel = async (id: string) => {
    await client.paymentIntents.cancel(id, undefined, {
      idempotencyKey: `digital-probe:${run}:cancel:${id}`,
    });
    open.delete(id);
  };

  let step = 0;
  try {
    step = 1;
    const asked = await hold('1', 'pm_card_visa', true);
    write(
      `1. Not enrolled card, check asked: ${asked.status}; next step ${asked.next_action?.type ?? 'none'}; check on the charge: ${threeDsLine(asked)}`,
    );
    if (open.has(asked.id)) await cancel(asked.id);

    step = 2;
    const plain = await hold('2', 'pm_card_visa', false);
    if (plain.status !== 'requires_capture') {
      throw new ProbeStepError(`expected requires_capture, got ${plain.status}`);
    }
    const charged = await client.paymentIntents.capture(
      plain.id,
      { expand: ['latest_charge.balance_transaction'] },
      { idempotencyKey: `digital-probe:${run}:capture` },
    );
    open.delete(plain.id);
    const bt = chargeOf(charged)?.balance_transaction;
    const fee = typeof bt === 'object' && bt !== null ? bt.fee : null;
    if (charged.status !== 'succeeded' || charged.amount_received !== 974) {
      throw new ProbeStepError(
        `expected succeeded/974, got ${charged.status}/${charged.amount_received}`,
      );
    }
    write(
      `2. Charged right after the hold: ${charged.status} ${charged.amount_received}, card fee ${fee ?? 'not ready'}`,
    );

    step = 3;
    const optional = await hold('3', 'pm_card_threeDSecureOptional', false);
    write(`3. Card that supports the check, not asked: ${optional.status}`);
    await cancel(optional.id);

    step = 4;
    const optionalAsked = await hold('4', 'pm_card_threeDSecureOptional', true);
    write(
      `4. Same card, check asked: ${optionalAsked.status}; next step ${optionalAsked.next_action?.type ?? 'none'}`,
    );
    await cancel(optionalAsked.id);

    step = 5;
    const a = await hold('5a', 'pm_card_threeDSecure2Required', false);
    const b = await hold('5b', 'pm_card_threeDSecure2Required', false);
    write(`5. Card that always needs the check, two holds: ${a.status} and ${b.status}`);
    await cancel(a.id);
    await cancel(b.id);

    step = 6;
    const codes = (await tax.codes.list()).filter((c) => DIGITAL_NAME.test(c.name));
    write(`6. Digital tax codes at Stripe: ${codes.length}`);
    const chosen: { label: string; id: string; name: string }[] = [];
    for (const { label, pattern } of DIGITAL_CODE_PATTERNS) {
      const found = codes.find((c) => pattern.test(c.name));
      write(`   ${label}: ${found ? `${found.id} ${found.name}` : 'NOT FOUND'}`);
      if (found) chosen.push({ label, id: found.id, name: found.name });
    }
    if (chosen.length === 0) throw new ProbeStepError('no digital code found');

    step = 7;
    for (const [state, address] of Object.entries(PROBE_STATES)) {
      const calc = await tax.calculations.create(
        {
          currency: 'usd',
          line_items: [
            ...chosen.map((c) => ({
              amount: 1000,
              reference: c.label,
              tax_code: c.id,
              tax_behavior: 'exclusive' as const,
            })),
            {
              amount: 1000,
              reference: 'general',
              tax_code: GENERAL_GOODS_TAX_CODE,
              tax_behavior: 'exclusive' as const,
            },
          ],
          customer_details: { address, address_source: 'billing' },
        },
        { idempotencyKey: `digital-probe:${run}:tax:${state}` },
      );
      const lines = await tax.calculations.listLineItems(calc.id ?? '');
      write(
        `7. ${state} on $10.00 each: ${lines.map((l) => `${l.reference} ${l.amount_tax}`).join(', ')}`,
      );
    }
    write('Done: every step passed.');
    return 0;
  } catch (err) {
    const detail =
      err instanceof Stripe.errors.StripeError
        ? `type=${err.rawType ?? err.type} code=${err.code ?? 'none'} message=${err.message}`
        : err instanceof Error
          ? err.message
          : String(err);
    write(`Step ${step} failed: ${detail}`);
    return 1;
  } finally {
    for (const id of open) {
      await client.paymentIntents.cancel(id).catch(() => write(`Could not cancel hold ${id}`));
    }
  }
}

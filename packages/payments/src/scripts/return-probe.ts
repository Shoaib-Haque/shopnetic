import Stripe from 'stripe';
import { assertTestStripeKey, type StripeClient } from '../provider/stripe-client.js';
import { GENERAL_GOODS_TAX_CODE, SHIPPING_TAX_CODE } from '../tax/us-sales-tax-states.js';
import { PROBE_ADDRESSES } from './tax-probe.js';

/**
 * Test-mode Stripe Returns probe (plan/47 RT0). Proves the money calls RT3 needs:
 * 1. Capture a $34.99 PaymentIntent (2 lines' worth: $30.00 + $4.99 shipping).
 * 2. Make TWO partial refunds on the same charge ($5.81 then $10.00) and read both back.
 * 3. Attempt a third refund exceeding the captured amount ($20.00) and record the refusal code.
 * 4. Record a Stripe Tax transaction with 2 lines (qty 2 on line 1) + shipping.
 * 5. Make a partial Tax reversal of ONE UNIT of the qty-2 line (amount, tax, quantity: 1).
 * 6. Make a second partial Tax reversal of shipping only, and read both reversals back.
 *
 * Opt-in only; refuses without `sk_test_` / `rk_test_` and never prints keys.
 */

export interface ReturnProbeDeps {
  env: Readonly<Record<string, string | undefined>>;
  createClient(secretKey: string): StripeClient;
  write(line: string): void;
  runId: string;
  now?(): number;
}

class ProbeStepError extends Error {
  constructor(
    readonly step: number,
    readonly detail: string,
  ) {
    super(`Step ${step} failed: ${detail}`);
  }
}

function stripeErrorLine(err: Stripe.errors.StripeError): string {
  return `type=${err.rawType ?? err.type} code=${err.code ?? 'none'} message=${err.message}`;
}

export async function runReturnProbe(deps: ReturnProbeDeps): Promise<number> {
  const { write } = deps;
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
  if (!client.refunds.retrieve || !client.tax) {
    write('Stripe client is missing refunds.retrieve or tax calls');
    return 1;
  }
  const tax = client.tax;
  const retrieveRefund = client.refunds.retrieve;
  const run = deps.runId;
  const now = deps.now ?? (() => Date.now());
  const timings: number[] = [];

  const timed = async <T>(fn: () => Promise<T>): Promise<T> => {
    const start = now();
    const res = await fn();
    timings.push(now() - start);
    return res;
  };

  let step = 0;
  try {
    // 1. Create & capture $34.99 PaymentIntent ($30.00 + $4.99 shipping)
    step = 1;
    const createdPi = await timed(() =>
      client.paymentIntents.create(
        {
          amount: 3499,
          currency: 'usd',
          payment_method: 'pm_card_visa',
          automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
          confirm: true,
          capture_method: 'manual',
          description: `Shopnetic RT0 return probe ${run}`,
        },
        { idempotencyKey: `return-probe:${run}:pi-create` },
      ),
    );
    const capturedPi = await timed(() =>
      client.paymentIntents.capture(
        createdPi.id,
        {},
        { idempotencyKey: `return-probe:${run}:pi-capture` },
      ),
    );
    if (capturedPi.status !== 'succeeded' || capturedPi.amount_received !== 3499) {
      throw new ProbeStepError(
        1,
        `expected succeeded/3499, got ${capturedPi.status}/${capturedPi.amount_received}`,
      );
    }
    write(`1. PaymentIntent captured: id=${capturedPi.id} amount=${capturedPi.amount_received}`);

    // 2. First partial refund: $5.81 (581 minor)
    step = 2;
    const refund1 = await timed(() =>
      client.refunds.create(
        { payment_intent: capturedPi.id, amount: 581, reason: 'requested_by_customer' },
        { idempotencyKey: `return-probe:${run}:ref1` },
      ),
    );
    const readRefund1 = await timed(() => retrieveRefund(refund1.id));
    write(
      `2. Partial refund #1: id=${readRefund1.id} amount=${readRefund1.amount} status=${readRefund1.status ?? 'unknown'}`,
    );

    // 3. Second partial refund on same charge: $10.00 (1000 minor)
    step = 3;
    const refund2 = await timed(() =>
      client.refunds.create(
        { payment_intent: capturedPi.id, amount: 1000, reason: 'requested_by_customer' },
        { idempotencyKey: `return-probe:${run}:ref2` },
      ),
    );
    const readRefund2 = await timed(() => retrieveRefund(refund2.id));
    write(
      `3. Partial refund #2: id=${readRefund2.id} amount=${readRefund2.amount} status=${readRefund2.status ?? 'unknown'}`,
    );

    // 4. Third refund exceeding remaining captured ($19.18 left -> try $20.00 = 2000)
    step = 4;
    let overRefundCode: string | null = null;
    try {
      await timed(() =>
        client.refunds.create(
          { payment_intent: capturedPi.id, amount: 2000, reason: 'requested_by_customer' },
          { idempotencyKey: `return-probe:${run}:ref3-over` },
        ),
      );
      throw new ProbeStepError(4, 'expected over-capture refund to be refused, but it succeeded');
    } catch (err) {
      if (err instanceof ProbeStepError) throw err;
      if (err instanceof Stripe.errors.StripeError) {
        overRefundCode = err.code ?? 'none';
        write(`4. Over-capture refund refused as expected: ${stripeErrorLine(err)}`);
      } else {
        throw err;
      }
    }

    // 5. Stripe Tax calculation (2 lines: qty 2 on line 1 + qty 1 on line 2, + shipping) and record
    step = 5;
    const calc = await timed(() =>
      tax.calculations.create(
        {
          currency: 'usd',
          line_items: [
            {
              amount: 2000,
              quantity: 2,
              reference: 'line-tee-qty2',
              tax_code: GENERAL_GOODS_TAX_CODE,
              tax_behavior: 'exclusive',
            },
            {
              amount: 1000,
              quantity: 1,
              reference: 'line-mug-qty1',
              tax_code: GENERAL_GOODS_TAX_CODE,
              tax_behavior: 'exclusive',
            },
          ],
          shipping_cost: { amount: 499, tax_code: SHIPPING_TAX_CODE },
          customer_details: { address: PROBE_ADDRESSES.austinTx, address_source: 'shipping' },
          ship_from_details: { address: PROBE_ADDRESSES.dallasTx },
        },
        { idempotencyKey: `return-probe:${run}:tax-calc` },
      ),
    );
    if (!calc.id) throw new ProbeStepError(5, 'tax calculation id is null');
    const saleTx = await timed(() =>
      tax.transactions.createFromCalculation(
        { calculation: calc.id!, reference: `rt_probe_sale_${run}` },
        { idempotencyKey: `return-probe:${run}:tax-sale` },
      ),
    );
    const saleLines = await timed(() => tax.transactions.listLineItems(saleTx.id));
    const qty2Line = saleLines.find((li) => li.reference === 'line-tee-qty2') ?? saleLines[0];
    if (!qty2Line) throw new ProbeStepError(5, 'recorded tax transaction has no line items');
    write(
      `5. Tax sale recorded: id=${saleTx.id} lines=${saleLines.length} line1=${qty2Line.id}(amt=${qty2Line.amount},tax=${qty2Line.amount_tax},qty=${qty2Line.quantity}) ship_tax=${saleTx.shipping_cost?.amount_tax ?? 0}`,
    );

    // 6. Partial tax reversal of ONE UNIT of the qty-2 line (amount, tax, quantity: 1)
    step = 6;
    const unitAmt = Math.round(qty2Line.amount / (qty2Line.quantity || 2));
    const unitTax = Math.round(qty2Line.amount_tax / (qty2Line.quantity || 2));
    const revLine = await timed(() =>
      tax.transactions.createReversal(
        {
          mode: 'partial',
          original_transaction: saleTx.id,
          reference: `rt_probe_rev_line_${run}`,
          line_items: [
            {
              original_line_item: qty2Line.id,
              amount: -unitAmt,
              amount_tax: -unitTax,
              quantity: 1,
              reference: qty2Line.reference,
            },
          ],
        },
        { idempotencyKey: `return-probe:${run}:tax-rev-line` },
      ),
    );
    const readRevLine = await timed(() => tax.transactions.retrieve(revLine.id));
    const readRevLineItems = await timed(() => tax.transactions.listLineItems(revLine.id));
    write(
      `6. Partial tax reversal (1 unit of qty-2): id=${readRevLine.id} items=${readRevLineItems.length} amt=-${unitAmt} tax=-${unitTax}`,
    );

    // 7. Second partial tax reversal: shipping only
    step = 7;
    const shipAmt = saleTx.shipping_cost?.amount ?? 499;
    const shipTax = saleTx.shipping_cost?.amount_tax ?? 0;
    const revShip = await timed(() =>
      tax.transactions.createReversal(
        {
          mode: 'partial',
          original_transaction: saleTx.id,
          reference: `rt_probe_rev_ship_${run}`,
          shipping_cost: {
            amount: -shipAmt,
            amount_tax: -shipTax,
          },
        },
        { idempotencyKey: `return-probe:${run}:tax-rev-ship` },
      ),
    );
    const readRevShip = await timed(() => tax.transactions.retrieve(revShip.id));
    write(
      `7. Partial tax reversal (shipping only): id=${readRevShip.id} ship_amt=-${shipAmt} ship_tax=-${shipTax}`,
    );

    write(
      `Summary: over_refund_code=${overRefundCode ?? 'none'} calls=${timings.length} total_ms=${timings.reduce((a, b) => a + b, 0)}`,
    );
    return 0;
  } catch (err) {
    if (err instanceof ProbeStepError) {
      write(err.message);
      return 1;
    }
    if (err instanceof Stripe.errors.StripeError) {
      write(`Step ${step} Stripe error: ${stripeErrorLine(err)}`);
      return 1;
    }
    write(`Step ${step} unexpected error: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

import Stripe from 'stripe';
import { z } from 'zod';
import { assertTestStripeKey, type StripeClient } from '../provider/stripe-client.js';
import { GENERAL_GOODS_TAX_CODE, US_SALES_TAX_STATES } from '../tax/us-sales-tax-states.js';
import { registeredStates } from './tax-setup.js';

/**
 * Test-mode Stripe Tax probe (plan/33 TX-T1, batch TX0). Proves what the tax phase builds on:
 * calculations per parcel (full address, ZIP only, a state without sales tax, an exempt buyer,
 * clothing vs general goods, another ship-from state), recording a calculation as a tax
 * transaction, reference reuse, a partial and a full reversal. Prints amounts, codes and ids only.
 *
 * Exit codes: 0 done, 1 bad input / key / Stripe error, 2 Stripe Tax not ready (run stripe:tax-setup).
 */

const taxCodeSchema = z.string().regex(/^txcd_\d{8}$/, 'must look like txcd_12345678');

export const taxProbeArgsSchema = z
  .object({ 'clothing-code': taxCodeSchema.default('txcd_30011000') })
  .strict();

export type TaxProbeArgs = z.infer<typeof taxProbeArgsSchema>;

export const TAX_PROBE_USAGE = 'Usage: stripe:tax-probe [--clothing-code=txcd_30011000]';

/** Stripe's code for shipping charges (plan/33 TX-T5). */
export const SHIPPING_TAX_CODE = 'txcd_92010001';

type Address = Stripe.Tax.CalculationCreateParams.CustomerDetails.Address;

/** Public test addresses (city halls and landmarks); no buyer data. */
export const PROBE_ADDRESSES = {
  austinTx: {
    line1: '301 W 2nd St',
    city: 'Austin',
    state: 'TX',
    postal_code: '78701',
    country: 'US',
  },
  dallasTx: {
    line1: '1500 Marilla St',
    city: 'Dallas',
    state: 'TX',
    postal_code: '75201',
    country: 'US',
  },
  portlandOr: {
    line1: '1221 SW 4th Ave',
    city: 'Portland',
    state: 'OR',
    postal_code: '97204',
    country: 'US',
  },
  newYorkNy: {
    line1: '260 Broadway',
    city: 'New York',
    state: 'NY',
    postal_code: '10007',
    country: 'US',
  },
  philadelphiaPa: {
    line1: '1400 John F Kennedy Blvd',
    city: 'Philadelphia',
    state: 'PA',
    postal_code: '19102',
    country: 'US',
  },
} satisfies Record<string, Address>;

export function parseTaxProbeArgs(
  argv: readonly string[],
): { ok: true; args: TaxProbeArgs } | { ok: false; error: string } {
  const raw: Record<string, string> = {};
  for (const arg of argv) {
    const match = /^--([a-z-]+)=(.*)$/.exec(arg);
    if (!match || match[1] === undefined || match[2] === undefined) {
      return { ok: false, error: `Unknown argument: ${arg}` };
    }
    raw[match[1]] = match[2];
  }
  const parsed = taxProbeArgsSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.join('.') ?? 'arguments';
    const message =
      issue?.code === 'unrecognized_keys' ? issue.message : `--${field} ${issue?.message ?? ''}`;
    return { ok: false, error: message };
  }
  return { ok: true, args: parsed.data };
}

export interface TaxProbeDeps {
  env: Readonly<Record<string, string | undefined>>;
  createClient(secretKey: string): StripeClient;
  write(line: string): void;
  runId: string;
  /** Milliseconds clock for call timings (tests pass a fixed one). */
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

interface Line {
  reference: string;
  /** Line total in cents: Stripe takes the amount for the whole line, not per unit. */
  amount: number;
  quantity?: number;
  taxCode: string;
}

function lineItems(lines: readonly Line[]): Stripe.Tax.CalculationCreateParams.LineItem[] {
  return lines.map((l) => ({
    amount: l.amount,
    quantity: l.quantity ?? 1,
    reference: l.reference,
    tax_code: l.taxCode,
    tax_behavior: 'exclusive',
  }));
}

function rates(calc: Stripe.Tax.Calculation): string {
  const parts = calc.tax_breakdown
    .filter((b) => b.amount > 0 || b.taxability_reason !== 'standard_rated')
    .map(
      (b) =>
        `${b.tax_rate_details.state ?? b.tax_rate_details.country ?? '?'}:${b.tax_rate_details.percentage_decimal}%/${b.taxability_reason}`,
    );
  return parts.length ? parts.join(' ') : 'none';
}

export async function runTaxProbe(argv: readonly string[], deps: TaxProbeDeps): Promise<number> {
  const { write } = deps;
  const parsed = parseTaxProbeArgs(argv);
  if (!parsed.ok) {
    write(parsed.error);
    write(TAX_PROBE_USAGE);
    return 1;
  }
  const clothing = parsed.args['clothing-code'];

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
  const tax = deps.createClient(key).tax;
  if (tax === undefined) {
    write('Stripe client has no tax calls');
    return 1;
  }
  const run = deps.runId;
  const now = deps.now ?? (() => Date.now());
  const timings: number[] = [];

  const calculate = async (
    label: string,
    lines: readonly Line[],
    to: Address,
    opts: { from?: Address; shipping?: number; exempt?: boolean } = {},
  ): Promise<{ calc: Stripe.Tax.Calculation; items: Stripe.Tax.CalculationLineItem[] }> => {
    const started = now();
    const calc = await tax.calculations.create(
      {
        currency: 'usd',
        line_items: lineItems(lines),
        customer_details: {
          address: to,
          address_source: 'shipping',
          ...(opts.exempt ? { taxability_override: 'customer_exempt' as const } : {}),
        },
        ...(opts.shipping !== undefined
          ? { shipping_cost: { amount: opts.shipping, tax_code: SHIPPING_TAX_CODE } }
          : {}),
        ship_from_details: { address: opts.from ?? PROBE_ADDRESSES.dallasTx },
      },
      { idempotencyKey: `tax-probe:${run}:${label}` },
    );
    timings.push(now() - started);
    const items = calc.id === null ? [] : await tax.calculations.listLineItems(calc.id);
    return { calc, items };
  };

  const describe = (calc: Stripe.Tax.Calculation, items: Stripe.Tax.CalculationLineItem[]) => {
    const perLine = items
      .map((li) => `${li.reference}:${li.amount}->${li.amount_tax}(${li.tax_code})`)
      .join(' ');
    return `id=${calc.id ?? 'none'} tax=${calc.tax_amount_exclusive} total=${calc.amount_total} shipping_tax=${calc.shipping_cost?.amount_tax ?? 'none'} lines=[${perLine}] rates=[${rates(calc)}]`;
  };

  let step = 0;
  try {
    step = 1;
    const settings = await tax.settings.retrieve();
    const office = settings.head_office?.address ?? null;
    write(
      `1. Tax settings: status=${settings.status} head_office=${office ? `${office.state ?? '?'} ${office.postal_code ?? '?'}` : 'not set'}`,
    );

    step = 2;
    const states = registeredStates(await tax.registrations.list({ status: 'all' }));
    const missing = US_SALES_TAX_STATES.filter((s) => !states.has(s));
    write(
      `2. US state sales tax registrations: ${states.size}; missing from the list: ${missing.length ? missing.join(' ') : 'none'}`,
    );
    if (settings.status !== 'active' || states.size === 0) {
      write('   Stop: Stripe Tax is not ready. Run stripe:tax-setup first.');
      return 2;
    }

    step = 3;
    const codeNames: string[] = [];
    for (const code of [GENERAL_GOODS_TAX_CODE, clothing, SHIPPING_TAX_CODE]) {
      const tc = await tax.codes.retrieve(code);
      codeNames.push(`${tc.id}="${tc.name}"`);
    }
    write(`3. Tax codes: ${codeNames.join(' ')}`);

    const parcel: Line[] = [
      { reference: 'line-1', amount: 4000, taxCode: GENERAL_GOODS_TAX_CODE },
      { reference: 'line-2', amount: 4000, quantity: 2, taxCode: GENERAL_GOODS_TAX_CODE },
    ];

    step = 4;
    const tx = await calculate('tx-full', parcel, PROBE_ADDRESSES.austinTx, { shipping: 599 });
    const expires = tx.calc.expires_at;
    const days = expires === null ? 'none' : ((expires * 1000 - now()) / 86_400_000).toFixed(1);
    write(`4. TX full address: ${describe(tx.calc, tx.items)} expires_in_days=${days}`);

    step = 5;
    const zip = await calculate(
      'tx-zip',
      parcel,
      { state: 'TX', postal_code: '78701', country: 'US' },
      { shipping: 599 },
    );
    write(
      `5. TX ZIP only: tax=${zip.calc.tax_amount_exclusive} same_as_full=${zip.calc.tax_amount_exclusive === tx.calc.tax_amount_exclusive ? 'yes' : 'no'}`,
    );

    step = 6;
    const or = await calculate('or', parcel, PROBE_ADDRESSES.portlandOr, { shipping: 599 });
    write(`6. OR (no sales tax): ${describe(or.calc, or.items)}`);

    step = 7;
    const exempt = await calculate('tx-exempt', parcel, PROBE_ADDRESSES.austinTx, {
      shipping: 599,
      exempt: true,
    });
    write(
      `7. TX exempt buyer: tax=${exempt.calc.tax_amount_exclusive} rates=[${rates(exempt.calc)}]`,
    );

    step = 8;
    const mixed: Line[] = [
      { reference: 'clothing', amount: 5000, taxCode: clothing },
      { reference: 'general', amount: 5000, taxCode: GENERAL_GOODS_TAX_CODE },
    ];
    const ny = await calculate('ny-mixed', mixed, PROBE_ADDRESSES.newYorkNy, { shipping: 599 });
    write(`8a. NY clothing vs general: ${describe(ny.calc, ny.items)}`);
    const pa = await calculate('pa-mixed', mixed, PROBE_ADDRESSES.philadelphiaPa, {
      shipping: 599,
    });
    write(`8b. PA clothing vs general: ${describe(pa.calc, pa.items)}`);

    step = 9;
    const fromOr = await calculate('tx-from-or', parcel, PROBE_ADDRESSES.austinTx, {
      shipping: 599,
      from: PROBE_ADDRESSES.portlandOr,
    });
    write(
      `9. TX buyer, ship-from OR: tax=${fromOr.calc.tax_amount_exclusive} same_as_from_TX=${fromOr.calc.tax_amount_exclusive === tx.calc.tax_amount_exclusive ? 'yes' : 'no'}`,
    );

    step = 10;
    if (tx.calc.id === null) throw new ProbeStepError(10, 'calculation has no id');
    const saleRef = `probe-${run}-sale-1`;
    const sale = await tax.transactions.createFromCalculation(
      { calculation: tx.calc.id, reference: saleRef },
      { idempotencyKey: `tax-probe:${run}:sale-1` },
    );
    const saleLines = await tax.transactions.listLineItems(sale.id);
    write(
      `10. Tax transaction: ${sale.id} type=${sale.type} reference=${sale.reference} lines=${saleLines.map((l) => `${l.reference}:${l.id}:${l.amount_tax}`).join(' ')} shipping_tax=${sale.shipping_cost?.amount_tax ?? 'none'}`,
    );

    step = 11;
    let reuse: string;
    try {
      const again = await tax.transactions.createFromCalculation(
        { calculation: tx.calc.id, reference: saleRef },
        { idempotencyKey: `tax-probe:${run}:sale-1-again` },
      );
      reuse = `accepted ${again.id} same=${again.id === sale.id ? 'yes' : 'no'}`;
    } catch (err) {
      if (!(err instanceof Stripe.errors.StripeError)) throw err;
      reuse = `refused ${stripeErrorLine(err)}`;
    }
    write(`11. Same calculation + reference again (new idempotency key): ${reuse}`);

    step = 12;
    const first = saleLines.find((l) => l.reference === 'line-1');
    if (first === undefined) throw new ProbeStepError(12, 'transaction has no line-1');
    const partial = await tax.transactions.createReversal(
      {
        mode: 'partial',
        original_transaction: sale.id,
        reference: `probe-${run}-refund-1`,
        line_items: [
          {
            original_line_item: first.id,
            reference: 'line-1',
            amount: -first.amount,
            amount_tax: -first.amount_tax,
          },
        ],
      },
      { idempotencyKey: `tax-probe:${run}:refund-1` },
    );
    write(
      `12. Partial reversal (line-1): ${partial.id} type=${partial.type} reversal_of=${partial.reversal?.original_transaction ?? 'none'}`,
    );

    step = 13;
    const second = await calculate('tx-full-2', parcel, PROBE_ADDRESSES.austinTx, {
      shipping: 599,
    });
    if (second.calc.id === null) throw new ProbeStepError(13, 'calculation has no id');
    const sale2 = await tax.transactions.createFromCalculation(
      { calculation: second.calc.id, reference: `probe-${run}-sale-2` },
      { idempotencyKey: `tax-probe:${run}:sale-2` },
    );
    const full = await tax.transactions.createReversal(
      { mode: 'full', original_transaction: sale2.id, reference: `probe-${run}-refund-2` },
      { idempotencyKey: `tax-probe:${run}:refund-2` },
    );
    write(`13. Full reversal: sale=${sale2.id} reversal=${full.id} type=${full.type}`);

    step = 14;
    const sorted = [...timings].sort((a, b) => a - b);
    const max = sorted[sorted.length - 1] ?? 0;
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    write('14. Summary');
    write(`   calculations: ${timings.length}, median ${median} ms, slowest ${max} ms`);
    write(`   TX tax on $40 + 2x$20 + $5.99 shipping: ${tx.calc.tax_amount_exclusive}`);
    write(
      `   ZIP-only address same tax: ${zip.calc.tax_amount_exclusive === tx.calc.tax_amount_exclusive ? 'yes' : 'no'}`,
    );
    write(
      `   OR tax: ${or.calc.tax_amount_exclusive}; exempt tax: ${exempt.calc.tax_amount_exclusive}`,
    );
    write(`   reference reuse: ${reuse}`);
    return 0;
  } catch (err) {
    if (err instanceof ProbeStepError) {
      write(err.message);
    } else if (err instanceof Stripe.errors.StripeError) {
      write(`Step ${step} failed: ${stripeErrorLine(err)}`);
    } else {
      write(`Step ${step} failed: ${err instanceof Error ? err.name : 'unknown error'}`);
    }
    return 1;
  }
}

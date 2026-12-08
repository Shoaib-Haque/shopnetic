import Stripe from 'stripe';
import { z } from 'zod';
import { assertTestStripeKey, type StripeClient } from '../provider/stripe-client.js';
import { US_SALES_TAX_STATES } from '../tax/us-sales-tax-states.js';

/**
 * Test-mode Stripe Tax setup (plan/33 TX-T2, batch TX0): sets the head office address when given
 * and registers every US state with sales tax plus DC (TX-D2). Safe to run again: existing
 * registrations are skipped. Prints states, counts and ids only — never keys.
 *
 * Exit codes: 0 done, 1 bad input / key / Stripe error.
 */

export const taxSetupArgsSchema = z
  .object({
    'dry-run': z.literal('true').optional(),
    line1: z.string().trim().min(3).max(100).optional(),
    city: z.string().trim().min(2).max(60).optional(),
    state: z
      .string()
      .regex(/^[A-Z]{2}$/, 'must be a two-letter state code')
      .optional(),
    'postal-code': z
      .string()
      .regex(/^\d{5}(-\d{4})?$/, 'must be a US ZIP code')
      .optional(),
  })
  .strict()
  .refine(
    (a) => {
      const given = [a.line1, a.city, a.state, a['postal-code']].filter((v) => v !== undefined);
      return given.length === 0 || given.length === 4;
    },
    { message: 'give all of --line1, --city, --state and --postal-code, or none' },
  );

export type TaxSetupArgs = z.infer<typeof taxSetupArgsSchema>;

export const TAX_SETUP_USAGE =
  'Usage: stripe:tax-setup [--dry-run] [--line1=… --city=… --state=TX --postal-code=78701] (head office, test address; needed once)';

export function parseTaxSetupArgs(
  argv: readonly string[],
): { ok: true; args: TaxSetupArgs } | { ok: false; error: string } {
  const raw: Record<string, string> = {};
  for (const arg of argv) {
    if (arg === '--dry-run') {
      raw['dry-run'] = 'true';
      continue;
    }
    const match = /^--([a-z0-9-]+)=(.*)$/.exec(arg);
    if (!match || match[1] === undefined || match[2] === undefined) {
      return { ok: false, error: `Unknown argument: ${arg}` };
    }
    raw[match[1]] = match[2];
  }
  const parsed = taxSetupArgsSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.join('.') ?? '';
    const message =
      issue?.code === 'unrecognized_keys' || field === ''
        ? (issue?.message ?? 'Invalid arguments')
        : `--${field} ${issue?.message ?? ''}`;
    return { ok: false, error: message };
  }
  return { ok: true, args: parsed.data };
}

export interface TaxSetupDeps {
  env: Readonly<Record<string, string | undefined>>;
  createClient(secretKey: string): StripeClient;
  write(line: string): void;
}

/** States that already have a US state sales tax registration that is active or scheduled. */
export function registeredStates(registrations: readonly Stripe.Tax.Registration[]): Set<string> {
  const states = new Set<string>();
  for (const r of registrations) {
    const us = r.country_options.us;
    if (r.country !== 'US' || r.status === 'expired' || us === undefined) continue;
    if (us.type === 'state_sales_tax') states.add(us.state);
  }
  return states;
}

export async function runTaxSetup(argv: readonly string[], deps: TaxSetupDeps): Promise<number> {
  const { write } = deps;
  const parsed = parseTaxSetupArgs(argv);
  if (!parsed.ok) {
    write(parsed.error);
    write(TAX_SETUP_USAGE);
    return 1;
  }
  const args = parsed.args;
  const dryRun = args['dry-run'] === 'true';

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
  let step = 'settings';
  try {
    let settings = await tax.settings.retrieve();
    const office = settings.head_office?.address ?? null;
    write(
      `Head office: ${office ? `${office.state ?? '?'} ${office.postal_code ?? '?'}` : 'not set'}; status=${settings.status}`,
    );
    if (args.line1 !== undefined && args.city && args.state && args['postal-code']) {
      if (dryRun) {
        write(`Would set head office to ${args.state} ${args['postal-code']} (dry run)`);
      } else {
        step = 'settings.update';
        settings = await tax.settings.update({
          head_office: {
            address: {
              line1: args.line1,
              city: args.city,
              state: args.state,
              postal_code: args['postal-code'],
              country: 'US',
            },
          },
        });
        write(`Head office set: ${args.state} ${args['postal-code']}; status=${settings.status}`);
      }
    } else if (office === null) {
      write('No head office yet: run again with --line1, --city, --state and --postal-code.');
      return 1;
    }

    step = 'registrations.list';
    const existing = registeredStates(await tax.registrations.list({ status: 'all' }));
    const missing = US_SALES_TAX_STATES.filter((s) => !existing.has(s));
    write(
      `Registrations: ${existing.size} existing, ${missing.length} to add${missing.length ? ` (${missing.join(' ')})` : ''}`,
    );
    let added = 0;
    for (const state of missing) {
      if (dryRun) continue;
      step = `registrations.create ${state}`;
      const reg = await tax.registrations.create(
        {
          country: 'US',
          country_options: { us: { state, type: 'state_sales_tax' } },
          active_from: 'now',
        },
        { idempotencyKey: `tax-setup:reg:US:${state}:state_sales_tax` },
      );
      added += 1;
      write(`  ${state}: ${reg.id} ${reg.status}`);
    }
    write(dryRun ? 'Dry run: nothing changed.' : `Done: ${added} added.`);
    if (!dryRun && settings.status !== 'active') {
      const missingFields = settings.status_details.pending?.missing_fields ?? [];
      write(
        `Stripe Tax status is ${settings.status}; missing: ${missingFields.join(', ') || 'none listed'}`,
      );
    }
    return 0;
  } catch (err) {
    if (err instanceof Stripe.errors.StripeError) {
      write(
        `${step} failed: type=${err.rawType ?? err.type} code=${err.code ?? 'none'} message=${err.message}`,
      );
    } else {
      write(`${step} failed: ${err instanceof Error ? err.name : 'unknown error'}`);
    }
    return 1;
  }
}

import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import type { StripeClient } from '../provider/stripe-client.js';
import { US_SALES_TAX_STATES } from '../tax/us-sales-tax-states.js';
import { parseTaxSetupArgs, registeredStates, runTaxSetup } from './tax-setup.js';

const FAKE_KEY = 'sk_test_FAKEKEYVALUE123456789';
const OFFICE = ['--line1=301 W 2nd St', '--city=Austin', '--state=TX', '--postal-code=78701'];

function registration(state: string, status = 'active', type = 'state_sales_tax') {
  return {
    id: `taxreg_${state}`,
    country: 'US',
    status,
    country_options: { us: { state, type } },
  } as Stripe.Tax.Registration;
}

function fakeClient(opts: { office?: boolean; existing?: Stripe.Tax.Registration[] } = {}) {
  let office = opts.office ?? true;
  const settings = (): Stripe.Tax.Settings =>
    ({
      status: office ? 'active' : 'pending',
      status_details: office ? {} : { pending: { missing_fields: ['head_office'] } },
      head_office: office
        ? { address: { state: 'TX', postal_code: '78701', country: 'US' } }
        : null,
    }) as Stripe.Tax.Settings;
  const create = vi.fn(
    async (params: Stripe.Tax.RegistrationCreateParams, _options?: Stripe.RequestOptions) =>
      registration(params.country_options.us?.state ?? '?'),
  );
  const update = vi.fn(async () => {
    office = true;
    return settings();
  });
  const client: StripeClient = {
    customers: { create: vi.fn() },
    paymentMethods: { attach: vi.fn(), detach: vi.fn() },
    paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
    refunds: { create: vi.fn() },
    tax: {
      settings: { retrieve: vi.fn(async () => settings()), update },
      registrations: { list: vi.fn(async () => opts.existing ?? []), create },
      calculations: { create: vi.fn(), listLineItems: vi.fn() },
      transactions: {
        createFromCalculation: vi.fn(),
        createReversal: vi.fn(),
        retrieve: vi.fn(),
        listLineItems: vi.fn(),
      },
      codes: { retrieve: vi.fn(), list: vi.fn() },
    },
  };
  return { client, create, update };
}

async function run(argv: string[], client: StripeClient, key: string | null = FAKE_KEY) {
  const lines: string[] = [];
  const code = await runTaxSetup(argv, {
    env: { STRIPE_SECRET_KEY: key ?? undefined },
    createClient: () => client,
    write: (l) => lines.push(l),
  });
  return { code, out: lines.join('\n') };
}

describe('parseTaxSetupArgs', () => {
  it('accepts no args, --dry-run and a full head office', () => {
    expect(parseTaxSetupArgs([]).ok).toBe(true);
    expect(parseTaxSetupArgs(['--dry-run', ...OFFICE]).ok).toBe(true);
  });
  it('refuses part of a head office, bad state or ZIP, unknown args', () => {
    expect(parseTaxSetupArgs(['--state=TX'])).toEqual({
      ok: false,
      error: 'give all of --line1, --city, --state and --postal-code, or none',
    });
    expect(
      parseTaxSetupArgs([...OFFICE.slice(0, 2), '--state=Texas', '--postal-code=78701']),
    ).toMatchObject({ ok: false });
    expect(parseTaxSetupArgs([...OFFICE.slice(0, 3), '--postal-code=787'])).toMatchObject({
      ok: false,
    });
    expect(parseTaxSetupArgs(['--live'])).toMatchObject({ ok: false });
  });
});

describe('registeredStates', () => {
  it('counts active and scheduled US state sales tax only', () => {
    const states = registeredStates([
      registration('TX'),
      registration('CA', 'scheduled'),
      registration('NY', 'expired'),
      registration('WA', 'active', 'local_amusement_tax'),
    ]);
    expect([...states].sort()).toEqual(['CA', 'TX']);
  });
});

describe('runTaxSetup', () => {
  it('refuses a missing or live key', async () => {
    const { client } = fakeClient();
    expect((await run([], client, null)).code).toBe(1);
    const live = await run([], client, 'sk_live_x');
    expect(live.code).toBe(1);
    expect(live.out).toContain('Live Stripe keys');
  });

  it('needs a head office the first time', async () => {
    const { client, create } = fakeClient({ office: false });
    const r = await run([], client);
    expect(r.code).toBe(1);
    expect(r.out).toContain('No head office yet');
    expect(create).not.toHaveBeenCalled();
  });

  it('sets the head office and adds only missing states with stable idempotency keys', async () => {
    const { client, create, update } = fakeClient({
      office: false,
      existing: [registration('TX'), registration('NY', 'expired')],
    });
    const r = await run(OFFICE, client);
    expect(r.code).toBe(0);
    expect(update).toHaveBeenCalledWith({
      head_office: {
        address: {
          line1: '301 W 2nd St',
          city: 'Austin',
          state: 'TX',
          postal_code: '78701',
          country: 'US',
        },
      },
    });
    expect(create).toHaveBeenCalledTimes(US_SALES_TAX_STATES.length - 1);
    const states = create.mock.calls.map((c) => c[0].country_options.us?.state);
    expect(states).not.toContain('TX');
    expect(states).toContain('NY');
    expect(create.mock.calls[0]?.[1]).toEqual({
      idempotencyKey: `tax-setup:reg:US:${states[0]}:state_sales_tax`,
    });
    expect(r.out).toContain(`Done: ${US_SALES_TAX_STATES.length - 1} added.`);
    expect(r.out).not.toContain(FAKE_KEY);
  });

  it('dry run changes nothing; a second run adds nothing', async () => {
    const dry = fakeClient();
    const d = await run(['--dry-run', ...OFFICE], dry.client);
    expect(d.code).toBe(0);
    expect(dry.create).not.toHaveBeenCalled();
    expect(dry.update).not.toHaveBeenCalled();
    expect(d.out).toContain('Dry run: nothing changed.');

    const all = fakeClient({ existing: US_SALES_TAX_STATES.map((s) => registration(s)) });
    const again = await run([], all.client);
    expect(again.out).toContain(`${US_SALES_TAX_STATES.length} existing, 0 to add`);
    expect(all.create).not.toHaveBeenCalled();
  });

  it('reports a Stripe error with the step', async () => {
    const { client, create } = fakeClient();
    create.mockRejectedValueOnce(
      new Stripe.errors.StripeInvalidRequestError({
        message: 'nope',
        type: 'invalid_request_error',
        code: 'tax_registration_invalid',
      }),
    );
    const r = await run([], client);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(
      /registrations\.create [A-Z]{2} failed: type=invalid_request_error code=tax_registration_invalid/,
    );
  });
});

import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import type { StripeClient } from '../provider/stripe-client.js';
import {
  parsePayoutProbeArgs,
  percentOf,
  PROBE_OVER_BALANCE_EXTRA_MINOR,
  runPayoutProbe,
} from './payout-probe.js';

const FAKE_KEY = 'sk_test_FAKEKEYVALUE123456789';
const US = 'acct_US123';
const GB = 'acct_GB456';

function invalidRequest(
  code: string,
  message = 'Stripe said no',
): Stripe.errors.StripeInvalidRequestError {
  return new Stripe.errors.StripeInvalidRequestError({
    message,
    type: 'invalid_request_error',
    code,
  });
}

interface FakeOptions {
  usCountry?: string;
  usTransfers?: 'active' | 'inactive';
  nonUsRefuses?: boolean;
  overBalanceRefuses?: boolean;
  /** Charge has no balance transaction for this many retrieves. */
  chargeTxnLate?: number;
  startAvailable?: number;
}

function fakeClient(opts: FakeOptions = {}) {
  const calls: string[] = [];
  let availableUsd = opts.startAvailable ?? 10_000;
  let chargeRetrieves = 0;
  const transferByKey = new Map<string, Stripe.Transfer>();
  let transferSeq = 0;

  const account = (id: string, country: string, transfers: string): Stripe.Account =>
    ({
      id,
      country,
      payouts_enabled: true,
      charges_enabled: true,
      default_currency: 'usd',
      capabilities: { transfers, card_payments: 'active' },
    }) as Stripe.Account;

  const transfersCreate = vi.fn(
    async (params: Stripe.TransferCreateParams, options?: Stripe.RequestOptions) => {
      calls.push(
        `transfers.create:${params.destination}:${params.amount}:${options?.idempotencyKey ?? ''}`,
      );
      const key = options?.idempotencyKey ?? '';
      const existing = transferByKey.get(key);
      if (existing) return existing;
      if (params.destination === GB && (opts.nonUsRefuses ?? true)) {
        throw invalidRequest('transfers_not_allowed', 'Cross-border transfers are not allowed');
      }
      if ((params.amount ?? 0) > availableUsd && (opts.overBalanceRefuses ?? true)) {
        throw invalidRequest('balance_insufficient');
      }
      transferSeq += 1;
      const t = {
        id: `tr_${transferSeq}`,
        amount: params.amount,
        balance_transaction: `txn_tr_${transferSeq}`,
      } as Stripe.Transfer;
      transferByKey.set(key, t);
      return t;
    },
  );
  const createReversal = vi.fn(
    async (
      id: string,
      params?: Stripe.TransferCreateReversalParams,
      options?: Stripe.RequestOptions,
    ) => {
      calls.push(
        `transfers.createReversal:${id}:${params?.amount ?? 0}:${options?.idempotencyKey ?? ''}`,
      );
      return {
        id: `trr_${id}`,
        amount: params?.amount ?? 0,
        balance_transaction: `txn_rev_${id}`,
      } as Stripe.TransferReversal;
    },
  );

  const client: StripeClient = {
    customers: { create: vi.fn() },
    paymentMethods: { attach: vi.fn(), detach: vi.fn() },
    paymentIntents: {
      create: vi.fn(
        async (params: Stripe.PaymentIntentCreateParams, options?: Stripe.RequestOptions) => {
          calls.push(
            `paymentIntents.create:${params.amount}:${params.payment_method ?? ''}:${options?.idempotencyKey ?? ''}`,
          );
          availableUsd += params.amount;
          return { id: 'pi_1', status: 'succeeded', latest_charge: 'ch_1' } as Stripe.PaymentIntent;
        },
      ),
      retrieve: vi.fn(),
      capture: vi.fn(),
      cancel: vi.fn(),
    },
    refunds: { create: vi.fn() },
    charges: {
      retrieve: vi.fn(async (id: string) => {
        calls.push(`charges.retrieve:${id}`);
        chargeRetrieves += 1;
        const late = chargeRetrieves <= (opts.chargeTxnLate ?? 0);
        return { id, balance_transaction: late ? null : 'txn_ch_1' } as Stripe.Charge;
      }),
    },
    balanceTransactions: {
      list: vi.fn(),
      retrieve: vi.fn(async (id: string) => {
        calls.push(`balanceTransactions.retrieve:${id}`);
        const type = id.startsWith('txn_rev_')
          ? 'transfer_refund'
          : id.startsWith('txn_tr_')
            ? 'transfer'
            : 'charge';
        return { id, type, amount: -1, fee: 0 } as Stripe.BalanceTransaction;
      }),
    },
    balance: {
      retrieve: vi.fn(async (options?: Stripe.RequestOptions) => {
        calls.push(`balance.retrieve:${options?.stripeAccount ?? 'platform'}`);
        return {
          available: [{ amount: availableUsd, currency: 'usd' }],
          pending: [{ amount: 0, currency: 'usd' }],
        } as Stripe.Balance;
      }),
    },
    transfers: { create: transfersCreate, retrieve: vi.fn(), createReversal },
    accounts: {
      create: vi.fn(),
      retrieve: vi.fn(async (id: string) => {
        calls.push(`accounts.retrieve:${id}`);
        if (id === US) return account(US, opts.usCountry ?? 'US', opts.usTransfers ?? 'active');
        return account(id, 'GB', 'active');
      }),
      retrievePlatform: vi.fn(async () => {
        calls.push('accounts.retrievePlatform');
        return account('acct_platform', 'US', 'active');
      }),
      createLoginLink: vi.fn(),
    },
  };
  return { client, calls, transfersCreate, createReversal };
}

async function run(
  argv: string[],
  opts: FakeOptions = {},
  env: Record<string, string | undefined> = { STRIPE_SECRET_KEY: FAKE_KEY },
) {
  const fake = fakeClient(opts);
  const lines: string[] = [];
  const createClient = vi.fn(() => fake.client);
  const code = await runPayoutProbe(argv, {
    env,
    createClient,
    write: (l) => lines.push(l),
    runId: 'run1',
  });
  return { code, lines, out: lines.join('\n'), createClient, ...fake };
}

describe('parsePayoutProbeArgs', () => {
  it('defaults the amount and accepts both accounts', () => {
    const r = parsePayoutProbeArgs([`--us-account=${US}`, `--non-us-account=${GB}`]);
    expect(r).toEqual({ ok: true, args: { 'us-account': US, 'non-us-account': GB, amount: 5000 } });
  });

  it('refuses unknown flags and bare words', () => {
    expect(parsePayoutProbeArgs([`--us-account=${US}`, '--colour=red']).ok).toBe(false);
    expect(parsePayoutProbeArgs([US]).ok).toBe(false);
  });
});

describe('runPayoutProbe input checks (no Stripe call)', () => {
  it.each([
    ['missing --us-account', []],
    ['bad account id', ['--us-account=cus_123']],
    ['amount too small', [`--us-account=${US}`, '--amount=99']],
    ['amount too large', [`--us-account=${US}`, '--amount=100001']],
    ['amount not an integer', [`--us-account=${US}`, '--amount=12.5']],
  ])('%s → exit 1 with usage', async (_name, argv) => {
    const r = await run(argv);
    expect(r.code).toBe(1);
    expect(r.out).toContain('Usage: stripe:payout-probe');
    expect(r.createClient).not.toHaveBeenCalled();
  });

  it('refuses a missing key before any call', async () => {
    const r = await run([`--us-account=${US}`], {}, {});
    expect(r.code).toBe(1);
    expect(r.out).toContain('STRIPE_SECRET_KEY is required');
    expect(r.createClient).not.toHaveBeenCalled();
  });

  it('refuses a live key before any call', async () => {
    const r = await run([`--us-account=${US}`], {}, { STRIPE_SECRET_KEY: 'sk_live_ABC' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('Live Stripe keys');
    expect(r.out).not.toContain('sk_live_ABC');
    expect(r.createClient).not.toHaveBeenCalled();
  });
});

describe('runPayoutProbe happy path', () => {
  it('runs the steps in order with the planned amounts and keys', async () => {
    const r = await run([`--us-account=${US}`, `--non-us-account=${GB}`, '--amount=5000']);
    expect(r.code).toBe(0);
    const transferAmount = percentOf(5000, 40);
    const reversalAmount = percentOf(transferAmount, 25);
    expect(transferAmount).toBe(2000);
    expect(reversalAmount).toBe(500);
    expect(r.calls).toEqual([
      'accounts.retrievePlatform',
      'balance.retrieve:platform',
      'paymentIntents.create:5000:pm_card_bypassPending:probe:pi:run1',
      'charges.retrieve:ch_1',
      'balanceTransactions.retrieve:txn_ch_1',
      'balance.retrieve:platform',
      `accounts.retrieve:${US}`,
      `transfers.create:${US}:2000:probe:tr:run1`,
      'balanceTransactions.retrieve:txn_tr_1',
      `transfers.create:${US}:2000:probe:tr:run1`,
      'transfers.createReversal:tr_1:500:probe:rev:run1',
      'balanceTransactions.retrieve:txn_rev_tr_1',
      `balance.retrieve:${US}`,
      `accounts.retrieve:${GB}`,
      `transfers.create:${GB}:100:probe:tr-nonus:run1`,
      'balance.retrieve:platform',
      `transfers.create:${US}:${15_000 + PROBE_OVER_BALANCE_EXTRA_MINOR}:probe:tr-over:run1`,
    ]);
    expect(r.out).toContain('7. Same request again: tr_1 same_transfer=yes');
    expect(r.out).toContain('reversal balance transaction type: transfer_refund');
    expect(r.out).toContain(
      'non-US transfer: refused type=invalid_request_error code=transfers_not_allowed',
    );
    expect(r.out).toContain(
      'over-balance transfer: refused type=invalid_request_error code=balance_insufficient',
    );
    expect(r.out).toContain('US transfer ok: yes');
  });

  it('skips the non-US step when no account is given', async () => {
    const r = await run([`--us-account=${US}`]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('10. Non-US account: not given, skipped');
    expect(r.calls.some((c) => c.includes('tr-nonus'))).toBe(false);
  });

  it('fully reverses an over-balance transfer that unexpectedly succeeds', async () => {
    const r = await run([`--us-account=${US}`], { overBalanceRefuses: false });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(
      /over-balance transfer: unexpected success tr_2, fully reversed trr_tr_2/,
    );
    expect(r.calls).toContain(
      `transfers.createReversal:tr_2:${15_000 + PROBE_OVER_BALANCE_EXTRA_MINOR}:probe:rev-over:run1`,
    );
  });

  it('never prints the key', async () => {
    const r = await run([`--us-account=${US}`, `--non-us-account=${GB}`]);
    expect(r.out).not.toContain(FAKE_KEY);
    expect(r.out).not.toContain('sk_test_');
  });
});

describe('runPayoutProbe US account guard', () => {
  it.each([
    ['country not US', { usCountry: 'GB' }],
    ['transfers not active', { usTransfers: 'inactive' as const }],
  ])('%s → exit 2 and no transfer', async (_name, opts) => {
    const r = await run([`--us-account=${US}`], opts);
    expect(r.code).toBe(2);
    expect(r.out).toContain('No transfer made.');
    expect(r.transfersCreate).not.toHaveBeenCalled();
  });
});

describe('runPayoutProbe unexpected Stripe error', () => {
  it('prints the step, type and code only and exits 1', async () => {
    const fake = fakeClient();
    fake.client.paymentIntents.create = vi.fn(async () => {
      throw invalidRequest('parameter_unknown', `secret detail ${FAKE_KEY}`);
    });
    const lines: string[] = [];
    const code = await runPayoutProbe([`--us-account=${US}`], {
      env: { STRIPE_SECRET_KEY: FAKE_KEY },
      createClient: () => fake.client,
      write: (l) => lines.push(l),
      runId: 'run1',
    });
    expect(code).toBe(1);
    expect(lines.at(-1)).toBe('Step 3 failed: type=invalid_request_error code=parameter_unknown');
    expect(lines.join('\n')).not.toContain(FAKE_KEY);
  });
});

describe('runPayoutProbe charge settling and low balance', () => {
  it('polls the charge until its balance transaction appears', async () => {
    const fake = fakeClient({ chargeTxnLate: 2 });
    const lines: string[] = [];
    const sleep = vi.fn(async () => undefined);
    const code = await runPayoutProbe([`--us-account=${US}`], {
      env: { STRIPE_SECRET_KEY: FAKE_KEY },
      createClient: () => fake.client,
      write: (l) => lines.push(l),
      runId: 'run1',
      sleep,
    });
    expect(code).toBe(0);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(fake.calls.filter((c) => c === 'charges.retrieve:ch_1')).toHaveLength(3);
    expect(lines.join('\n')).toContain('balance_txn=txn_ch_1 type=charge');
  });

  it('explains a platform balance below the transfer and exits 1', async () => {
    const r = await run([`--us-account=${US}`], { startAvailable: -12_000 });
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      "The platform's available USD balance (-7000) is below the transfer (2000). Rerun with a larger --amount.",
    );
    expect(r.lines.at(-1)).toBe(
      'Step 6 failed: type=invalid_request_error code=balance_insufficient',
    );
  });
});

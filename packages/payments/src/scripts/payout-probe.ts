import Stripe from 'stripe';
import { z } from 'zod';
import { assertTestStripeKey, type StripeClient } from '../provider/stripe-client.js';

/**
 * Test-mode payout probe (plan/45 PO-T1, batch P0). Proves the "separate charges and transfers" money flow
 * before the payouts phase builds on it: platform country/currency, a charge with funds available at once,
 * a transfer to a Ready US Express account, idempotent replay, a partial reversal, a non-US transfer attempt
 * and an over-balance transfer attempt. Prints ids, amounts and statuses only — never keys, names or bank data.
 *
 * Exit codes: 0 done, 1 bad input / key / unexpected error, 2 the US account cannot take transfers.
 */

const acctIdSchema = z.string().regex(/^acct_[A-Za-z0-9]+$/, 'must look like acct_…');

export const payoutProbeArgsSchema = z
  .object({
    'us-account': acctIdSchema,
    'non-us-account': acctIdSchema.optional(),
    amount: z.coerce.number().int().min(100).max(100_000).default(5000),
  })
  .strict();

export type PayoutProbeArgs = z.infer<typeof payoutProbeArgsSchema>;

export const PAYOUT_PROBE_USAGE =
  'Usage: stripe:payout-probe --us-account=acct_… [--non-us-account=acct_…] [--amount=5000 (minor units, 100–100000)]';

/** Share of the charge moved to the US account (step 6) and share of that transfer reversed (step 8). */
export const PROBE_TRANSFER_PERCENT = 40;
export const PROBE_REVERSAL_PERCENT = 25;
/** Step 11 asks for this much more than the platform's available USD balance. */
export const PROBE_OVER_BALANCE_EXTRA_MINOR = 100_000;
/** Step 10 transfer size to the non-US account. */
export const PROBE_NON_US_AMOUNT_MINOR = 100;

export interface PayoutProbeDeps {
  env: Readonly<Record<string, string | undefined>>;
  createClient(secretKey: string): StripeClient;
  write(line: string): void;
  runId: string;
  /** Waits between polls for the charge's balance transaction (tests pass a no-op). */
  sleep?(ms: number): Promise<void>;
}

/** Stripe can attach the charge's balance transaction a moment after the payment succeeds. */
export const PROBE_CHARGE_POLL_ATTEMPTS = 10;
export const PROBE_CHARGE_POLL_MS = 1500;

export function parsePayoutProbeArgs(
  argv: readonly string[],
): { ok: true; args: PayoutProbeArgs } | { ok: false; error: string } {
  const raw: Record<string, string> = {};
  for (const arg of argv) {
    const match = /^--([a-z-]+)=(.*)$/.exec(arg);
    if (!match || match[1] === undefined || match[2] === undefined) {
      return { ok: false, error: `Unknown argument: ${arg}` };
    }
    raw[match[1]] = match[2];
  }
  const parsed = payoutProbeArgsSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.join('.') ?? 'arguments';
    const message =
      issue?.code === 'unrecognized_keys' ? issue.message : `--${field} ${issue?.message ?? ''}`;
    return { ok: false, error: message };
  }
  return { ok: true, args: parsed.data };
}

export function percentOf(amountMinor: number, percent: number): number {
  return Math.floor((amountMinor * percent) / 100);
}

function usd(entries: ReadonlyArray<{ amount: number; currency: string }>): number {
  return entries.filter((e) => e.currency === 'usd').reduce((sum, e) => sum + e.amount, 0);
}

function idOf(ref: string | { id: string } | null | undefined): string | null {
  if (ref === null || ref === undefined) return null;
  return typeof ref === 'string' ? ref : ref.id;
}

function stripeErrorLine(err: Stripe.errors.StripeError): string {
  return `type=${err.rawType ?? err.type} code=${err.code ?? 'none'}`;
}

class ProbeStepError extends Error {
  constructor(
    readonly step: number,
    readonly detail: string,
  ) {
    super(`Step ${step} failed: ${detail}`);
  }
}

function need<T>(member: T | undefined, name: string): T {
  if (member === undefined) throw new Error(`Stripe client has no ${name}`);
  return member;
}

interface ProbeSummary {
  platformCountry: string;
  platformCurrency: string;
  usTransferOk: boolean;
  idempotent: boolean | null;
  reversalBalanceTxnType: string | null;
  nonUsResult: string;
  overBalanceResult: string;
}

export async function runPayoutProbe(
  argv: readonly string[],
  deps: PayoutProbeDeps,
): Promise<number> {
  const { write } = deps;
  const parsed = parsePayoutProbeArgs(argv);
  if (!parsed.ok) {
    write(parsed.error);
    write(PAYOUT_PROBE_USAGE);
    return 1;
  }
  const args = parsed.args;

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
  const runId = deps.runId;
  let step = 0;
  try {
    const accounts = need(client.accounts, 'accounts');
    const balance = need(client.balance, 'balance');
    const transfers = need(client.transfers, 'transfers');
    const balanceTxns = need(client.balanceTransactions, 'balanceTransactions');
    const retrieveTxn = need(balanceTxns.retrieve, 'balanceTransactions.retrieve');
    const charges = need(client.charges, 'charges');

    step = 1;
    const platform = await need(accounts.retrievePlatform, 'accounts.retrievePlatform')();
    const platformCountry = platform.country ?? 'unknown';
    const platformCurrency = platform.default_currency ?? 'unknown';
    write(
      `1. Platform account: ${platform.id} country=${platformCountry} currency=${platformCurrency} charges_enabled=${String(platform.charges_enabled)}`,
    );

    step = 2;
    const before = await balance.retrieve();
    write(
      `2. Platform balance before (USD minor): available=${usd(before.available)} pending=${usd(before.pending)}`,
    );

    step = 3;
    const pi = await client.paymentIntents.create(
      {
        amount: args.amount,
        currency: 'usd',
        payment_method: 'pm_card_bypassPending',
        allowed_payment_method_types: ['card'],
        confirm: true,
        metadata: { probe: runId },
      },
      { idempotencyKey: `probe:pi:${runId}` },
    );
    const chargeId = idOf(pi.latest_charge);
    if (pi.status !== 'succeeded' || chargeId === null) {
      throw new ProbeStepError(3, `payment status=${pi.status}`);
    }
    const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    let charge = await charges.retrieve(chargeId);
    for (
      let i = 1;
      i < PROBE_CHARGE_POLL_ATTEMPTS && idOf(charge.balance_transaction) === null;
      i++
    ) {
      await sleep(PROBE_CHARGE_POLL_MS);
      charge = await charges.retrieve(chargeId);
    }
    const chargeTxnId = idOf(charge.balance_transaction);
    const chargeTxn = chargeTxnId === null ? null : await retrieveTxn(chargeTxnId);
    write(
      `3. Charge: pi=${pi.id} charge=${chargeId} amount=${args.amount} balance_txn=${chargeTxnId ?? 'none'} type=${chargeTxn?.type ?? 'none'} fee=${chargeTxn?.fee ?? 'none'}`,
    );

    step = 4;
    const after = await balance.retrieve();
    write(
      `4. Platform balance after (USD minor): available=${usd(after.available)} pending=${usd(after.pending)}`,
    );

    step = 5;
    const us = await accounts.retrieve(args['us-account']);
    const usTransfers = us.capabilities?.transfers ?? 'none';
    const usCard = us.capabilities?.card_payments ?? 'none';
    write(
      `5. US account: ${us.id} country=${us.country ?? 'unknown'} payouts_enabled=${String(us.payouts_enabled)} transfers=${usTransfers} card_payments=${usCard}`,
    );
    if (us.country !== 'US' || usTransfers !== 'active') {
      write(
        `   Stop: the US account must have country US and transfers active (got country=${us.country ?? 'unknown'}, transfers=${usTransfers}). No transfer made.`,
      );
      return 2;
    }

    step = 6;
    const transferAmount = percentOf(args.amount, PROBE_TRANSFER_PERCENT);
    const transferParams: Stripe.TransferCreateParams = {
      amount: transferAmount,
      currency: 'usd',
      destination: us.id,
      transfer_group: `probe-${runId}`,
      metadata: { probe: runId },
    };
    const transferKey = `probe:tr:${runId}`;
    let transfer: Stripe.Transfer;
    try {
      transfer = await transfers.create(transferParams, { idempotencyKey: transferKey });
    } catch (err) {
      if (err instanceof Stripe.errors.StripeError && err.code === 'balance_insufficient') {
        write(
          `   The platform's available USD balance (${usd(after.available)}) is below the transfer (${transferAmount}). Rerun with a larger --amount.`,
        );
      }
      throw err;
    }
    const transferTxnId = idOf(transfer.balance_transaction);
    const transferTxn = transferTxnId === null ? null : await retrieveTxn(transferTxnId);
    write(
      `6. Transfer: ${transfer.id} amount=${transfer.amount} balance_txn=${transferTxnId ?? 'none'} type=${transferTxn?.type ?? 'none'} txn_amount=${transferTxn?.amount ?? 'none'} fee=${transferTxn?.fee ?? 'none'}`,
    );

    step = 7;
    const replay = await transfers.create(transferParams, { idempotencyKey: transferKey });
    const idempotent = replay.id === transfer.id;
    write(`7. Same request again: ${replay.id} same_transfer=${idempotent ? 'yes' : 'no'}`);

    step = 8;
    const reversalAmount = percentOf(transfer.amount, PROBE_REVERSAL_PERCENT);
    const reversal = await transfers.createReversal(
      transfer.id,
      { amount: reversalAmount, metadata: { probe: runId } },
      { idempotencyKey: `probe:rev:${runId}` },
    );
    const reversalTxnId = idOf(reversal.balance_transaction);
    const reversalTxn = reversalTxnId === null ? null : await retrieveTxn(reversalTxnId);
    const reversalType = reversalTxn?.type ?? null;
    write(
      `8. Reversal: ${reversal.id} amount=${reversal.amount} balance_txn=${reversalTxnId ?? 'none'} type=${reversalType ?? 'none'}`,
    );

    step = 9;
    const connected = await balance.retrieve({ stripeAccount: us.id });
    write(
      `9. US account balance (USD minor): available=${usd(connected.available)} pending=${usd(connected.pending)}`,
    );

    step = 10;
    let nonUsResult = 'not run';
    const nonUsId = args['non-us-account'];
    if (nonUsId !== undefined) {
      const nonUs = await accounts.retrieve(nonUsId);
      try {
        const t = await transfers.create(
          {
            amount: PROBE_NON_US_AMOUNT_MINOR,
            currency: 'usd',
            destination: nonUs.id,
            transfer_group: `probe-${runId}`,
            metadata: { probe: runId },
          },
          { idempotencyKey: `probe:tr-nonus:${runId}` },
        );
        nonUsResult = `transfer ok ${t.id}`;
      } catch (err) {
        if (!(err instanceof Stripe.errors.StripeError)) throw err;
        nonUsResult = `refused ${stripeErrorLine(err)} message=${err.message}`;
      }
      write(
        `10. Non-US account: ${nonUs.id} country=${nonUs.country ?? 'unknown'} transfers=${nonUs.capabilities?.transfers ?? 'none'} -> ${nonUsResult}`,
      );
    } else {
      write('10. Non-US account: not given, skipped');
    }

    step = 11;
    const now = await balance.retrieve();
    const overAmount = usd(now.available) + PROBE_OVER_BALANCE_EXTRA_MINOR;
    let overBalanceResult: string;
    try {
      const t = await transfers.create(
        {
          amount: overAmount,
          currency: 'usd',
          destination: us.id,
          transfer_group: `probe-${runId}`,
          metadata: { probe: runId },
        },
        { idempotencyKey: `probe:tr-over:${runId}` },
      );
      const back = await transfers.createReversal(
        t.id,
        { amount: t.amount, metadata: { probe: runId } },
        { idempotencyKey: `probe:rev-over:${runId}` },
      );
      overBalanceResult = `unexpected success ${t.id}, fully reversed ${back.id}`;
    } catch (err) {
      if (!(err instanceof Stripe.errors.StripeError)) throw err;
      overBalanceResult = `refused ${stripeErrorLine(err)}`;
    }
    write(`11. Over-balance transfer of ${overAmount}: ${overBalanceResult}`);

    step = 12;
    const summary: ProbeSummary = {
      platformCountry,
      platformCurrency,
      usTransferOk: true,
      idempotent,
      reversalBalanceTxnType: reversalType,
      nonUsResult,
      overBalanceResult,
    };
    write('12. Summary');
    write(`   platform: ${summary.platformCountry} / ${summary.platformCurrency}`);
    write(`   US transfer ok: ${summary.usTransferOk ? 'yes' : 'no'}`);
    write(`   idempotent replay: ${summary.idempotent ? 'yes' : 'no'}`);
    write(`   reversal balance transaction type: ${summary.reversalBalanceTxnType ?? 'none'}`);
    write(`   non-US transfer: ${summary.nonUsResult}`);
    write(`   over-balance transfer: ${summary.overBalanceResult}`);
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

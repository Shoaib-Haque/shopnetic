import { randomUUID } from 'node:crypto';
import { createStripeClient } from '../provider/stripe-client.js';
import { runPayoutProbe } from './payout-probe.js';

/**
 * Opt-in live Stripe test-mode payout probe (plan/45 PO-T1, batch P0). Moves TEST money only.
 * Run (owner or Claude, on review): pnpm --filter @shopnetic/payments stripe:payout-probe --us-account=acct_…
 */
void runPayoutProbe(process.argv.slice(2), {
  env: process.env,
  createClient: createStripeClient,
  write: (line) => process.stdout.write(`${line}\n`),
  runId: randomUUID().slice(0, 8),
}).then((code) => {
  process.exitCode = code;
});

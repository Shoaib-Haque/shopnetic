import { randomUUID } from 'node:crypto';
import { createStripeClient } from '../provider/stripe-client.js';
import { runReturnProbe } from './return-probe.js';

/**
 * Opt-in Stripe Returns probe for test mode (plan/47 RT0). Creates test PaymentIntent, refunds, and tax records only.
 * Run (owner or Claude, on review): pnpm --filter @shopnetic/payments stripe:return-probe
 */
void runReturnProbe({
  env: process.env,
  createClient: createStripeClient,
  write: (line) => process.stdout.write(`${line}\n`),
  runId: randomUUID().slice(0, 8),
}).then((code) => {
  process.exitCode = code;
});

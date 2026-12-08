import { randomUUID } from 'node:crypto';
import { createStripeClient } from '../provider/stripe-client.js';
import { runTaxProbe } from './tax-probe.js';

/**
 * Opt-in Stripe Tax probe for test mode (plan/33 TX-T1, batch TX0). Creates test tax records only.
 * Run (owner or Claude, on review, after stripe:tax-setup): pnpm --filter @shopnetic/payments stripe:tax-probe
 */
void runTaxProbe(process.argv.slice(2), {
  env: process.env,
  createClient: createStripeClient,
  write: (line) => process.stdout.write(`${line}\n`),
  runId: randomUUID().slice(0, 8),
}).then((code) => {
  process.exitCode = code;
});

import { randomUUID } from 'node:crypto';
import { createStripeClient } from '../provider/stripe-client.js';
import { runDigitalProbe } from './digital-probe.js';

/**
 * Opt-in Stripe probe for digital goods in test mode (plan/51 DG0). Makes test holds and tax
 * calculations only. Run: pnpm --filter @shopnetic/payments stripe:digital-probe
 */
void runDigitalProbe({
  env: process.env,
  createClient: createStripeClient,
  write: (line) => process.stdout.write(`${line}\n`),
  runId: randomUUID().slice(0, 8),
}).then((code) => {
  process.exitCode = code;
});

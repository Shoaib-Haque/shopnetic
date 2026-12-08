import { createStripeClient } from '../provider/stripe-client.js';
import { runTaxSetup } from './tax-setup.js';

/**
 * Opt-in Stripe Tax setup for test mode (plan/33 TX-T2, batch TX0).
 * Run (owner or Claude, on review): pnpm --filter @shopnetic/payments stripe:tax-setup [--dry-run] [--line1=… --city=… --state=TX --postal-code=78701]
 */
void runTaxSetup(process.argv.slice(2), {
  env: process.env,
  createClient: createStripeClient,
  write: (line) => process.stdout.write(`${line}\n`),
}).then((code) => {
  process.exitCode = code;
});

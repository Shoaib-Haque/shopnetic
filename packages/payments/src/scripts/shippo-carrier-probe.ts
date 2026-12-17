import { randomUUID } from 'node:crypto';
import { runCarrierProbe } from './carrier-probe.js';

/**
 * Opt-in Shippo probe for test mode (plan/50 SH4a step 1). Buys and voids test labels only.
 * Run (owner or Claude): pnpm --filter @shopnetic/payments carrier:probe
 */
void runCarrierProbe({
  env: process.env,
  write: (line) => process.stdout.write(`${line}\n`),
  runId: randomUUID().slice(0, 8),
}).then((code) => {
  process.exitCode = code;
});

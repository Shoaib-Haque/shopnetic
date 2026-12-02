import { randomUUID } from 'node:crypto';
import { createStripeClient } from '../provider/stripe-client.js';
import { StripePaymentProvider } from '../provider/stripe-provider.js';

/**
 * Opt-in live Stripe test-mode smoke script (plan/44 SP-T35).
 * Run: STRIPE_SECRET_KEY=sk_test_... pnpm --filter @shopnetic/payments stripe:smoke
 */
async function main(): Promise<void> {
  const secretKey = process.env['STRIPE_SECRET_KEY'];
  if (!secretKey) {
    throw new Error('STRIPE_SECRET_KEY is required (must start with sk_test_)');
  }
  if (!secretKey.trim().startsWith('sk_test_')) {
    throw new Error('Refusing to run stripe:smoke without an sk_test_ key');
  }

  const client = createStripeClient(secretKey);
  const provider = new StripePaymentProvider(client);
  const runId = randomUUID().slice(0, 8);

  const customerId = await provider.createCustomer(
    `smoke-${runId}`,
    `smoke+${runId}@shopnetic.local`,
  );
  process.stdout.write(`1. Customer created: ${customerId}\n`);

  const auth1 = await provider.authorize({
    subOrderId: `smoke-sub1-${runId}`,
    amountMinor: 2704n,
    currency: 'USD',
    customerRef: customerId,
    paymentMethodRef: 'pm_card_visa',
    idempotencyKey: `smoke:auth1:${runId}`,
  });
  if (auth1.status !== 'authorized') {
    throw new Error(`Expected authorized, got ${auth1.status}`);
  }
  process.stdout.write(
    `2. Hold 1 authorized: ${auth1.providerRef} expires: ${auth1.authExpiresAt.toISOString()}\n`,
  );

  const cap = await provider.capture({
    providerRef: auth1.providerRef,
    amountMinor: 2704n,
    currency: 'USD',
    idempotencyKey: `smoke:cap1:${runId}`,
  });
  if (cap.status !== 'succeeded') {
    throw new Error(`Expected capture succeeded, got ${cap.status}`);
  }
  process.stdout.write(
    `3. Captured: ${cap.providerRef} chargeRef: ${cap.chargeRef ?? 'null'} feeMinor: ${cap.feeMinor?.toString() ?? 'null'}\n`,
  );

  const ref = await provider.refund({
    providerRef: cap.chargeRef ?? cap.providerRef,
    amountMinor: 500n,
    currency: 'USD',
    idempotencyKey: `smoke:ref1:${runId}`,
  });
  if (ref.status !== 'succeeded') {
    throw new Error(`Expected refund succeeded, got ${ref.status}`);
  }
  process.stdout.write(`4. Partial refund (500): ${ref.providerRef}\n`);

  const auth2 = await provider.authorize({
    subOrderId: `smoke-sub2-${runId}`,
    amountMinor: 1500n,
    currency: 'USD',
    customerRef: customerId,
    paymentMethodRef: 'pm_card_visa',
    idempotencyKey: `smoke:auth2:${runId}`,
  });
  if (auth2.status !== 'authorized') {
    throw new Error(`Expected authorized 2, got ${auth2.status}`);
  }
  const voidRes = await provider.void({
    providerRef: auth2.providerRef,
    idempotencyKey: `smoke:void2:${runId}`,
  });
  if (voidRes.status !== 'succeeded') {
    throw new Error(`Expected void succeeded, got ${voidRes.status}`);
  }
  process.stdout.write(`5. Hold 2 created & voided: ${auth2.providerRef}\n`);
}

void main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});

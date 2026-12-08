import { describe, expect, it } from 'vitest';
import { loadApiEnv } from './env.js';

const base = { NODE_ENV: 'development', DATABASE_URL: 'postgresql://localhost:5433/test' };

describe('loadApiEnv tax provider (plan/33 TX-D3)', () => {
  it('defaults to the fake provider in development', () => {
    expect(loadApiEnv(base).TAX_PROVIDER).toBe('fake');
  });

  it('needs a Stripe key for stripe_tax', () => {
    expect(() => loadApiEnv({ ...base, TAX_PROVIDER: 'stripe_tax' })).toThrow(
      'STRIPE_SECRET_KEY is required when TAX_PROVIDER=stripe_tax',
    );
    expect(
      loadApiEnv({ ...base, TAX_PROVIDER: 'stripe_tax', STRIPE_SECRET_KEY: 'sk_test_dummy' })
        .TAX_PROVIDER,
    ).toBe('stripe_tax');
  });

  it('refuses the fake provider in production', () => {
    expect(() =>
      loadApiEnv({
        ...base,
        NODE_ENV: 'production',
        PAYMENT_PROVIDER: 'stripe',
        STRIPE_SECRET_KEY: 'sk_test_dummy',
        STORAGE_HMAC_SECRET: 'x'.repeat(32),
        TAX_PROVIDER: 'fake',
      }),
    ).toThrow('TAX_PROVIDER=fake must not be used in production');
  });
});

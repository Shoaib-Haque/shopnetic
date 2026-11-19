import { describe, expect, it } from 'vitest';
import { FakePaymentProvider } from './fake-payment-provider.service.js';

describe('FakePaymentProvider', () => {
  const provider = new FakePaymentProvider();

  it('authorizes pm_card_visa', async () => {
    const res = await provider.authorize({
      subOrderId: 'sub_123',
      amountMinor: 2500n,
      currency: 'USD',
      paymentMethodRef: 'pm_card_visa',
      idempotencyKey: 'key_1',
    });

    expect(res.status).toBe('authorized');
    if (res.status === 'authorized') {
      expect(res.providerRef).toMatch(/^fake_auth_/);
      expect(res.authExpiresAt.getTime()).toBeGreaterThan(Date.now());
    }
  });

  it('declines pm_card_chargeDeclined with card_declined', async () => {
    const res = await provider.authorize({
      subOrderId: 'sub_123',
      amountMinor: 2500n,
      currency: 'USD',
      paymentMethodRef: 'pm_card_chargeDeclined',
      idempotencyKey: 'key_2',
    });

    expect(res.status).toBe('declined');
    if (res.status === 'declined') {
      expect(res.declineCode).toBe('card_declined');
    }
  });

  it('declines pm_card_insufficientFunds with insufficient_funds', async () => {
    const res = await provider.authorize({
      subOrderId: 'sub_123',
      amountMinor: 2500n,
      currency: 'USD',
      paymentMethodRef: 'pm_card_insufficientFunds',
      idempotencyKey: 'key_3',
    });

    expect(res.status).toBe('declined');
    if (res.status === 'declined') {
      expect(res.declineCode).toBe('insufficient_funds');
    }
  });

  it('voids an authorized providerRef', async () => {
    await provider.void('fake_auth_abc');
    expect(provider.voidedRefs.has('fake_auth_abc')).toBe(true);
  });

  it('refuses to boot when NODE_ENV=production', () => {
    const orig = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const prodProvider = new FakePaymentProvider();
      expect(() => prodProvider.onModuleInit()).toThrow(
        /Refusing to boot FakePaymentProvider in production/,
      );
    } finally {
      process.env.NODE_ENV = orig;
    }
  });
});

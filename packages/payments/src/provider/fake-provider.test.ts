import { describe, expect, it } from 'vitest';
import { createPaymentProvider, FakePaymentProvider } from './fake-provider.js';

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

  it('requires_action for pm_card_authenticationRequired and authorizes on getAuthorization', async () => {
    const res = await provider.authorize({
      subOrderId: 'sub_123',
      amountMinor: 2500n,
      currency: 'USD',
      paymentMethodRef: 'pm_card_authenticationRequired',
      idempotencyKey: 'key_3ds',
    });

    expect(res.status).toBe('requires_action');
    if (res.status === 'requires_action') {
      expect(res.providerRef).toMatch(/^fake_auth_3ds_/);
      expect(res.clientSecret).toMatch(/^fake_secret_/);
      const after = await provider.getAuthorization(res.providerRef);
      expect(after.status).toBe('authorized');
    }
  });

  it('voids an authorized providerRef', async () => {
    await provider.void({ providerRef: 'fake_auth_abc', idempotencyKey: 'k' });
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

  describe('capture and refund', () => {
    const params = (providerRef: string, idempotencyKey: string) => ({
      providerRef,
      amountMinor: 100n,
      currency: 'USD',
      idempotencyKey,
    });
    async function authorized(paymentMethodRef: string): Promise<string> {
      const res = await provider.authorize({
        subOrderId: 's',
        amountMinor: 100n,
        currency: 'USD',
        paymentMethodRef,
        idempotencyKey: 'k',
      });
      return res.status === 'authorized' ? res.providerRef : '';
    }

    it('gives the same reference for the same key in another instance', async () => {
      const ref = await authorized('pm_card_visa');
      const other = new FakePaymentProvider();
      const first = await provider.capture(params(ref, 'capture:1'));
      expect(await other.capture(params(ref, 'capture:1'))).toEqual(first);
      expect(await other.capture(params(ref, 'capture:2'))).not.toEqual(first);
    });

    it('declines the capture of pm_card_captureDeclined', async () => {
      const ref = await authorized('pm_card_captureDeclined');
      expect(await provider.capture(params(ref, 'c'))).toEqual({
        status: 'failed',
        code: 'card_declined',
      });
    });

    it('captures pm_card_refundFail but refuses its refund', async () => {
      const ref = await authorized('pm_card_refundFail');
      const captured = await provider.capture(params(ref, 'c'));
      const capRef = captured.status === 'succeeded' ? captured.providerRef : '';
      expect(await provider.refund(params(capRef, 'r'))).toEqual({
        status: 'failed',
        code: 'card_closed',
      });
    });
  });

  it('createPaymentProvider refuses stripe without key, and the fake in production', () => {
    expect(() => createPaymentProvider('stripe')).toThrow(/STRIPE_SECRET_KEY/);
    const orig = process.env['NODE_ENV'];
    try {
      process.env['NODE_ENV'] = 'production';
      expect(() => createPaymentProvider('fake')).toThrow(/Refusing/);
    } finally {
      process.env['NODE_ENV'] = orig;
    }
  });
});

import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import { cardFeeJournal } from '../ledger/journals.js';
import { createPaymentProvider } from './fake-provider.js';
import { assertTestStripeKey, type StripeClient } from './stripe-client.js';
import {
  extractStripeAccountColumns,
  isStripeUnsupportedCountryError,
  mapStripeDeclineError,
  StripeIdempotencyConflictError,
  StripePaymentProvider,
} from './stripe-provider.js';

function fakeStripeClient(overrides: Partial<StripeClient> = {}): StripeClient {
  return {
    customers: {
      create: vi.fn(async () => ({ id: 'cus_123' }) as Stripe.Customer),
    },
    paymentMethods: {
      attach: vi.fn(async () => ({ id: 'pm_123' }) as Stripe.PaymentMethod),
      detach: vi.fn(async () => ({ id: 'pm_123' }) as Stripe.PaymentMethod),
    },
    paymentIntents: {
      create: vi.fn(
        async () =>
          ({
            id: 'pi_123',
            status: 'requires_capture',
            created: 1700000000,
          }) as Stripe.PaymentIntent,
      ),
      retrieve: vi.fn(
        async () =>
          ({
            id: 'pi_123',
            status: 'requires_capture',
            created: 1700000000,
          }) as Stripe.PaymentIntent,
      ),
      capture: vi.fn(
        async () =>
          ({ id: 'pi_123', status: 'succeeded', latest_charge: 'ch_123' }) as Stripe.PaymentIntent,
      ),
      cancel: vi.fn(async () => ({ id: 'pi_123', status: 'canceled' }) as Stripe.PaymentIntent),
    },
    refunds: {
      create: vi.fn(async () => ({ id: 're_123', status: 'succeeded' }) as Stripe.Refund),
    },
    ...overrides,
  };
}

function cardError(code: string, declineCode?: string): Stripe.errors.StripeCardError {
  return new Stripe.errors.StripeCardError({
    message: 'Card error',
    type: 'card_error',
    code,
    ...(declineCode ? { decline_code: declineCode } : {}),
  });
}

function invalidRequestError(
  code: string,
  paymentIntent?: Stripe.PaymentIntent,
): Stripe.errors.StripeInvalidRequestError {
  return new Stripe.errors.StripeInvalidRequestError({
    message: `Invalid request (${code})`,
    type: 'invalid_request_error',
    code,
    ...(paymentIntent ? { payment_intent: paymentIntent } : {}),
  });
}

function apiError(): Stripe.errors.StripeAPIError {
  return new Stripe.errors.StripeAPIError({
    message: 'Stripe 500',
    type: 'api_error',
  });
}

describe('Stripe key & registry guards', () => {
  it('refuses live keys and accepts test keys', () => {
    expect(() => assertTestStripeKey('sk_live_abc')).toThrow(/Live Stripe keys/);
    expect(() => assertTestStripeKey('rk_live_abc')).toThrow(/Live Stripe keys/);
    expect(() => assertTestStripeKey('invalid')).toThrow(/test-mode key/);
    expect(() => assertTestStripeKey('sk_test_123')).not.toThrow();
    expect(() => assertTestStripeKey('rk_test_123')).not.toThrow();
  });

  it('builds a registry with both fake and stripe in non-production when stripe key is set', () => {
    const reg = createPaymentProvider('stripe', {
      stripeSecretKey: 'sk_test_123',
      nodeEnv: 'development',
    });
    expect(reg.primary).toBe('stripe');
    expect(reg.defaultProvider().name).toBe('stripe');
    expect(reg.for('stripe').name).toBe('stripe');
    expect(reg.for('fake').name).toBe('fake');
  });

  it('refuses fake in production and missing key for stripe', () => {
    expect(() => createPaymentProvider('fake', { nodeEnv: 'production' })).toThrow(/Refusing/);
    expect(() => createPaymentProvider('stripe', { nodeEnv: 'development' })).toThrow(
      /STRIPE_SECRET_KEY/,
    );
  });
});

describe('StripePaymentProvider', () => {
  it('authorizes requires_capture and reads capture_before', async () => {
    const captureBefore = 1700600000;
    const client = fakeStripeClient({
      paymentIntents: {
        ...fakeStripeClient().paymentIntents,
        create: vi.fn(
          async () =>
            ({
              id: 'pi_auth_1',
              status: 'requires_capture',
              created: 1700000000,
              latest_charge: {
                id: 'ch_1',
                outcome: { risk_level: 'elevated' },
                payment_method_details: {
                  card: {
                    capture_before: captureBefore,
                    fingerprint: 'fp_1',
                    checks: { address_postal_code_check: 'fail' },
                  },
                },
              },
            }) as Stripe.PaymentIntent,
        ),
      },
    });
    const provider = new StripePaymentProvider(client);
    const res = await provider.authorize({
      subOrderId: 'sub_1',
      amountMinor: 2704n,
      currency: 'USD',
      customerRef: 'cus_1',
      paymentMethodRef: 'pm_1',
      idempotencyKey: 'idem_auth_1',
      metadata: { checkoutSessionId: 'sess_1' },
    });

    expect(res).toEqual({
      status: 'authorized',
      providerRef: 'pi_auth_1',
      authExpiresAt: new Date(captureBefore * 1000),
      // plan/55 FR-T12
      risk: { level: 'elevated', postcodeFailed: true, fingerprint: 'fp_1' },
    });
    expect(client.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 2704,
        currency: 'usd',
        capture_method: 'manual',
        customer: 'cus_1',
        payment_method: 'pm_1',
        confirm: true,
        allowed_payment_method_types: ['card'],
        metadata: { checkoutSessionId: 'sess_1' },
      }),
      { idempotencyKey: 'idem_auth_1' },
    );
  });

  it('maps requires_action to requires_action with clientSecret and re-reads via getAuthorization', async () => {
    const client = fakeStripeClient({
      paymentIntents: {
        ...fakeStripeClient().paymentIntents,
        create: vi.fn(
          async () =>
            ({
              id: 'pi_3ds',
              status: 'requires_action',
              client_secret: 'pi_3ds_secret',
              created: 1700000000,
            }) as Stripe.PaymentIntent,
        ),
        retrieve: vi.fn(
          async () =>
            ({
              id: 'pi_3ds',
              status: 'requires_capture',
              created: 1700000000,
            }) as Stripe.PaymentIntent,
        ),
      },
    });
    const provider = new StripePaymentProvider(client);
    const first = await provider.authorize({
      subOrderId: 'sub_1',
      amountMinor: 1000n,
      currency: 'USD',
      paymentMethodRef: 'pm_3ds',
      idempotencyKey: 'idem_3ds',
    });
    expect(first).toEqual({
      status: 'requires_action',
      providerRef: 'pi_3ds',
      clientSecret: 'pi_3ds_secret',
    });

    const second = await provider.getAuthorization('pi_3ds');
    expect(second.status).toBe('authorized');
  });

  it('maps card errors on authorize to declined and rethrows transient API errors', async () => {
    const client = fakeStripeClient({
      paymentIntents: {
        ...fakeStripeClient().paymentIntents,
        create: vi
          .fn()
          .mockRejectedValueOnce(cardError('card_declined', 'insufficient_funds'))
          .mockRejectedValueOnce(apiError()),
      },
    });
    const provider = new StripePaymentProvider(client);

    const declined = await provider.authorize({
      subOrderId: 'sub_1',
      amountMinor: 1000n,
      currency: 'USD',
      paymentMethodRef: 'pm_1',
      idempotencyKey: 'k1',
    });
    expect(declined).toEqual({
      status: 'declined',
      declineCode: 'insufficient_funds',
      risk: { level: null, postcodeFailed: false, fingerprint: null },
    });

    await expect(
      provider.authorize({
        subOrderId: 'sub_1',
        amountMinor: 1000n,
        currency: 'USD',
        paymentMethodRef: 'pm_1',
        idempotencyKey: 'k2',
      }),
    ).rejects.toThrow(/Stripe 500/);
  });

  it('reads the card code of a refused card, and stays quiet when it cannot (plan/55)', async () => {
    const base = fakeStripeClient();
    const retrieve = vi
      .fn()
      .mockResolvedValueOnce({ id: 'pm_1', card: { fingerprint: 'fp_1' } })
      .mockRejectedValueOnce(apiError());
    const provider = new StripePaymentProvider({
      ...base,
      paymentMethods: { ...base.paymentMethods, retrieve },
    });
    expect(await provider.cardFingerprint('pm_1')).toBe('fp_1');
    expect(await provider.cardFingerprint('pm_1')).toBeNull();
  });

  it('captures with feeMinor and chargeRef, handles null fee, and maps expired holds', async () => {
    const client = fakeStripeClient({
      paymentIntents: {
        ...fakeStripeClient().paymentIntents,
        capture: vi
          .fn()
          .mockResolvedValueOnce({
            id: 'pi_1',
            status: 'succeeded',
            latest_charge: { id: 'ch_1', balance_transaction: { fee: 108 } },
          } as Stripe.PaymentIntent)
          .mockResolvedValueOnce({
            id: 'pi_2',
            status: 'succeeded',
            latest_charge: { id: 'ch_2', balance_transaction: null },
          } as Stripe.PaymentIntent)
          .mockRejectedValueOnce(invalidRequestError('charge_expired_for_capture'))
          .mockRejectedValueOnce(apiError()),
      },
    });
    const provider = new StripePaymentProvider(client);

    const cap1 = await provider.capture({
      providerRef: 'pi_1',
      amountMinor: 2704n,
      currency: 'USD',
      idempotencyKey: 'cap:1',
    });
    expect(cap1).toEqual({
      status: 'succeeded',
      providerRef: 'pi_1',
      chargeRef: 'ch_1',
      feeMinor: 108n,
    });
    expect(client.paymentIntents.capture).toHaveBeenCalledWith(
      'pi_1',
      { amount_to_capture: 2704, expand: ['latest_charge.balance_transaction'] },
      { idempotencyKey: 'cap:1' },
    );

    const cap2 = await provider.capture({
      providerRef: 'pi_2',
      amountMinor: 1000n,
      currency: 'USD',
      idempotencyKey: 'cap:2',
    });
    expect(cap2).toEqual({
      status: 'succeeded',
      providerRef: 'pi_2',
      chargeRef: 'ch_2',
      feeMinor: null,
    });

    const expired = await provider.capture({
      providerRef: 'pi_3',
      amountMinor: 1000n,
      currency: 'USD',
      idempotencyKey: 'cap:3',
    });
    expect(expired).toEqual({ status: 'failed', code: 'authorization_expired' });

    await expect(
      provider.capture({
        providerRef: 'pi_4',
        amountMinor: 1000n,
        currency: 'USD',
        idempotencyKey: 'cap:4',
      }),
    ).rejects.toThrow(/Stripe 500/);
  });

  it('voids and treats already-canceled PI as succeeded', async () => {
    const client = fakeStripeClient({
      paymentIntents: {
        ...fakeStripeClient().paymentIntents,
        cancel: vi
          .fn()
          .mockResolvedValueOnce({ id: 'pi_1', status: 'canceled' } as Stripe.PaymentIntent)
          .mockRejectedValueOnce(
            invalidRequestError('payment_intent_unexpected_state', {
              id: 'pi_2',
              status: 'canceled',
            } as Stripe.PaymentIntent),
          )
          .mockRejectedValueOnce(invalidRequestError('resource_missing')),
      },
    });
    const provider = new StripePaymentProvider(client);

    expect(await provider.void({ providerRef: 'pi_1', idempotencyKey: 'void:1' })).toEqual({
      status: 'succeeded',
      providerRef: 'pi_1',
    });
    expect(client.paymentIntents.cancel).toHaveBeenCalledWith('pi_1', undefined, {
      idempotencyKey: 'void:1',
    });

    expect(await provider.void({ providerRef: 'pi_2', idempotencyKey: 'void:2' })).toEqual({
      status: 'succeeded',
      providerRef: 'pi_2',
    });
    expect(await provider.void({ providerRef: 'pi_3', idempotencyKey: 'void:3' })).toEqual({
      status: 'failed',
      code: 'resource_missing',
    });
  });

  it('refunds against chargeRef with idempotencyKey', async () => {
    const client = fakeStripeClient({
      refunds: {
        create: vi
          .fn()
          .mockResolvedValueOnce({ id: 're_1' } as Stripe.Refund)
          .mockRejectedValueOnce(invalidRequestError('charge_already_refunded')),
      },
    });
    const provider = new StripePaymentProvider(client);

    expect(
      await provider.refund({
        providerRef: 'ch_1',
        amountMinor: 2704n,
        currency: 'USD',
        idempotencyKey: 'ref:1',
      }),
    ).toEqual({ status: 'succeeded', providerRef: 're_1' });
    expect(client.refunds.create).toHaveBeenCalledWith(
      { charge: 'ch_1', amount: 2704 },
      { idempotencyKey: 'ref:1' },
    );

    expect(
      await provider.refund({
        providerRef: 'ch_1',
        amountMinor: 2704n,
        currency: 'USD',
        idempotencyKey: 'ref:2',
      }),
    ).toEqual({ status: 'failed', code: 'charge_already_refunded' });
  });

  it('builds a balanced card_fee journal', () => {
    const draft = cardFeeJournal('cap_1', 108n);
    expect(draft.type).toBe('card_fee');
    expect(draft.refType).toBe('capture');
    expect(draft.refId).toBe('cap_1');
    const debits = draft.lines.reduce((s, l) => s + l.debitMinor, 0n);
    const credits = draft.lines.reduce((s, l) => s + l.creditMinor, 0n);
    expect(debits).toBe(108n);
    expect(credits).toBe(108n);
  });

  it('maps StripeIdempotencyError to StripeIdempotencyConflictError and distinguishes attach decline vs transient errors', async () => {
    const idemErr = new Stripe.errors.StripeIdempotencyError({
      message: 'Keys for idempotent requests can only be used with the same parameters',
      type: 'idempotency_error',
    });
    const client = fakeStripeClient({
      paymentIntents: {
        ...fakeStripeClient().paymentIntents,
        create: vi.fn().mockRejectedValueOnce(idemErr),
      },
    });
    const provider = new StripePaymentProvider(client);
    await expect(
      provider.authorize({
        subOrderId: 'sub_1',
        amountMinor: 1000n,
        currency: 'USD',
        paymentMethodRef: 'pm_1',
        idempotencyKey: 'k_idem',
      }),
    ).rejects.toBeInstanceOf(StripeIdempotencyConflictError);

    expect(mapStripeDeclineError(cardError('card_declined', 'insufficient_funds'))).toBe(
      'insufficient_funds',
    );
    expect(mapStripeDeclineError(invalidRequestError('resource_missing'))).toBe('resource_missing');
    expect(mapStripeDeclineError(apiError())).toBeNull();
  });

  it('detects all real Stripe platform-country refusals without code or param (S4-fix M2 & S4-fix2 N1)', () => {
    const messages = [
      'Connected accounts in IN cannot be created by platforms in US. Please contact us via https://support.stripe.com/contact if you need further assistance.',
      'When requesting the `transfers` capability for accounts in GB, you must either specify the `recipient` service agreement, or request the `card_payments` capability along with `transfers`.',
      'The recipient ToS agreement is not supported for platforms in US creating accounts in GB.',
    ];
    for (const message of messages) {
      const realErr = new Stripe.errors.StripeInvalidRequestError({
        type: 'invalid_request_error',
        statusCode: 400,
        message,
      });
      expect(realErr.code).toBeUndefined();
      expect(realErr.param).toBeUndefined();
      expect(isStripeUnsupportedCountryError(realErr)).toBe(true);
    }
    expect(
      isStripeUnsupportedCountryError(
        new Stripe.errors.StripeInvalidRequestError({
          type: 'invalid_request_error',
          statusCode: 400,
          message: 'Invalid email address',
        }),
      ),
    ).toBe(false);
  });

  it('requires payouts_enabled AND card_payments + transfers active in extractStripeAccountColumns (N1)', () => {
    expect(
      extractStripeAccountColumns({
        details_submitted: true,
        payouts_enabled: true,
        capabilities: { card_payments: 'inactive', transfers: 'active' },
        requirements: { currently_due: [], past_due: [], disabled_reason: null } as never,
      }),
    ).toMatchObject({ detailsSubmitted: true, payoutsEnabled: false });

    expect(
      extractStripeAccountColumns({
        details_submitted: true,
        payouts_enabled: true,
        capabilities: { card_payments: 'active', transfers: 'active' },
        requirements: { currently_due: [], past_due: [], disabled_reason: null } as never,
      }),
    ).toMatchObject({ detailsSubmitted: true, payoutsEnabled: true });
  });

  it('requests card_payments + transfers, retries replayed-400 once, and never retries country refusals (N1, M1)', async () => {
    const replayed400 = new Stripe.errors.StripeInvalidRequestError({
      message: 'Connect is not enabled on this account.',
      type: 'invalid_request_error',
      statusCode: 400,
      headers: { 'idempotent-replayed': 'true' },
    });
    const countryErr = new Stripe.errors.StripeInvalidRequestError({
      message:
        'Connected accounts in IN cannot be created by platforms in US. Please contact us via https://support.stripe.com/contact if you need further assistance.',
      type: 'invalid_request_error',
      statusCode: 400,
    });
    const createAccount = vi
      .fn()
      .mockRejectedValueOnce(replayed400)
      .mockResolvedValueOnce({ id: 'acct_retried' } as Stripe.Account)
      .mockRejectedValueOnce(countryErr);
    const client = fakeStripeClient({
      accounts: {
        create: createAccount as never,
        retrieve: vi.fn() as never,
        createLoginLink: vi.fn() as never,
      },
    });
    const provider = new StripePaymentProvider(client);

    const acc1 = await provider.createExpressAccount({
      sellerId: 'sel_1',
      country: 'GB',
      email: 'a@example.com',
      businessType: 'company',
    });
    expect(acc1.id).toBe('acct_retried');
    expect(createAccount).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
        },
      }),
      expect.any(Object),
    );
    const key1 = (createAccount.mock.calls[0]?.[1] as { idempotencyKey: string }).idempotencyKey;
    const key1Retry = (createAccount.mock.calls[1]?.[1] as { idempotencyKey: string })
      .idempotencyKey;
    expect(key1).toMatch(/^connect:sel_1:[0-9a-f]{16}$/);
    expect(key1Retry).toMatch(new RegExp(`^${key1}:r\\d+$`));

    await expect(
      provider.createExpressAccount({
        sellerId: 'sel_in',
        country: 'IN',
        email: 'in@example.com',
        businessType: 'individual',
      }),
    ).rejects.toBe(countryErr);
    expect(createAccount).toHaveBeenCalledTimes(3);
  });

  it('hashes params into Connect idempotency key and retries once on idempotency_error (S4-fix M1)', async () => {
    const idemErr = new Stripe.errors.StripeIdempotencyError({
      message: 'Keys for idempotent requests can only be used with the same parameters',
      type: 'idempotency_error',
    });
    const createAccount = vi
      .fn()
      .mockRejectedValueOnce(idemErr)
      .mockResolvedValueOnce({ id: 'acct_retried' } as Stripe.Account)
      .mockResolvedValueOnce({ id: 'acct_email2' } as Stripe.Account);
    const client = fakeStripeClient({
      accounts: {
        create: createAccount as never,
        retrieve: vi.fn() as never,
        createLoginLink: vi.fn() as never,
      },
    });
    const provider = new StripePaymentProvider(client);

    const acc1 = await provider.createExpressAccount({
      sellerId: 'sel_1',
      country: 'US',
      email: 'a@example.com',
      businessType: 'company',
    });
    expect(acc1.id).toBe('acct_retried');
    const key1 = (createAccount.mock.calls[0]?.[1] as { idempotencyKey: string }).idempotencyKey;
    const key1Retry = (createAccount.mock.calls[1]?.[1] as { idempotencyKey: string })
      .idempotencyKey;
    expect(key1).toMatch(/^connect:sel_1:[0-9a-f]{16}$/);
    expect(key1Retry).toMatch(new RegExp(`^${key1}:r\\d+$`));

    await provider.createExpressAccount({
      sellerId: 'sel_1',
      country: 'US',
      email: 'b@example.com',
      businessType: 'company',
    });
    const key2 = (createAccount.mock.calls[2]?.[1] as { idempotencyKey: string }).idempotencyKey;
    expect(key2).toMatch(/^connect:sel_1:[0-9a-f]{16}$/);
    expect(key2).not.toBe(key1);
  });

  it('retries updateAccountCardPayments once with bucketed key on replayed 400 (S5-fix L2)', async () => {
    const replayed400 = new Stripe.errors.StripeInvalidRequestError({
      message: 'Previous error',
      type: 'invalid_request_error',
      statusCode: 400,
      headers: { 'idempotent-replayed': 'true' },
    });
    const updateAccount = vi
      .fn()
      .mockRejectedValueOnce(replayed400)
      .mockResolvedValueOnce({ id: 'acct_legacy' } as Stripe.Account);
    const client = fakeStripeClient({
      accounts: {
        create: vi.fn() as never,
        retrieve: vi.fn() as never,
        createLoginLink: vi.fn() as never,
        update: updateAccount as never,
      },
    });
    const provider = new StripePaymentProvider(client);

    const updated = await provider.updateAccountCardPayments('acct_legacy');
    expect(updated.id).toBe('acct_legacy');
    expect(updateAccount).toHaveBeenCalledTimes(2);
    const k1 = (updateAccount.mock.calls[0]?.[2] as { idempotencyKey: string }).idempotencyKey;
    const k2 = (updateAccount.mock.calls[1]?.[2] as { idempotencyKey: string }).idempotencyKey;
    expect(k1).toBe('connect-cap:acct_legacy:card_payments');
    expect(k2).toMatch(/^connect-cap:acct_legacy:card_payments:r\d+$/);
  });
});

describe('StripePaymentProvider payout calls (plan/45 PO-T13, PO-T14)', () => {
  it('reads the platform USD available balance (other currencies ignored, may be negative)', async () => {
    const provider = new StripePaymentProvider(
      fakeStripeClient({
        balance: {
          retrieve: vi.fn(
            async () =>
              ({
                available: [
                  { amount: -1500, currency: 'usd' },
                  { amount: 900, currency: 'eur' },
                ],
              }) as Stripe.Balance,
          ),
        },
      }),
    );
    expect(await provider.platformAvailableMinor()).toBe(-1500n);
  });

  it('creates a USD transfer with the payout as transfer group and the idempotency key', async () => {
    const create = vi.fn(async () => ({ id: 'tr_1' }) as Stripe.Transfer);
    const provider = new StripePaymentProvider(
      fakeStripeClient({
        transfers: {
          create,
          retrieve: vi.fn(),
          createReversal: vi.fn(),
          list: vi.fn(async () => [{ id: 'tr_9', amount: 3120 } as Stripe.Transfer]),
        },
      }),
    );
    const t = await provider.createTransfer({
      amountMinor: 3120n,
      destination: 'acct_1',
      transferGroup: 'p-1',
      sellerPayoutId: 'p-1',
      idempotencyKey: 'payout:p-1',
    });
    expect(t).toEqual({ id: 'tr_1' });
    expect(create).toHaveBeenCalledWith(
      {
        amount: 3120,
        currency: 'usd',
        destination: 'acct_1',
        transfer_group: 'p-1',
        metadata: { sellerPayoutId: 'p-1' },
      },
      { idempotencyKey: 'payout:p-1' },
    );
    expect(await provider.findTransferByGroup('p-1')).toEqual({ id: 'tr_9', amountMinor: 3120n });
  });
});

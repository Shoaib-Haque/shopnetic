import { describe, expect, it, vi } from 'vitest';
import Stripe from 'stripe';
import { deriveStripePayoutStatus } from '@shopnetic/contracts';
import {
  FakePaymentProvider,
  StripePaymentProvider,
  type PaymentProviderRegistry,
  type StripeClient,
} from '@shopnetic/payments';
import { SellerPayoutsService } from './seller-payouts.service.js';

function makeStripeRegistry(clientOverrides: Partial<StripeClient> = {}): {
  registry: PaymentProviderRegistry;
  createAccount: ReturnType<typeof vi.fn>;
  retrieveAccount: ReturnType<typeof vi.fn>;
  createAccountLink: ReturnType<typeof vi.fn>;
  createLoginLink: ReturnType<typeof vi.fn>;
} {
  const createAccount = vi.fn(async () => ({
    id: 'acct_test_1',
    details_submitted: false,
    payouts_enabled: false,
    requirements: { currently_due: ['external_account'], past_due: [], disabled_reason: null },
  }));
  const retrieveAccount = vi.fn(async () => ({
    id: 'acct_test_1',
    details_submitted: true,
    payouts_enabled: true,
    capabilities: { card_payments: 'active', transfers: 'active' },
    requirements: { currently_due: [], past_due: [], disabled_reason: null },
  }));
  const updateAccount = vi.fn(async () => ({
    id: 'acct_test_1',
    details_submitted: true,
    payouts_enabled: false,
    capabilities: { card_payments: 'pending', transfers: 'active' },
    requirements: { currently_due: ['individual.id_number'], past_due: [], disabled_reason: null },
  }));
  const createAccountLink = vi.fn(async () => ({
    url: 'https://connect.stripe.com/setup/e/test_1',
  }));
  const createLoginLink = vi.fn(async () => ({
    url: 'https://connect.stripe.com/express/test_1',
  }));

  const client: StripeClient = {
    customers: { create: vi.fn(), del: vi.fn() },
    paymentMethods: { attach: vi.fn(), detach: vi.fn() },
    paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
    refunds: { create: vi.fn(), retrieve: vi.fn() },
    accounts: {
      create: createAccount as never,
      retrieve: retrieveAccount as never,
      update: updateAccount as never,
      createLoginLink: createLoginLink as never,
    },
    accountLinks: {
      create: createAccountLink as never,
    },
    ...clientOverrides,
  };

  const stripe = new StripePaymentProvider(client);
  const registry: PaymentProviderRegistry = {
    primary: 'stripe',
    stripe,
    defaultProvider: () => stripe,
    for: () => stripe,
  };
  return { registry, createAccount, retrieveAccount, createAccountLink, createLoginLink };
}

function makeFakePrisma(sellerOverrides: Record<string, unknown> = {}) {
  const seller = {
    id: '00000000-0000-4000-8000-000000000010',
    accountId: '00000000-0000-4000-8000-000000000001',
    country: 'US',
    type: 'business' as const,
    status: 'approved',
    stripeAccountRef: null as string | null,
    stripeDetailsSubmitted: false,
    stripePayoutsEnabled: false,
    stripeRequirementsDue: [] as string[],
    stripeDisabledReason: null as string | null,
    stripeUpdatedAt: null as Date | null,
    ...sellerOverrides,
  };

  const executeRaw = vi.fn(async () => 1);
  const prisma = {
    seller: {
      findFirst: vi.fn(async () => seller),
    },
    $executeRaw: executeRaw,
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        $queryRaw: vi.fn(async () => [
          {
            stripeAccountRef: seller.stripeAccountRef,
            stripeDetailsSubmitted: seller.stripeDetailsSubmitted,
            stripePayoutsEnabled: seller.stripePayoutsEnabled,
          },
        ]),
        account: {
          findUnique: vi.fn(async () => ({ email: 'seller@shopnetic.test' })),
        },
        $executeRaw: executeRaw,
      }),
    ),
  };
  return { prisma, seller, executeRaw };
}

describe('deriveStripePayoutStatus', () => {
  it('derives all four states accurately and never treats detailsSubmitted alone as ready', () => {
    expect(
      deriveStripePayoutStatus({
        accountRef: null,
        detailsSubmitted: false,
        payoutsEnabled: false,
        disabledReason: null,
      }),
    ).toBe('not_set_up');

    expect(
      deriveStripePayoutStatus({
        accountRef: 'acct_1',
        detailsSubmitted: false,
        payoutsEnabled: false,
        disabledReason: null,
      }),
    ).toBe('setup_not_finished');

    expect(
      deriveStripePayoutStatus({
        accountRef: 'acct_1',
        detailsSubmitted: true,
        payoutsEnabled: false,
        disabledReason: null,
      }),
    ).toBe('restricted');

    expect(
      deriveStripePayoutStatus({
        accountRef: 'acct_1',
        detailsSubmitted: false,
        payoutsEnabled: false,
        disabledReason: 'requirements.past_due',
      }),
    ).toBe('setup_not_finished');

    expect(
      deriveStripePayoutStatus({
        accountRef: 'acct_1',
        detailsSubmitted: false,
        payoutsEnabled: false,
        disabledReason: 'rejected.fraud',
      }),
    ).toBe('restricted');

    expect(
      deriveStripePayoutStatus({
        accountRef: 'acct_1',
        detailsSubmitted: true,
        payoutsEnabled: true,
        disabledReason: null,
      }),
    ).toBe('ready');
  });
});

describe('SellerPayoutsService (S4)', () => {
  it('returns 409 STRIPE_NOT_ENABLED on both endpoints when PAYMENT_PROVIDER=fake', async () => {
    const fake = new FakePaymentProvider();
    const fakeRegistry: PaymentProviderRegistry = {
      primary: 'fake',
      fake,
      defaultProvider: () => fake,
      for: () => fake,
    };
    const { prisma } = makeFakePrisma();
    const svc = new SellerPayoutsService(prisma as never, undefined, fakeRegistry);

    await expect(
      svc.getStatus('00000000-0000-4000-8000-000000000001', false),
    ).rejects.toMatchObject({ code: 'STRIPE_NOT_ENABLED', status: 409 });
    await expect(svc.createLink('00000000-0000-4000-8000-000000000001')).rejects.toMatchObject({
      code: 'STRIPE_NOT_ENABLED',
      status: 409,
    });
  });

  it('rejects non-approved sellers with 403 SELLER_NOT_APPROVED', async () => {
    const { registry } = makeStripeRegistry();
    const { prisma } = makeFakePrisma({ status: 'in_review' });
    const svc = new SellerPayoutsService(prisma as never, undefined, registry);

    await expect(
      svc.getStatus('00000000-0000-4000-8000-000000000001', false),
    ).rejects.toMatchObject({ code: 'SELLER_NOT_APPROVED', status: 403 });
    await expect(svc.createLink('00000000-0000-4000-8000-000000000001')).rejects.toMatchObject({
      code: 'SELLER_NOT_APPROVED',
      status: 403,
    });
  });

  it('creates an Express account once and returns onboarding link pointing to SELLER_APP_URL', async () => {
    const { registry, createAccount, createAccountLink } = makeStripeRegistry();
    const { prisma, executeRaw } = makeFakePrisma();
    const env = { SELLER_APP_URL: 'http://localhost:3011/' } as never;
    const svc = new SellerPayoutsService(prisma as never, env, registry);

    const res = await svc.createLink('00000000-0000-4000-8000-000000000001', 'en');
    expect(res).toEqual({
      url: 'https://connect.stripe.com/setup/e/test_1',
      kind: 'onboarding',
    });
    expect(createAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'express',
        country: 'US',
        email: 'seller@shopnetic.test',
        business_type: 'company',
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
        },
        metadata: { sellerId: '00000000-0000-4000-8000-000000000010' },
      }),
      {
        idempotencyKey: expect.stringMatching(
          /^connect:00000000-0000-4000-8000-000000000010:[0-9a-f]{16}$/,
        ),
      },
    );
    expect(createAccountLink).toHaveBeenCalledWith({
      account: 'acct_test_1',
      type: 'account_onboarding',
      return_url: 'http://localhost:3011/en/balance?stripe=return',
      refresh_url: 'http://localhost:3011/en/balance?stripe=refresh',
    });
    expect(executeRaw).toHaveBeenCalledTimes(1);
  });

  it('uses the requested locale in return_url and refresh_url (S4-fix L2)', async () => {
    const { registry, createAccountLink } = makeStripeRegistry({
      accounts: {
        create: vi.fn() as never,
        retrieve: vi.fn(async () => ({
          id: 'acct_existing',
          details_submitted: false,
          payouts_enabled: false,
          capabilities: { card_payments: 'pending', transfers: 'pending' },
          requirements: { currently_due: [], past_due: [], disabled_reason: null },
        })) as never,
        update: vi.fn() as never,
        createLoginLink: vi.fn() as never,
      },
    });
    const { prisma } = makeFakePrisma({
      stripeAccountRef: 'acct_existing',
      stripeDetailsSubmitted: false,
    });
    const env = { SELLER_APP_URL: 'http://localhost:3011' } as never;
    const svc = new SellerPayoutsService(prisma as never, env, registry);

    await svc.createLink('00000000-0000-4000-8000-000000000001', 'bn');
    expect(createAccountLink).toHaveBeenCalledWith({
      account: 'acct_existing',
      type: 'account_onboarding',
      return_url: 'http://localhost:3011/bn/balance?stripe=return',
      refresh_url: 'http://localhost:3011/bn/balance?stripe=refresh',
    });
  });

  it('recovers when accounts.create fails once with 400 and next attempt hits idempotency_error (S4-fix M1)', async () => {
    const connectOffErr = new Stripe.errors.StripeInvalidRequestError({
      message: 'Connect is not enabled on this account.',
      type: 'invalid_request_error',
      statusCode: 400,
    });
    const idemErr = new Stripe.errors.StripeIdempotencyError({
      message: 'Keys for idempotent requests can only be used with the same parameters',
      type: 'idempotency_error',
    });
    const createAccount = vi
      .fn()
      .mockRejectedValueOnce(connectOffErr)
      .mockRejectedValueOnce(idemErr)
      .mockResolvedValueOnce({
        id: 'acct_recovered',
        details_submitted: false,
        payouts_enabled: false,
        requirements: { currently_due: [], past_due: [], disabled_reason: null },
      });
    const { registry } = makeStripeRegistry({
      accounts: {
        create: createAccount as never,
        retrieve: vi.fn() as never,
        createLoginLink: vi.fn() as never,
      },
    });
    const { prisma, executeRaw } = makeFakePrisma();
    const svc = new SellerPayoutsService(prisma as never, undefined, registry);

    await expect(svc.createLink('00000000-0000-4000-8000-000000000001')).rejects.toMatchObject({
      code: 'PAYMENT_PROVIDER_ERROR',
      status: 502,
    });
    expect(executeRaw).not.toHaveBeenCalled();

    const recovered = await svc.createLink('00000000-0000-4000-8000-000000000001');
    expect(recovered.kind).toBe('onboarding');
    expect(executeRaw).toHaveBeenCalledTimes(1);
  });

  it('returns Express dashboard login link when details_submitted is already true', async () => {
    const { registry, createAccount, createLoginLink } = makeStripeRegistry();
    const { prisma } = makeFakePrisma({
      stripeAccountRef: 'acct_existing',
      stripeDetailsSubmitted: true,
      stripePayoutsEnabled: true,
    });
    const svc = new SellerPayoutsService(prisma as never, undefined, registry);

    const res = await svc.createLink('00000000-0000-4000-8000-000000000001');
    expect(res).toEqual({
      url: 'https://connect.stripe.com/express/test_1',
      kind: 'dashboard',
    });
    expect(createAccount).not.toHaveBeenCalled();
    expect(createLoginLink).toHaveBeenCalledWith('acct_existing');
  });

  it('upgrades legacy transfers-only Express account to request card_payments on link click (S5 L-1)', async () => {
    const updateAccount = vi.fn(async () => ({
      id: 'acct_legacy',
      details_submitted: true,
      payouts_enabled: false,
      capabilities: { card_payments: 'pending', transfers: 'active' },
      requirements: {
        currently_due: ['individual.id_number'],
        past_due: [],
        disabled_reason: null,
      },
    }));
    const { registry, createAccountLink, createLoginLink } = makeStripeRegistry({
      accounts: {
        create: vi.fn() as never,
        retrieve: vi.fn(async () => ({
          id: 'acct_legacy',
          details_submitted: true,
          payouts_enabled: true,
          capabilities: { transfers: 'active' }, // missing card_payments
          requirements: { currently_due: [], past_due: [], disabled_reason: null },
        })) as never,
        update: updateAccount as never,
        createLoginLink: vi.fn() as never,
      },
    });
    const { prisma } = makeFakePrisma({
      stripeAccountRef: 'acct_legacy',
      stripeDetailsSubmitted: true,
      stripePayoutsEnabled: false,
    });
    const svc = new SellerPayoutsService(prisma as never, undefined, registry);

    const res = await svc.createLink('00000000-0000-4000-8000-000000000001', 'en');
    expect(updateAccount).toHaveBeenCalledWith(
      'acct_legacy',
      { capabilities: { card_payments: { requested: true } } },
      { idempotencyKey: 'connect-cap:acct_legacy:card_payments' },
    );
    expect(res.kind).toBe('onboarding');
    expect(createAccountLink).toHaveBeenCalledTimes(1);
    expect(createLoginLink).not.toHaveBeenCalled();
  });

  it('maps Stripe unsupported country error (real shape without code/param) to 422 with extra.country (S4-fix M2)', async () => {
    const countryErr = new Stripe.errors.StripeInvalidRequestError({
      message:
        'Connected accounts in PK cannot be created by platforms in US. Please contact us via https://support.stripe.com/contact if you need further assistance.',
      type: 'invalid_request_error',
      statusCode: 400,
    });
    const createAccount = vi.fn(async () => {
      throw countryErr;
    });
    const { registry } = makeStripeRegistry({
      accounts: {
        create: createAccount as never,
        retrieve: vi.fn() as never,
        createLoginLink: vi.fn() as never,
      },
    });
    const { prisma } = makeFakePrisma({ country: 'PK' });
    const svc = new SellerPayoutsService(prisma as never, undefined, registry);

    await expect(svc.createLink('00000000-0000-4000-8000-000000000001')).rejects.toMatchObject({
      code: 'STRIPE_COUNTRY_UNSUPPORTED',
      status: 422,
      extra: { country: 'PK' },
    });
    expect(createAccount).toHaveBeenCalledTimes(1);
  });

  it('rejects IN seller with 422 STRIPE_COUNTRY_UNSUPPORTED before calling Stripe (S4-fix2 L1)', async () => {
    const { registry, createAccount } = makeStripeRegistry();
    const { prisma } = makeFakePrisma({ country: 'IN' });
    const svc = new SellerPayoutsService(prisma as never, undefined, registry);

    await expect(svc.createLink('00000000-0000-4000-8000-000000000001')).rejects.toMatchObject({
      code: 'STRIPE_COUNTRY_UNSUPPORTED',
      status: 422,
      extra: { country: 'IN' },
    });
    expect(createAccount).not.toHaveBeenCalled();
  });

  it('marks submitted account as restricted when payouts_enabled=true but card_payments is inactive (N1)', async () => {
    const { registry } = makeStripeRegistry({
      accounts: {
        create: vi.fn() as never,
        retrieve: vi.fn(async () => ({
          id: 'acct_test_1',
          details_submitted: true,
          payouts_enabled: true,
          capabilities: { card_payments: 'inactive', transfers: 'active' },
          requirements: { currently_due: [], past_due: [], disabled_reason: null },
        })) as never,
        createLoginLink: vi.fn() as never,
      },
    });
    const { prisma } = makeFakePrisma({
      stripeAccountRef: 'acct_test_1',
      stripeDetailsSubmitted: true,
      stripePayoutsEnabled: false,
    });
    const svc = new SellerPayoutsService(prisma as never, undefined, registry);

    const status = await svc.getStatus('00000000-0000-4000-8000-000000000001', true);
    expect(status.payoutsEnabled).toBe(false);
    expect(status.status).toBe('restricted');
  });

  it('maps generic Stripe API errors to 502 PAYMENT_PROVIDER_ERROR', async () => {
    const { registry } = makeStripeRegistry({
      accounts: {
        create: vi.fn(async () => {
          throw new Error('Stripe network timeout');
        }) as never,
        retrieve: vi.fn() as never,
        createLoginLink: vi.fn() as never,
      },
    });
    const { prisma } = makeFakePrisma();
    const svc = new SellerPayoutsService(prisma as never, undefined, registry);

    await expect(svc.createLink('00000000-0000-4000-8000-000000000001')).rejects.toMatchObject({
      code: 'PAYMENT_PROVIDER_ERROR',
      status: 502,
    });
  });

  it('refresh=1 calls Stripe accounts.retrieve and updates columns via raw SQL', async () => {
    const { registry, retrieveAccount } = makeStripeRegistry();
    const { prisma, executeRaw } = makeFakePrisma({
      stripeAccountRef: 'acct_test_1',
      stripeDetailsSubmitted: false,
      stripePayoutsEnabled: false,
    });
    const svc = new SellerPayoutsService(prisma as never, undefined, registry);

    const status = await svc.getStatus('00000000-0000-4000-8000-000000000001', true);
    expect(retrieveAccount).toHaveBeenCalledWith('acct_test_1');
    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(status.status).toBe('ready');
    expect(status.payoutsEnabled).toBe(true);
    expect(status.detailsSubmitted).toBe(true);
  });
});

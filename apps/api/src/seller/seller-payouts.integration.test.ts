import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@shopnetic/db';
import {
  StripePaymentProvider,
  type PaymentProviderRegistry,
  type StripeClient,
} from '@shopnetic/payments';
import { SellerPayoutsService } from './seller-payouts.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('SellerPayoutsService (S4 integration)', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('parallel createLink calls create only 1 Express account and preserve seller.updated_at', async () => {
    const accountId = randomUUID();
    const sellerId = randomUUID();
    await prisma.account.create({
      data: {
        id: accountId,
        email: `s4-${accountId.slice(0, 8)}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const createdSeller = await prisma.seller.create({
      data: {
        id: sellerId,
        accountId,
        legalName: 'S4 Parallel Test Co',
        type: 'business',
        country: 'US',
        status: 'approved',
      },
    });

    const createAccount = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 25));
      return {
        id: `acct_par_${sellerId.slice(0, 8)}`,
        details_submitted: false,
        payouts_enabled: false,
        requirements: { currently_due: ['external_account'], past_due: [], disabled_reason: null },
      };
    });
    const retrieveAccount = vi.fn(async () => ({
      id: `acct_par_${sellerId.slice(0, 8)}`,
      details_submitted: true,
      payouts_enabled: true,
      capabilities: { card_payments: 'active', transfers: 'active' },
      requirements: { currently_due: [], past_due: [], disabled_reason: null },
    }));
    const createAccountLink = vi.fn(async () => ({
      url: 'https://connect.stripe.com/setup/e/par_1',
    }));

    const client: StripeClient = {
      customers: { create: vi.fn(), del: vi.fn() },
      paymentMethods: { attach: vi.fn(), detach: vi.fn() },
      paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
      refunds: { create: vi.fn(), retrieve: vi.fn() },
      accounts: {
        create: createAccount as never,
        retrieve: retrieveAccount as never,
        createLoginLink: vi.fn() as never,
      },
      accountLinks: {
        create: createAccountLink as never,
      },
    };
    const stripe = new StripePaymentProvider(client);
    const registry: PaymentProviderRegistry = {
      primary: 'stripe',
      stripe,
      defaultProvider: () => stripe,
      for: () => stripe,
    };

    const svc = new SellerPayoutsService(prisma as never, undefined, registry);

    const [res1, res2] = await Promise.all([svc.createLink(accountId), svc.createLink(accountId)]);

    expect(res1.kind).toBe('onboarding');
    expect(res2.kind).toBe('onboarding');
    expect(createAccount).toHaveBeenCalledTimes(1);
    expect(createAccountLink).toHaveBeenCalledTimes(2);

    const afterCreate = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
    expect(afterCreate.stripeAccountRef).toBe(`acct_par_${sellerId.slice(0, 8)}`);
    expect(afterCreate.updatedAt.getTime()).toBe(createdSeller.updatedAt.getTime());

    // ?refresh=1 also preserves updated_at
    const refreshed = await svc.getStatus(accountId, true);
    expect(refreshed.status).toBe('ready');
    const afterRefresh = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
    expect(afterRefresh.updatedAt.getTime()).toBe(createdSeller.updatedAt.getTime());
  });

  it('recovers from a replayed 400 failure on retry and stores one ref without bumping updated_at (S4-fix2 M1)', async () => {
    const accountId = randomUUID();
    const sellerId = randomUUID();
    await prisma.account.create({
      data: {
        id: accountId,
        email: `s4-m1-${accountId.slice(0, 8)}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const createdSeller = await prisma.seller.create({
      data: {
        id: sellerId,
        accountId,
        legalName: 'S4 M1 Retry Co',
        type: 'business',
        country: 'GB',
        status: 'approved',
      },
    });

    const connectOffErr = new Stripe.errors.StripeInvalidRequestError({
      message: 'Connect is not enabled on this account.',
      type: 'invalid_request_error',
      statusCode: 400,
    });
    const replayed400Err = new Stripe.errors.StripeInvalidRequestError({
      message: 'Connect is not enabled on this account.',
      type: 'invalid_request_error',
      statusCode: 400,
      headers: { 'idempotent-replayed': 'true' },
    });
    const createAccount = vi
      .fn()
      .mockRejectedValueOnce(connectOffErr)
      .mockRejectedValueOnce(connectOffErr)
      .mockRejectedValueOnce(replayed400Err)
      .mockResolvedValueOnce({
        id: `acct_m1_${sellerId.slice(0, 8)}`,
        details_submitted: false,
        payouts_enabled: false,
        requirements: { currently_due: ['external_account'], past_due: [], disabled_reason: null },
      });
    const createAccountLink = vi.fn(async () => ({
      url: 'https://connect.stripe.com/setup/e/m1_retry',
    }));

    const client: StripeClient = {
      customers: { create: vi.fn(), del: vi.fn() },
      paymentMethods: { attach: vi.fn(), detach: vi.fn() },
      paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
      refunds: { create: vi.fn(), retrieve: vi.fn() },
      accounts: {
        create: createAccount as never,
        retrieve: vi.fn() as never,
        createLoginLink: vi.fn() as never,
      },
      accountLinks: {
        create: createAccountLink as never,
      },
    };
    const stripe = new StripePaymentProvider(client);
    const registry: PaymentProviderRegistry = {
      primary: 'stripe',
      stripe,
      defaultProvider: () => stripe,
      for: () => stripe,
    };

    const svc = new SellerPayoutsService(prisma as never, undefined, registry);

    await expect(svc.createLink(accountId)).rejects.toMatchObject({
      code: 'PAYMENT_PROVIDER_ERROR',
      status: 502,
    });
    const afterFail = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
    expect(afterFail.stripeAccountRef).toBeNull();

    const okRes = await svc.createLink(accountId);
    expect(okRes).toEqual({
      url: 'https://connect.stripe.com/setup/e/m1_retry',
      kind: 'onboarding',
    });
    const afterRetry = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
    expect(afterRetry.stripeAccountRef).toBe(`acct_m1_${sellerId.slice(0, 8)}`);
    expect(afterRetry.updatedAt.getTime()).toBe(createdSeller.updatedAt.getTime());
  });

  it('upgrades a legacy transfers-only account on link click without moving seller.updated_at (S5 L-1)', async () => {
    const accountId = randomUUID();
    const sellerId = randomUUID();
    const acctRef = `acct_legacy_${sellerId.slice(0, 8)}`;
    await prisma.account.create({
      data: {
        id: accountId,
        email: `s5-l1-${accountId.slice(0, 8)}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const createdSeller = await prisma.seller.create({
      data: {
        id: sellerId,
        accountId,
        legalName: 'S5 Legacy Co',
        type: 'business',
        country: 'US',
        status: 'approved',
        stripeAccountRef: acctRef,
        stripeDetailsSubmitted: true,
        stripePayoutsEnabled: false,
      },
    });

    const updateAccount = vi.fn(async () => ({
      id: acctRef,
      details_submitted: true,
      payouts_enabled: false,
      capabilities: { card_payments: 'pending', transfers: 'active' },
      requirements: {
        currently_due: ['individual.id_number'],
        past_due: [],
        disabled_reason: null,
      },
    }));
    const client: StripeClient = {
      customers: { create: vi.fn(), del: vi.fn() },
      paymentMethods: { attach: vi.fn(), detach: vi.fn() },
      paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
      refunds: { create: vi.fn(), retrieve: vi.fn() },
      accounts: {
        create: vi.fn() as never,
        retrieve: vi.fn(async () => ({
          id: acctRef,
          details_submitted: true,
          payouts_enabled: true,
          capabilities: { transfers: 'active' },
          requirements: { currently_due: [], past_due: [], disabled_reason: null },
        })) as never,
        update: updateAccount as never,
        createLoginLink: vi.fn() as never,
      },
      accountLinks: {
        create: vi.fn(async () => ({ url: 'https://connect.stripe.com/setup/e/legacy' })) as never,
      },
    };
    const stripe = new StripePaymentProvider(client);
    const registry: PaymentProviderRegistry = {
      primary: 'stripe',
      stripe,
      defaultProvider: () => stripe,
      for: () => stripe,
    };

    const svc = new SellerPayoutsService(prisma as never, undefined, registry);
    const res = await svc.createLink(accountId, 'en');
    expect(res.kind).toBe('onboarding');
    expect(updateAccount).toHaveBeenCalledTimes(1);

    const after = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
    expect(after.updatedAt.getTime()).toBe(createdSeller.updatedAt.getTime());
  });
});

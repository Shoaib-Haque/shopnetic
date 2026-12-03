import Stripe from 'stripe';

/** Pinned to the API version bundled with stripe@23.1.0 (plan/44 SP-T1). */
export const STRIPE_API_VERSION = '2026-10-28.endive' as const;

export function assertTestStripeKey(secretKey: string): void {
  const trimmed = secretKey.trim();
  if (trimmed.startsWith('sk_live_') || trimmed.startsWith('rk_live_')) {
    throw new Error('Live Stripe keys (sk_live_/rk_live_) are not allowed in this phase');
  }
  if (!trimmed.startsWith('sk_test_') && !trimmed.startsWith('rk_test_')) {
    throw new Error('STRIPE_SECRET_KEY must be a test-mode key (sk_test_ or rk_test_)');
  }
}

/**
 * Thin wrapper exposing only the Stripe SDK calls we use (plan/44 SP-T4).
 * Unit tests replace this object with a fake; no `any`, no casts.
 */
export interface StripeClient {
  customers: {
    create(
      params: Stripe.CustomerCreateParams,
      options?: Stripe.RequestOptions,
    ): Promise<Stripe.Customer>;
    del?(id: string): Promise<Stripe.DeletedCustomer>;
  };
  paymentMethods: {
    attach(id: string, params: Stripe.PaymentMethodAttachParams): Promise<Stripe.PaymentMethod>;
    detach(id: string): Promise<Stripe.PaymentMethod>;
  };
  paymentIntents: {
    create(
      params: Stripe.PaymentIntentCreateParams,
      options?: Stripe.RequestOptions,
    ): Promise<Stripe.PaymentIntent>;
    retrieve(
      id: string,
      params?: Stripe.PaymentIntentRetrieveParams,
    ): Promise<Stripe.PaymentIntent>;
    capture(
      id: string,
      params?: Stripe.PaymentIntentCaptureParams,
      options?: Stripe.RequestOptions,
    ): Promise<Stripe.PaymentIntent>;
    cancel(
      id: string,
      params?: Stripe.PaymentIntentCancelParams,
      options?: Stripe.RequestOptions,
    ): Promise<Stripe.PaymentIntent>;
  };
  refunds: {
    create(
      params: Stripe.RefundCreateParams,
      options?: Stripe.RequestOptions,
    ): Promise<Stripe.Refund>;
    retrieve?(id: string): Promise<Stripe.Refund>;
  };
  charges?: {
    retrieve(id: string, params?: Stripe.ChargeRetrieveParams): Promise<Stripe.Charge>;
  };
  disputes?: {
    retrieve(id: string, params?: Stripe.DisputeRetrieveParams): Promise<Stripe.Dispute>;
  };
  balanceTransactions?: {
    list(params: Stripe.BalanceTransactionListParams): Promise<Stripe.BalanceTransaction[]>;
  };
  accounts?: {
    create(
      params: Stripe.AccountCreateParams,
      options?: Stripe.RequestOptions,
    ): Promise<Stripe.Account>;
    retrieve(id: string): Promise<Stripe.Account>;
    update?(
      id: string,
      params: Stripe.AccountUpdateParams,
      options?: Stripe.RequestOptions,
    ): Promise<Stripe.Account>;
    createLoginLink(
      id: string,
      params?: Stripe.AccountCreateLoginLinkParams,
    ): Promise<Stripe.LoginLink>;
  };
  accountLinks?: {
    create(params: Stripe.AccountLinkCreateParams): Promise<Stripe.AccountLink>;
  };
}

export function createStripeClient(secretKey: string): StripeClient {
  assertTestStripeKey(secretKey);
  const sdk = new Stripe(secretKey.trim(), {
    apiVersion: STRIPE_API_VERSION,
    timeout: 15_000,
  });
  return {
    customers: {
      create: (params, options) => sdk.customers.create(params, options),
      del: (id) => sdk.customers.del(id),
    },
    paymentMethods: {
      attach: (id, params) => sdk.paymentMethods.attach(id, params),
      detach: (id) => sdk.paymentMethods.detach(id),
    },
    paymentIntents: {
      create: (params, options) => sdk.paymentIntents.create(params, options),
      retrieve: (id, params) => sdk.paymentIntents.retrieve(id, params),
      capture: (id, params, options) => sdk.paymentIntents.capture(id, params, options),
      cancel: (id, params, options) => sdk.paymentIntents.cancel(id, params, options),
    },
    refunds: {
      create: (params, options) => sdk.refunds.create(params, options),
      retrieve: (id) => sdk.refunds.retrieve(id),
    },
    charges: {
      retrieve: (id, params) => sdk.charges.retrieve(id, params),
    },
    disputes: {
      retrieve: (id, params) => sdk.disputes.retrieve(id, params),
    },
    balanceTransactions: {
      list: async (params) => {
        const items: Stripe.BalanceTransaction[] = [];
        for await (const bt of sdk.balanceTransactions.list({ ...params, limit: 100 })) {
          items.push(bt);
        }
        return items;
      },
    },
    accounts: {
      create: (params, options) => sdk.accounts.create(params, options),
      retrieve: (id) => sdk.accounts.retrieve(id),
      update: (id, params, options) => sdk.accounts.update(id, params, options),
      createLoginLink: (id, params) => sdk.accounts.createLoginLink(id, params),
    },
    accountLinks: {
      create: (params) => sdk.accountLinks.create(params),
    },
  };
}

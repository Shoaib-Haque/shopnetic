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
    retrieve?(id: string): Promise<Stripe.PaymentMethod>;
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
    retrieve?(id: string): Promise<Stripe.BalanceTransaction>;
  };
  /** Platform → connected account transfers (plan/45 PO-T14, PO-T33). */
  transfers?: {
    create(
      params: Stripe.TransferCreateParams,
      options?: Stripe.RequestOptions,
    ): Promise<Stripe.Transfer>;
    retrieve(id: string): Promise<Stripe.Transfer>;
    /** First page only (≤ 100); used to find the transfer of one payout by `transfer_group`. */
    list?(params: Stripe.TransferListParams): Promise<Stripe.Transfer[]>;
    createReversal(
      id: string,
      params?: Stripe.TransferCreateReversalParams,
      options?: Stripe.RequestOptions,
    ): Promise<Stripe.TransferReversal>;
  };
  /** Platform balance, or a connected account's with `{ stripeAccount }` (plan/45 PO-T13). */
  balance?: {
    retrieve(options?: Stripe.RequestOptions): Promise<Stripe.Balance>;
  };
  accounts?: {
    create(
      params: Stripe.AccountCreateParams,
      options?: Stripe.RequestOptions,
    ): Promise<Stripe.Account>;
    retrieve(id: string): Promise<Stripe.Account>;
    /** The platform's own account (plan/45 PO-T1). */
    retrievePlatform?(): Promise<Stripe.Account>;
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
  /** Stripe Tax (plan/33 TX-T1, TX-T2). Lists return every page. */
  tax?: {
    settings: {
      retrieve(): Promise<Stripe.Tax.Settings>;
      update(params: Stripe.Tax.SettingsUpdateParams): Promise<Stripe.Tax.Settings>;
    };
    registrations: {
      list(params: Stripe.Tax.RegistrationListParams): Promise<Stripe.Tax.Registration[]>;
      create(
        params: Stripe.Tax.RegistrationCreateParams,
        options?: Stripe.RequestOptions,
      ): Promise<Stripe.Tax.Registration>;
    };
    calculations: {
      create(
        params: Stripe.Tax.CalculationCreateParams,
        options?: Stripe.RequestOptions,
      ): Promise<Stripe.Tax.Calculation>;
      listLineItems(id: string): Promise<Stripe.Tax.CalculationLineItem[]>;
    };
    transactions: {
      createFromCalculation(
        params: Stripe.Tax.TransactionCreateFromCalculationParams,
        options?: Stripe.RequestOptions,
      ): Promise<Stripe.Tax.Transaction>;
      createReversal(
        params: Stripe.Tax.TransactionCreateReversalParams,
        options?: Stripe.RequestOptions,
      ): Promise<Stripe.Tax.Transaction>;
      retrieve(id: string): Promise<Stripe.Tax.Transaction>;
      listLineItems(id: string): Promise<Stripe.Tax.TransactionLineItem[]>;
    };
    codes: {
      retrieve(id: string): Promise<Stripe.TaxCode>;
      /** Every tax code (all pages; Stripe has a few hundred). */
      list(): Promise<Stripe.TaxCode[]>;
    };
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
      retrieve: (id) => sdk.paymentMethods.retrieve(id),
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
      retrieve: (id) => sdk.balanceTransactions.retrieve(id),
    },
    transfers: {
      create: (params, options) => sdk.transfers.create(params, options),
      retrieve: (id) => sdk.transfers.retrieve(id),
      list: async (params) => (await sdk.transfers.list({ limit: 100, ...params })).data,
      createReversal: (id, params, options) => sdk.transfers.createReversal(id, params, options),
    },
    balance: {
      retrieve: (options) => sdk.balance.retrieve(undefined, options),
    },
    accounts: {
      create: (params, options) => sdk.accounts.create(params, options),
      retrieve: (id) => sdk.accounts.retrieve(id),
      retrievePlatform: () => sdk.accounts.retrieve(null),
      update: (id, params, options) => sdk.accounts.update(id, params, options),
      createLoginLink: (id, params) => sdk.accounts.createLoginLink(id, params),
    },
    accountLinks: {
      create: (params) => sdk.accountLinks.create(params),
    },
    tax: {
      settings: {
        retrieve: () => sdk.tax.settings.retrieve(),
        update: (params) => sdk.tax.settings.update(params),
      },
      registrations: {
        list: async (params) => {
          const items: Stripe.Tax.Registration[] = [];
          for await (const r of sdk.tax.registrations.list({ ...params, limit: 100 }))
            items.push(r);
          return items;
        },
        create: (params, options) => sdk.tax.registrations.create(params, options),
      },
      calculations: {
        create: (params, options) => sdk.tax.calculations.create(params, options),
        listLineItems: async (id) => {
          const items: Stripe.Tax.CalculationLineItem[] = [];
          for await (const li of sdk.tax.calculations.listLineItems(id, { limit: 100 })) {
            items.push(li);
          }
          return items;
        },
      },
      transactions: {
        createFromCalculation: (params, options) =>
          sdk.tax.transactions.createFromCalculation(params, options),
        createReversal: (params, options) => sdk.tax.transactions.createReversal(params, options),
        retrieve: (id) => sdk.tax.transactions.retrieve(id),
        listLineItems: async (id) => {
          const items: Stripe.Tax.TransactionLineItem[] = [];
          for await (const li of sdk.tax.transactions.listLineItems(id, { limit: 100 })) {
            items.push(li);
          }
          return items;
        },
      },
      codes: {
        retrieve: (id) => sdk.taxCodes.retrieve(id),
        list: async () => {
          const items: Stripe.TaxCode[] = [];
          for await (const tc of sdk.taxCodes.list({ limit: 100 })) items.push(tc);
          return items;
        },
      },
    },
  };
}

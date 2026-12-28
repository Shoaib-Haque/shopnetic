import { createHash } from 'node:crypto';
import Stripe from 'stripe';
import type {
  AuthorizeParams,
  AuthorizeResult,
  CardRisk,
  OperationParams,
  OperationResult,
  PaymentProvider,
  VoidParams,
} from './provider.js';
import type { StripeClient } from './stripe-client.js';

function captureBeforeDate(pi: Stripe.PaymentIntent): Date {
  const latestCharge =
    typeof pi.latest_charge === 'object' && pi.latest_charge !== null ? pi.latest_charge : null;
  const captureBefore = latestCharge?.payment_method_details?.card?.capture_before;
  if (typeof captureBefore === 'number' && captureBefore > 0) {
    return new Date(captureBefore * 1000);
  }
  return new Date((pi.created + 7 * 24 * 60 * 60) * 1000);
}

/** plan/55 FR-T12. An unknown level stays null: it is no sign. */
function riskLevel(level: string | null | undefined): CardRisk['level'] {
  return level === 'normal' || level === 'elevated' || level === 'highest' ? level : null;
}

function chargeRisk(pi: Stripe.PaymentIntent): CardRisk {
  const charge =
    typeof pi.latest_charge === 'object' && pi.latest_charge !== null ? pi.latest_charge : null;
  const card = charge?.payment_method_details?.card;
  return {
    level: riskLevel(charge?.outcome?.risk_level),
    postcodeFailed: card?.checks?.address_postal_code_check === 'fail',
    fingerprint:
      card?.fingerprint ?? pi.last_payment_error?.payment_method?.card?.fingerprint ?? null,
  };
}

function declinedRisk(err: unknown): CardRisk {
  const fingerprint =
    err instanceof Stripe.errors.StripeCardError
      ? (err.payment_method?.card?.fingerprint ?? null)
      : null;
  return { level: null, postcodeFailed: false, fingerprint };
}

function mapPaymentIntentAuth(pi: Stripe.PaymentIntent): AuthorizeResult {
  if (pi.status === 'requires_capture') {
    return {
      status: 'authorized',
      providerRef: pi.id,
      authExpiresAt: captureBeforeDate(pi),
      risk: chargeRisk(pi),
    };
  }
  if (pi.status === 'requires_action' && pi.client_secret) {
    return {
      status: 'requires_action',
      providerRef: pi.id,
      clientSecret: pi.client_secret,
    };
  }
  return {
    status: 'declined',
    declineCode:
      pi.last_payment_error?.decline_code ?? pi.last_payment_error?.code ?? 'card_declined',
    risk: chargeRisk(pi),
  };
}

export class StripeIdempotencyConflictError extends Error {
  readonly code = 'STRIPE_IDEMPOTENCY_CONFLICT' as const;
  constructor(message: string) {
    super(`Stripe idempotency conflict: ${message}`);
    this.name = 'StripeIdempotencyConflictError';
  }
}

export function isStripeUnsupportedCountryError(err: unknown): boolean {
  if (!(err instanceof Stripe.errors.StripeInvalidRequestError)) {
    return false;
  }
  if (err.code === 'country_unsupported') {
    return true;
  }
  if (err.param === 'country') {
    return true;
  }
  if (/cannot be created by platforms in/i.test(err.message)) {
    return true;
  }
  if (/when requesting the\s+`?transfers`?\s+capability for accounts in/i.test(err.message)) {
    return true;
  }
  if (/recipient tos agreement is not supported for platforms in/i.test(err.message)) {
    return true;
  }
  const msg = err.message.toLowerCase();
  return msg.includes('country') && (msg.includes('not supported') || msg.includes('unsupported'));
}

export interface ExtractedStripeAccountColumns {
  detailsSubmitted: boolean;
  /**
   * Stored in `seller.seller.stripe_payouts_enabled` (plan/44 SP-T27, N1):
   * true only when Stripe reports `payouts_enabled === true` AND both
   * `capabilities.card_payments === 'active'` and `capabilities.transfers === 'active'`.
   */
  payoutsEnabled: boolean;
  requirementsDue: string[];
  disabledReason: string | null;
}

export interface StripeAccountColumnsInput {
  details_submitted?: boolean | null | undefined;
  payouts_enabled?: boolean | null | undefined;
  capabilities?:
    | {
        card_payments?: string | undefined;
        transfers?: string | undefined;
      }
    | null
    | undefined;
  requirements?:
    | {
        currently_due?: readonly string[] | null | undefined;
        past_due?: readonly string[] | null | undefined;
        disabled_reason?: string | null | undefined;
      }
    | null
    | undefined;
}

export function extractStripeAccountColumns(
  account: StripeAccountColumnsInput,
): ExtractedStripeAccountColumns {
  const currentlyDue = account.requirements?.currently_due ?? [];
  const pastDue = account.requirements?.past_due ?? [];
  const cardPaymentsActive = account.capabilities?.card_payments === 'active';
  const transfersActive = account.capabilities?.transfers === 'active';
  return {
    detailsSubmitted: Boolean(account.details_submitted),
    payoutsEnabled: Boolean(account.payouts_enabled) && cardPaymentsActive && transfersActive,
    requirementsDue: Array.from(new Set([...currentlyDue, ...pastDue])),
    disabledReason: account.requirements?.disabled_reason ?? null,
  };
}

function shouldRetryCreateExpressAccount(err: unknown): boolean {
  if (err instanceof Stripe.errors.StripeIdempotencyError) {
    return true;
  }
  if (isStripeUnsupportedCountryError(err)) {
    return false;
  }
  if (err instanceof Stripe.errors.StripeError && err.headers?.['idempotent-replayed'] === 'true') {
    return true;
  }
  if (
    err instanceof Stripe.errors.StripeInvalidRequestError &&
    err.statusCode !== undefined &&
    err.statusCode >= 400 &&
    err.statusCode < 500
  ) {
    return true;
  }
  return false;
}

export function mapStripeDeclineError(err: unknown): string | null {
  if (err instanceof Stripe.errors.StripeCardError) {
    return err.decline_code ?? err.code ?? 'card_declined';
  }
  if (err instanceof Stripe.errors.StripeInvalidRequestError) {
    return err.code ?? 'invalid_request';
  }
  return null;
}

function rethrowIfIdempotency(err: unknown): void {
  if (err instanceof Stripe.errors.StripeIdempotencyError) {
    throw new StripeIdempotencyConflictError(err.message);
  }
}

function isExpiredCaptureError(err: Stripe.errors.StripeInvalidRequestError): boolean {
  if (err.code === 'charge_expired_for_capture') return true;
  if (
    err.code === 'payment_intent_unexpected_state' &&
    (err.payment_intent?.status === 'canceled' || err.message.toLowerCase().includes('canceled'))
  ) {
    return true;
  }
  return false;
}

export interface AttachedCardDetails {
  pmRef: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  fingerprint: string | null;
}

export function isStripeResourceMissing(err: unknown): boolean {
  if (err instanceof Stripe.errors.StripeInvalidRequestError) {
    if (err.code === 'resource_missing' || err.statusCode === 404) return true;
    const msg = err.message.toLowerCase();
    return (
      msg.includes('not attached') ||
      msg.includes('already detached') ||
      msg.includes('detached from a customer') ||
      msg.includes('may not be used again') ||
      msg.includes('no such paymentmethod') ||
      msg.includes('no such customer')
    );
  }
  return false;
}

export class StripePaymentProvider implements PaymentProvider {
  readonly name = 'stripe' as const;

  constructor(private readonly client: StripeClient) {}

  async createCustomer(accountId: string, email: string): Promise<string> {
    const customer = await this.client.customers.create(
      { email, metadata: { accountId } },
      { idempotencyKey: `customer:${accountId}` },
    );
    return customer.id;
  }

  async deleteCustomer(customerRef: string): Promise<'deleted' | 'missing'> {
    if (!this.client.customers.del) {
      throw new Error('StripeClient.customers.del is not configured');
    }
    try {
      await this.client.customers.del(customerRef);
      return 'deleted';
    } catch (err: unknown) {
      if (isStripeResourceMissing(err)) {
        return 'missing';
      }
      throw err;
    }
  }

  async attachPaymentMethod(
    paymentMethodRef: string,
    customerRef: string,
  ): Promise<AttachedCardDetails | null> {
    const pm = await this.client.paymentMethods.attach(paymentMethodRef, { customer: customerRef });
    const card = pm?.card;
    if (!card?.brand || !card?.last4 || !card?.exp_month || !card?.exp_year) {
      return null;
    }
    return {
      pmRef: pm.id || paymentMethodRef,
      brand: card.brand,
      last4: card.last4,
      expMonth: card.exp_month,
      expYear: card.exp_year,
      fingerprint: card.fingerprint ?? null,
    };
  }

  /**
   * plan/55: which card it was, for a card refused while it was attached; that error does not say.
   * `null` when it cannot be read: this must never change the answer the buyer gets.
   */
  async cardFingerprint(paymentMethodRef: string): Promise<string | null> {
    try {
      const pm = await this.client.paymentMethods.retrieve?.(paymentMethodRef);
      return pm?.card?.fingerprint ?? null;
    } catch {
      return null;
    }
  }

  async retrieveChargeWithFee(
    chargeId: string,
  ): Promise<{ chargeRef: string; feeMinor: bigint | null }> {
    if (!this.client.charges) {
      throw new Error('StripeClient.charges.retrieve is not configured');
    }
    const ch = await this.client.charges.retrieve(chargeId, {
      expand: ['balance_transaction'],
    });
    const bt =
      typeof ch.balance_transaction === 'object' && ch.balance_transaction !== null
        ? ch.balance_transaction
        : null;
    const feeMinor = typeof bt?.fee === 'number' ? BigInt(bt.fee) : null;
    return { chargeRef: ch.id, feeMinor };
  }

  async retrieveDispute(disputeId: string): Promise<Stripe.Dispute> {
    if (!this.client.disputes) {
      throw new Error('StripeClient.disputes.retrieve is not configured');
    }
    return this.client.disputes.retrieve(disputeId, {
      expand: ['balance_transactions'],
    });
  }

  async retrieveRefund(refundId: string): Promise<Stripe.Refund> {
    if (!this.client.refunds.retrieve) {
      throw new Error('StripeClient.refunds.retrieve is not configured');
    }
    return this.client.refunds.retrieve(refundId);
  }

  async detachPaymentMethod(paymentMethodRef: string): Promise<'detached' | 'missing'> {
    try {
      await this.client.paymentMethods.detach(paymentMethodRef);
      return 'detached';
    } catch (err: unknown) {
      if (isStripeResourceMissing(err)) {
        return 'missing';
      }
      throw err;
    }
  }

  async authorize(params: AuthorizeParams): Promise<AuthorizeResult> {
    try {
      const pi = await this.client.paymentIntents.create(
        {
          amount: Number(params.amountMinor),
          currency: params.currency.toLowerCase(),
          capture_method: 'manual',
          ...(params.customerRef ? { customer: params.customerRef } : {}),
          payment_method: params.paymentMethodRef,
          confirm: true,
          allowed_payment_method_types: ['card'],
          ...(params.bankCheck
            ? { payment_method_options: { card: { request_three_d_secure: 'any' as const } } }
            : {}),
          metadata: params.metadata ?? { subOrderId: params.subOrderId },
          expand: ['latest_charge'],
        },
        { idempotencyKey: params.idempotencyKey },
      );
      return mapPaymentIntentAuth(pi);
    } catch (err: unknown) {
      rethrowIfIdempotency(err);
      if (isStripeResourceMissing(err)) {
        return { status: 'declined', declineCode: 'resource_missing' };
      }
      const code = mapStripeDeclineError(err);
      if (code !== null) {
        return { status: 'declined', declineCode: code, risk: declinedRisk(err) };
      }
      throw err;
    }
  }

  async getAuthorization(providerRef: string): Promise<AuthorizeResult> {
    try {
      const pi = await this.client.paymentIntents.retrieve(providerRef, {
        expand: ['latest_charge'],
      });
      return mapPaymentIntentAuth(pi);
    } catch (err: unknown) {
      rethrowIfIdempotency(err);
      if (isStripeResourceMissing(err)) {
        return { status: 'declined', declineCode: 'resource_missing' };
      }
      const code = mapStripeDeclineError(err);
      if (code !== null) {
        return { status: 'declined', declineCode: code, risk: declinedRisk(err) };
      }
      throw err;
    }
  }

  async capture(params: OperationParams): Promise<OperationResult> {
    try {
      const pi = await this.client.paymentIntents.capture(
        params.providerRef,
        {
          amount_to_capture: Number(params.amountMinor),
          expand: ['latest_charge.balance_transaction'],
        },
        { idempotencyKey: params.idempotencyKey },
      );
      const latestCharge =
        typeof pi.latest_charge === 'object' && pi.latest_charge !== null ? pi.latest_charge : null;
      const chargeRef =
        typeof pi.latest_charge === 'string' ? pi.latest_charge : (latestCharge?.id ?? null);
      const balanceTx =
        latestCharge &&
        typeof latestCharge.balance_transaction === 'object' &&
        latestCharge.balance_transaction !== null
          ? latestCharge.balance_transaction
          : null;
      const feeMinor =
        balanceTx && typeof balanceTx.fee === 'number' ? BigInt(balanceTx.fee) : null;
      return {
        status: 'succeeded',
        providerRef: pi.id,
        chargeRef,
        feeMinor,
      };
    } catch (err: unknown) {
      rethrowIfIdempotency(err);
      if (err instanceof Stripe.errors.StripeInvalidRequestError && isExpiredCaptureError(err)) {
        return { status: 'failed', code: 'authorization_expired' };
      }
      const code = mapStripeDeclineError(err);
      if (code !== null) {
        return { status: 'failed', code };
      }
      throw err;
    }
  }

  async void(params: VoidParams): Promise<OperationResult> {
    try {
      const pi = await this.client.paymentIntents.cancel(params.providerRef, undefined, {
        idempotencyKey: params.idempotencyKey,
      });
      return { status: 'succeeded', providerRef: pi.id };
    } catch (err: unknown) {
      rethrowIfIdempotency(err);
      if (
        err instanceof Stripe.errors.StripeInvalidRequestError &&
        err.code === 'payment_intent_unexpected_state' &&
        err.payment_intent?.status === 'canceled'
      ) {
        return { status: 'succeeded', providerRef: params.providerRef };
      }
      const code = mapStripeDeclineError(err);
      if (code !== null) {
        return { status: 'failed', code };
      }
      throw err;
    }
  }

  async refund(params: OperationParams): Promise<OperationResult> {
    try {
      const refund = await this.client.refunds.create(
        {
          charge: params.providerRef,
          amount: Number(params.amountMinor),
        },
        { idempotencyKey: params.idempotencyKey },
      );
      return { status: 'succeeded', providerRef: refund.id };
    } catch (err: unknown) {
      rethrowIfIdempotency(err);
      const code = mapStripeDeclineError(err);
      if (code !== null) {
        return { status: 'failed', code };
      }
      throw err;
    }
  }

  async createExpressAccount(params: {
    sellerId: string;
    country: string;
    email: string | null;
    businessType: 'company' | 'individual';
  }): Promise<Stripe.Account> {
    if (!this.client.accounts) {
      throw new Error('Stripe accounts client is not configured');
    }
    const capabilities = {
      card_payments: { requested: true },
      transfers: { requested: true },
    };
    const accountParams: Stripe.AccountCreateParams = {
      type: 'express',
      country: params.country,
      ...(params.email ? { email: params.email } : {}),
      business_type: params.businessType,
      capabilities,
      metadata: {
        sellerId: params.sellerId,
      },
    };
    const hash = createHash('sha256')
      .update(
        JSON.stringify({
          country: params.country,
          email: params.email ?? null,
          business_type: params.businessType,
          capabilities,
        }),
      )
      .digest('hex')
      .slice(0, 16);
    const idempotencyKey = `connect:${params.sellerId}:${hash}`;

    try {
      return await this.client.accounts.create(accountParams, { idempotencyKey });
    } catch (err: unknown) {
      if (shouldRetryCreateExpressAccount(err)) {
        const epochMinute = Math.floor(Date.now() / 60_000);
        return this.client.accounts.create(accountParams, {
          idempotencyKey: `${idempotencyKey}:r${epochMinute}`,
        });
      }
      throw err;
    }
  }

  async retrieveAccount(accountRef: string): Promise<Stripe.Account> {
    if (!this.client.accounts) {
      throw new Error('Stripe accounts client is not configured');
    }
    return this.client.accounts.retrieve(accountRef);
  }

  async createAccountLink(params: {
    accountRef: string;
    returnUrl: string;
    refreshUrl: string;
  }): Promise<Stripe.AccountLink> {
    if (!this.client.accountLinks) {
      throw new Error('Stripe accountLinks client is not configured');
    }
    return this.client.accountLinks.create({
      account: params.accountRef,
      type: 'account_onboarding',
      return_url: params.returnUrl,
      refresh_url: params.refreshUrl,
    });
  }

  async createLoginLink(accountRef: string): Promise<Stripe.LoginLink> {
    if (!this.client.accounts) {
      throw new Error('Stripe accounts client is not configured');
    }
    return this.client.accounts.createLoginLink(accountRef);
  }

  async updateAccountCardPayments(accountRef: string): Promise<Stripe.Account> {
    if (!this.client.accounts?.update) {
      throw new Error('Stripe accounts.update client is not configured');
    }
    const updateParams: Stripe.AccountUpdateParams = {
      capabilities: {
        card_payments: { requested: true },
      },
    };
    const idempotencyKey = `connect-cap:${accountRef}:card_payments`;
    try {
      return await this.client.accounts.update(accountRef, updateParams, { idempotencyKey });
    } catch (err: unknown) {
      if (shouldRetryCreateExpressAccount(err)) {
        const epochMinute = Math.floor(Date.now() / 60_000);
        return this.client.accounts.update(accountRef, updateParams, {
          idempotencyKey: `${idempotencyKey}:r${epochMinute}`,
        });
      }
      throw err;
    }
  }

  async listBalanceTransactions(
    createdGte: number,
    createdLt: number,
  ): Promise<Stripe.BalanceTransaction[]> {
    if (!this.client.balanceTransactions) {
      throw new Error('Stripe balanceTransactions client is not configured');
    }
    return this.client.balanceTransactions.list({
      created: { gte: createdGte, lt: createdLt },
      limit: 100,
    });
  }

  // ─── Seller payouts (plan/45 PO-T13, PO-T14) ─────────────────────────────

  /** Platform's available USD balance in minor units (may be below 0 in test mode). */
  async platformAvailableMinor(): Promise<bigint> {
    if (!this.client.balance) throw new Error('Stripe balance client is not configured');
    const balance = await this.client.balance.retrieve();
    return balance.available
      .filter((b) => b.currency === 'usd')
      .reduce((sum, b) => sum + BigInt(b.amount), 0n);
  }

  async createTransfer(args: {
    amountMinor: bigint;
    destination: string;
    transferGroup: string;
    sellerPayoutId: string;
    idempotencyKey: string;
  }): Promise<{ id: string }> {
    if (!this.client.transfers) throw new Error('Stripe transfers client is not configured');
    const transfer = await this.client.transfers.create(
      {
        amount: Number(args.amountMinor),
        currency: 'usd',
        destination: args.destination,
        transfer_group: args.transferGroup,
        metadata: { sellerPayoutId: args.sellerPayoutId },
      },
      { idempotencyKey: args.idempotencyKey },
    );
    return { id: transfer.id };
  }

  async findTransferByGroup(
    transferGroup: string,
  ): Promise<{ id: string; amountMinor: bigint } | null> {
    if (!this.client.transfers?.list) throw new Error('Stripe transfers.list is not configured');
    const found = await this.client.transfers.list({ transfer_group: transferGroup });
    const t = found[0];
    return t ? { id: t.id, amountMinor: BigInt(t.amount) } : null;
  }

  async retrieveTransfer(transferRef: string): Promise<Stripe.Transfer> {
    if (!this.client.transfers) throw new Error('Stripe transfers client is not configured');
    return this.client.transfers.retrieve(transferRef);
  }

  async retrieveCharge(chargeRef: string): Promise<Stripe.Charge> {
    if (!this.client.charges) {
      throw new Error('Stripe charges client is not configured');
    }
    return this.client.charges.retrieve(chargeRef, { expand: ['balance_transaction'] });
  }
}

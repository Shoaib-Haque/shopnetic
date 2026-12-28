export type PaymentProviderName = 'fake' | 'stripe';

export interface AuthorizeParams {
  subOrderId: string;
  amountMinor: bigint;
  currency: string;
  paymentMethodRef: string;
  customerRef?: string | null;
  idempotencyKey: string;
  metadata?: Record<string, string>;
  /**
   * plan/51 DG-P4, DG-T25: ask the bank check (3-D Secure) on this hold. The hold then comes back
   * `requires_action`, and the buyer finishes it in the browser. The fake provider ignores it.
   */
  bankCheck?: boolean;
}

/** plan/55 FR-T12: what the card provider says about the risk of a payment. Never sent to a buyer. */
export interface CardRisk {
  level: 'normal' | 'elevated' | 'highest' | null;
  /** The bank says the billing postcode is wrong. */
  postcodeFailed: boolean;
  /** The provider's fixed code for one card number; not the number. */
  fingerprint: string | null;
}

export type AuthorizeResult =
  | {
      status: 'authorized';
      providerRef: string;
      authExpiresAt: Date;
      risk?: CardRisk;
    }
  | {
      status: 'requires_action';
      providerRef: string;
      clientSecret: string;
    }
  | {
      status: 'declined';
      declineCode: string;
      risk?: CardRisk;
    };

/** `providerRef`: the authorization for capture and void, the charge/capture for a refund. */
export interface OperationParams {
  providerRef: string;
  amountMinor: bigint;
  currency: string;
  idempotencyKey: string;
}

export interface VoidParams {
  providerRef: string;
  idempotencyKey: string;
}

/**
 * `failed` is FINAL: the provider refused and no money moved. When the outcome is not known
 * (timeout, network, 5xx) the provider must throw; the same key is then sent again later.
 */
export type OperationResult =
  | {
      status: 'succeeded';
      providerRef: string;
      feeMinor?: bigint | null;
      chargeRef?: string | null;
    }
  | { status: 'failed'; code: string };

/** The same idempotency key must always give the same outcome, also from another process. */
export interface PaymentProvider {
  readonly name: PaymentProviderName;
  authorize(params: AuthorizeParams): Promise<AuthorizeResult>;
  getAuthorization(providerRef: string): Promise<AuthorizeResult>;
  capture(params: OperationParams): Promise<OperationResult>;
  refund(params: OperationParams): Promise<OperationResult>;
  void(params: VoidParams): Promise<OperationResult>;
}

export interface PaymentProviderRegistry {
  readonly primary: PaymentProviderName;
  readonly fake?: PaymentProvider;
  readonly stripe?: PaymentProvider;
  defaultProvider(): PaymentProvider;
  for(name: PaymentProviderName): PaymentProvider;
}

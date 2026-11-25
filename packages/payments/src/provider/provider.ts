export interface AuthorizeParams {
  subOrderId: string;
  amountMinor: bigint;
  currency: string;
  paymentMethodRef: string;
  idempotencyKey: string;
}

export type AuthorizeResult =
  | {
      status: 'authorized';
      providerRef: string;
      authExpiresAt: Date;
    }
  | {
      status: 'declined';
      declineCode: string;
    };

/** `providerRef`: the authorization for capture and void, the capture for a refund. */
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
  | { status: 'succeeded'; providerRef: string }
  | { status: 'failed'; code: string };

/** The same idempotency key must always give the same outcome, also from another process. */
export interface PaymentProvider {
  readonly name: 'fake' | 'stripe';
  authorize(params: AuthorizeParams): Promise<AuthorizeResult>;
  capture(params: OperationParams): Promise<OperationResult>;
  refund(params: OperationParams): Promise<OperationResult>;
  void(params: VoidParams): Promise<OperationResult>;
}

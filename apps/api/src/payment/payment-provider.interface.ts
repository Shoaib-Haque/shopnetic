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

export interface PaymentProvider {
  readonly name: 'fake' | 'stripe';
  authorize(params: AuthorizeParams): Promise<AuthorizeResult>;
  void(providerRef: string): Promise<void>;
}

export const PAYMENT_PROVIDER = Symbol('PaymentProvider');

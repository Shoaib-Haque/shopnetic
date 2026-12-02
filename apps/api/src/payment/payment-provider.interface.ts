export type {
  AuthorizeParams,
  AuthorizeResult,
  OperationResult,
  PaymentProvider,
  PaymentProviderRegistry,
} from '@shopnetic/payments';

export const PAYMENT_PROVIDER = Symbol('PaymentProvider');
export const PAYMENT_PROVIDER_REGISTRY = Symbol('PaymentProviderRegistry');

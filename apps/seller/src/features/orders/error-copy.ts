import { OrdersApiError } from './api';

/** Message key under `orders.errors` for a failed call. */
export function orderErrorKey(err: unknown) {
  if (!(err instanceof OrdersApiError)) return 'generic';
  switch (err.code) {
    case 'OFFLINE':
      return 'offline';
    case 'CONFLICT':
    case 'INVALID_TRANSITION':
      return 'changed';
    case 'ORDER_ON_HOLD':
      return 'paymentCheck';
    case 'PAYMENT_PENDING':
      return 'paymentPending';
    case 'ORDER_NOT_FOUND':
      return 'notFound';
    // plan/50 SH4a: carrier labels.
    case 'LABEL_NEEDED':
      return 'labelNeeded';
    case 'LABEL_PENDING':
      return 'labelPending';
    case 'CARRIER_NOT_AVAILABLE':
      return 'carrierNotAvailable';
    case 'LABEL_ADDRESS_INVALID':
      return 'labelAddressInvalid';
    case 'LABEL_SENDER_INVALID':
      return 'labelSenderInvalid';
    case 'LABEL_NO_RATE':
      return 'labelNoRate';
    case 'LABEL_TOO_EXPENSIVE':
      return 'labelTooExpensive';
    case 'LABEL_PROVIDER_DOWN':
      return 'labelProviderDown';
    case 'LABEL_ALREADY_SCANNED':
      return 'labelAlreadyScanned';
    case 'RATE_LIMITED':
      return 'rateLimited';
    case 'UNAUTHENTICATED':
      return 'signedOut';
    case 'FORBIDDEN':
      return 'forbidden';
    default:
      return 'generic';
  }
}

/** The order is not what the page shows: it must be read again. */
export function isStale(err: unknown): boolean {
  return (
    err instanceof OrdersApiError && (err.code === 'CONFLICT' || err.code === 'INVALID_TRANSITION')
  );
}

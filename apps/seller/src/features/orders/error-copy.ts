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
    case 'PAYMENT_PENDING':
      return 'paymentPending';
    case 'ORDER_NOT_FOUND':
      return 'notFound';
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

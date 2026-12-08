import Stripe from 'stripe';

/**
 * How a failed Stripe Tax call should be handled (plan/33 TX-T10):
 * - `address`: Stripe cannot place the buyer's address; the buyer must fix it (422).
 * - `transient`: network, timeout, rate limit or Stripe 5xx; retry once, then 503.
 * - `other`: anything else (bad request from our side, Stripe Tax off); no retry, 503.
 */
export type StripeTaxErrorKind = 'address' | 'transient' | 'other';

const ADDRESS_CODES = new Set(['customer_tax_location_invalid']);

export function classifyStripeTaxError(err: unknown): StripeTaxErrorKind {
  if (err instanceof Stripe.errors.StripeInvalidRequestError) {
    if (err.code !== undefined && ADDRESS_CODES.has(err.code)) return 'address';
    return 'other';
  }
  if (
    err instanceof Stripe.errors.StripeConnectionError ||
    err instanceof Stripe.errors.StripeAPIError ||
    err instanceof Stripe.errors.StripeRateLimitError
  ) {
    return 'transient';
  }
  if (err instanceof Stripe.errors.StripeError) {
    return err.statusCode !== undefined && err.statusCode >= 500 ? 'transient' : 'other';
  }
  // Timeouts and socket errors that did not come wrapped by the SDK.
  return 'transient';
}

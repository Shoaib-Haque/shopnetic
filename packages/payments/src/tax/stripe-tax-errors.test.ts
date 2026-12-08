import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { classifyStripeTaxError } from './stripe-tax-errors.js';

describe('classifyStripeTaxError', () => {
  it('treats an address Stripe cannot place as an address error', () => {
    const err = new Stripe.errors.StripeInvalidRequestError({
      type: 'invalid_request_error',
      code: 'customer_tax_location_invalid',
      message: 'location',
    });
    expect(classifyStripeTaxError(err)).toBe('address');
  });

  it('treats other bad requests as not retryable', () => {
    const err = new Stripe.errors.StripeInvalidRequestError({
      type: 'invalid_request_error',
      code: 'parameter_invalid_empty',
      message: 'bad',
    });
    expect(classifyStripeTaxError(err)).toBe('other');
  });

  it('retries network, API and rate-limit errors', () => {
    expect(
      classifyStripeTaxError(
        new Stripe.errors.StripeConnectionError({ type: 'api_error', message: 'socket' }),
      ),
    ).toBe('transient');
    expect(
      classifyStripeTaxError(
        new Stripe.errors.StripeAPIError({ type: 'api_error', message: '5xx' }),
      ),
    ).toBe('transient');
    expect(
      classifyStripeTaxError(
        new Stripe.errors.StripeRateLimitError({ type: 'rate_limit_error', message: 'slow' }),
      ),
    ).toBe('transient');
    expect(classifyStripeTaxError(new Error('ETIMEDOUT'))).toBe('transient');
  });
});

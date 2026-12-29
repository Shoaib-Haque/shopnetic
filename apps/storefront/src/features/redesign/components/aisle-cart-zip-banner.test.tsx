import { cleanup, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ZipEstimate } from '@shopnetic/contracts';
import messages from '../../../../messages/en/cart.json';

const state = vi.hoisted(() => ({
  zip: '10001' as string | null,
  fromAddress: false,
  estimate: null as ZipEstimate | null,
  failed: false,
}));
vi.mock('../use-zip-estimate', () => ({ useZipEstimate: () => state }));

import { AisleCartZipBanner } from './aisle-cart-zip-banner';
import { AisleShippingHint } from './aisle-shipping-hint';

const show = () =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <AisleCartZipBanner locale="en" />
    </NextIntlClientProvider>,
  ).container;

describe('AisleCartZipBanner', () => {
  afterEach(() => {
    cleanup();
    state.zip = '10001';
    state.fromAddress = false;
    state.estimate = null;
    state.failed = false;
  });

  it('mentions the free-shipping threshold so it agrees with the per-shop bar', () => {
    state.estimate = {
      postalCode: '10001',
      delivers: true,
      daysMin: 2,
      daysMax: 5,
      feeMinor: 499,
      freeOverMinor: 7500,
    };
    expect(show().textContent).toBe(
      'Delivering to ZIP 10001: estimated 2–5 days · from $4.99 estimated shipping per parcel (free over $75.00)',
    );
  });

  it('omits the free-shipping threshold when the zone has none', () => {
    state.estimate = {
      postalCode: '10001',
      delivers: true,
      daysMin: 2,
      daysMax: 5,
      feeMinor: 499,
      freeOverMinor: null,
    };
    expect(show().textContent).toBe(
      'Delivering to ZIP 10001: estimated 2–5 days · from $4.99 estimated shipping per parcel',
    );
  });

  it('shows not delivered when the zone does not deliver', () => {
    state.estimate = {
      postalCode: '99999',
      delivers: false,
      daysMin: null,
      daysMax: null,
      feeMinor: null,
    };
    state.zip = '99999';
    expect(show().textContent).toBe('We do not deliver to ZIP 99999 yet.');
  });

  it('AisleShippingHint asks to confirm address when a ZIP estimate already loaded', () => {
    const showHint = () =>
      render(
        <NextIntlClientProvider locale="en" messages={messages}>
          <AisleShippingHint />
        </NextIntlClientProvider>,
      ).container;

    expect(showHint().textContent).toBe(
      'Enter your address at checkout for shipping and a delivery date',
    );
    cleanup();
    state.estimate = {
      postalCode: '10001',
      delivers: true,
      daysMin: 2,
      daysMax: 5,
      feeMinor: 499,
      freeOverMinor: 7500,
    };
    expect(showHint().textContent).toBe(
      'Confirm your address at checkout for final shipping and a delivery date',
    );
  });
});

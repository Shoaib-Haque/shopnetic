import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CartShipping, ZipEstimate } from '@shopnetic/contracts';
import messages from '../../../../messages/en/cart.json';

const zip = vi.hoisted(() => ({ estimate: null as ZipEstimate | null }));
vi.mock('../use-zip-estimate', () => ({ useZipEstimate: () => zip }));

import { AisleFreeShippingBar } from './aisle-free-shipping-bar';

const shipping = (patch: Partial<CartShipping> = {}): CartShipping => ({
  delivers: true,
  feeMinor: 799,
  fullFeeMinor: 799,
  deliverBy: null,
  freeOverMinor: 7500,
  ...patch,
});
const byZip = (freeOverMinor: number | null): ZipEstimate => ({
  postalCode: '10001',
  delivers: true,
  daysMin: 2,
  daysMax: 5,
  feeMinor: 799,
  freeOverMinor,
});
const show = (address: CartShipping | null, items: number | null) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <AisleFreeShippingBar
        locale="en"
        group={{ sellerName: 'Apex', shipping: address, shippingItemsMinor: items }}
      />
    </NextIntlClientProvider>,
  ).container;

describe('AisleFreeShippingBar (plan/54 A74)', () => {
  afterEach(() => {
    cleanup();
    zip.estimate = null;
  });

  it('says what is missing from this shop, and when the limit is reached', () => {
    expect(show(shipping(), 6260).textContent).toBe('$12.40 more from Apex for free shipping');
    expect(document.querySelector('i')?.style.width).toMatch(/^83/);
    cleanup();
    expect(show(shipping({ feeMinor: 0 }), 7500).textContent).toBe(
      'You have free shipping from Apex',
    );
    expect(screen.queryByText(/more from/)).toBeNull();
  });

  it('uses the zone of the ZIP code without an address; the address wins', () => {
    zip.estimate = byZip(5000);
    expect(show(null, 4000).textContent).toBe('$10.00 more from Apex for estimated free shipping');
    cleanup();
    expect(show(null, 5000).textContent).toBe('Estimated free shipping from Apex to ZIP 10001');
    cleanup();
    expect(show(shipping(), 4000).textContent).toBe('$35.00 more from Apex for free shipping');
  });

  it('shows nothing without a place, a limit, delivery, a fee or physical items', () => {
    expect(show(null, 4000).innerHTML).toBe('');
    zip.estimate = byZip(null);
    expect(show(null, 4000).innerHTML).toBe('');
    expect(show(shipping({ freeOverMinor: null }), 4000).innerHTML).toBe('');
    expect(show(shipping({ delivers: false }), 4000).innerHTML).toBe('');
    expect(show(shipping({ feeMinor: 0, fullFeeMinor: 0 }), 4000).innerHTML).toBe('');
    expect(show(shipping(), null).innerHTML).toBe('');
  });
});

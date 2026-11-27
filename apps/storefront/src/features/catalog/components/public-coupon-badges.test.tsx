import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { PublicCouponView } from '@shopnetic/contracts';
import catalogMessages from '../../../../messages/en/catalog.json';
import { PublicCouponBadges } from './public-coupon-badges';

describe('PublicCouponBadges', () => {
  it('renders public percent and fixed coupon badges', () => {
    const coupons: PublicCouponView[] = [
      {
        id: '0193a000-0000-7000-8000-000000000001',
        code: 'WELCOME10',
        ownerType: 'platform',
        sellerId: null,
        kind: 'percent',
        percentBps: 1000,
        amountMinor: null,
        maxDiscountMinor: 2000,
        minSpendMinor: 0,
        appliesToSaleItems: false,
        endsAt: '2026-12-31T23:59:59.000Z',
      },
      {
        id: '0193a000-0000-7000-8000-000000000002',
        code: 'APEX5',
        ownerType: 'seller',
        sellerId: '0193a000-0000-7000-8000-000000000099',
        kind: 'fixed',
        percentBps: null,
        amountMinor: 500,
        maxDiscountMinor: null,
        minSpendMinor: 0,
        appliesToSaleItems: false,
        endsAt: '2026-12-31T23:59:59.000Z',
      },
    ];

    render(
      <NextIntlClientProvider locale="en" messages={catalogMessages}>
        <PublicCouponBadges coupons={coupons} locale="en" />
      </NextIntlClientProvider>,
    );

    expect(screen.getByText('Save 10% with code WELCOME10')).toBeTruthy();
    expect(screen.getByText('$5.00 off with code APEX5')).toBeTruthy();
  });

  it('renders nothing when no public coupons match', () => {
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={catalogMessages}>
        <PublicCouponBadges coupons={[]} locale="en" />
      </NextIntlClientProvider>,
    );
    expect(container.firstChild).toBeNull();
  });
});

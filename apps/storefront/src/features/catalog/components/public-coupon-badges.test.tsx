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

  it('hides non-sale coupons on sale items, formats minSpend, and keeps fractional percent (L3)', () => {
    const coupons: PublicCouponView[] = [
      {
        id: '0193a000-0000-7000-8000-000000000003',
        code: 'NOSALE10',
        ownerType: 'platform',
        sellerId: null,
        kind: 'percent',
        percentBps: 1000,
        amountMinor: null,
        maxDiscountMinor: null,
        minSpendMinor: 0,
        appliesToSaleItems: false,
        endsAt: '2026-12-31T23:59:59.000Z',
      },
      {
        id: '0193a000-0000-7000-8000-000000000004',
        code: 'FRAC125',
        ownerType: 'platform',
        sellerId: null,
        kind: 'percent',
        percentBps: 1250,
        amountMinor: null,
        maxDiscountMinor: null,
        minSpendMinor: 2000,
        appliesToSaleItems: true,
        endsAt: '2026-12-31T23:59:59.000Z',
      },
    ];

    render(
      <NextIntlClientProvider locale="en" messages={catalogMessages}>
        <PublicCouponBadges coupons={coupons} locale="en" isSalePrice />
      </NextIntlClientProvider>,
    );

    expect(screen.queryByText(/NOSALE10/)).toBeNull();
    expect(screen.getByText('Save 12.5% with code FRAC125 (on orders over $20.00)')).toBeTruthy();
  });

  it('formats free_shipping public coupon badge with minSpend (S11)', () => {
    const coupons: PublicCouponView[] = [
      {
        id: '0193a000-0000-7000-8000-000000000005',
        code: 'SHIPFREE',
        ownerType: 'platform',
        sellerId: null,
        kind: 'free_shipping',
        percentBps: null,
        amountMinor: null,
        maxDiscountMinor: null,
        minSpendMinor: 2500,
        appliesToSaleItems: false,
        endsAt: '2026-12-31T23:59:59.000Z',
      },
    ];
    render(
      <NextIntlClientProvider locale="en" messages={catalogMessages}>
        <PublicCouponBadges coupons={coupons} locale="en" />
      </NextIntlClientProvider>,
    );
    expect(
      screen.getByText('Free shipping with code SHIPFREE (on orders over $25.00)'),
    ).toBeTruthy();
  });
});

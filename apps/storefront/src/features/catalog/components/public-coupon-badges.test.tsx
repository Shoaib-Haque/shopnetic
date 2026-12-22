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

  it('hides free-shipping codes on a digital product, keeps the others (plan/51 DG-T59)', () => {
    const base: PublicCouponView = {
      id: '0193a000-0000-7000-8000-000000000006',
      code: 'SHIPFREE',
      ownerType: 'platform',
      sellerId: null,
      kind: 'free_shipping',
      percentBps: null,
      amountMinor: null,
      maxDiscountMinor: null,
      minSpendMinor: 0,
      appliesToSaleItems: true,
      endsAt: '2026-12-31T23:59:59.000Z',
    };
    const coupons: PublicCouponView[] = [
      base,
      {
        ...base,
        id: '0193a000-0000-7000-8000-000000000007',
        code: 'TEN',
        kind: 'percent',
        percentBps: 1000,
      },
    ];
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={catalogMessages}>
        <PublicCouponBadges coupons={coupons} locale="en" isDigital />
      </NextIntlClientProvider>,
    );
    expect(container.textContent).not.toContain('SHIPFREE');
    expect(container.textContent).toContain('with code TEN');
  });

  it('renders public spend tier badge with multiple steps and hides when non-sale on sale item (ST13)', () => {
    const tiers = [
      {
        id: '0193a000-0000-7000-8000-000000000010',
        ownerType: 'platform' as const,
        sellerId: null,
        name: 'Spend more, save more',
        appliesToSaleItems: false,
        steps: [
          {
            id: '0193a000-0000-7000-8000-000000000011',
            thresholdMinor: 10000,
            saveMinor: 1500,
          },
          {
            id: '0193a000-0000-7000-8000-000000000012',
            thresholdMinor: 20000,
            saveMinor: 4000,
          },
        ],
        endsAt: '2028-01-01T00:00:00.000Z',
      },
    ];
    const { rerender } = render(
      <NextIntlClientProvider locale="en" messages={catalogMessages}>
        <PublicCouponBadges coupons={[]} spendTiers={tiers} locale="en" />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText('Spend $100.00, save $15.00 · $200.00, save $40.00')).toBeTruthy();

    rerender(
      <NextIntlClientProvider locale="en" messages={catalogMessages}>
        <PublicCouponBadges coupons={[]} spendTiers={tiers} locale="en" isSalePrice />
      </NextIntlClientProvider>,
    );
    expect(screen.queryByText(/Spend \$100/)).toBeNull();
  });

  it('renders deal badges with the get product name, hidden on a sale item when the flag is off (BG13)', () => {
    const base = {
      ownerType: 'seller' as const,
      sellerId: '0193a000-0000-7000-8000-000000000020',
      appliesToSaleItems: false,
      buyProductIds: ['0193a000-0000-7000-8000-000000000021'],
      endsAt: '2028-01-01T00:00:00.000Z',
      percentBps: null,
      amountMinor: null,
    };
    const deals = [
      {
        ...base,
        id: '0193a000-0000-7000-8000-000000000022',
        name: '3 for 2',
        buyQty: 2,
        getQty: 1,
        rewardKind: 'free' as const,
        getProductIds: ['0193a000-0000-7000-8000-000000000021'],
        getProductTitle: null,
      },
      {
        ...base,
        id: '0193a000-0000-7000-8000-000000000023',
        name: 'Tee + cap',
        buyQty: 1,
        getQty: 1,
        rewardKind: 'percent' as const,
        percentBps: 5000,
        getProductIds: ['0193a000-0000-7000-8000-000000000024'],
        getProductTitle: 'Cap',
        appliesToSaleItems: true,
      },
    ];
    const { rerender } = render(
      <NextIntlClientProvider locale="en" messages={catalogMessages}>
        <PublicCouponBadges coupons={[]} deals={deals} locale="en" />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText('Buy 2, get 1 free')).toBeTruthy();
    expect(screen.getByText('Buy 1, get 1 at 50% off: Cap')).toBeTruthy();
    rerender(
      <NextIntlClientProvider locale="en" messages={catalogMessages}>
        <PublicCouponBadges coupons={[]} deals={deals} locale="en" isSalePrice />
      </NextIntlClientProvider>,
    );
    expect(screen.queryByText('Buy 2, get 1 free')).toBeNull();
    expect(screen.getByText('Buy 1, get 1 at 50% off: Cap')).toBeTruthy();
  });
});

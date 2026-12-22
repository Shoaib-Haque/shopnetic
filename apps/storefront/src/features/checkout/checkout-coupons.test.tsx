import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import {
  couponErrorCodeSchema,
  type AddressView,
  type CheckoutSessionView,
} from '@shopnetic/contracts';
import checkoutMessages from '../../../messages/en/checkout.json';
import commonMessages from '../../../messages/en/common.json';
import cartMessages from '../../../messages/en/cart.json';
import { CheckoutOrderSummary } from './components/checkout-order-summary';
import { CheckoutView } from './components/checkout-view';

const messages = { ...commonMessages, ...checkoutMessages, ...cartMessages };

const pushMock = vi.fn();
const mockRouter = { push: pushMock, replace: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
}));

const mockSessionState = {
  status: 'user' as const,
  user: { id: 'u1', email: 'buyer@shopnetic.test', role: 'buyer' },
};
vi.mock('@/features/auth/session-store', () => ({
  useSession: () => mockSessionState,
}));

vi.mock('@/features/cart/cart-store', () => ({
  cartStore: { refetchSummary: vi.fn() },
}));

const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  globalThis.fetch = originalFetch;
});

const mockAddress: AddressView = {
  id: '0193a000-0000-7000-8000-000000000010',
  accountId: '0193a000-0000-7000-8000-000000000099',
  fullName: 'Jane Buyer',
  line1: '1 Main St',
  line2: null,
  city: 'Austin',
  state: 'TX',
  postalCode: '78701',
  phone: '+15551234567',
  country: 'US',
  isDefault: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function makeSession(over: Partial<CheckoutSessionView> = {}): CheckoutSessionView {
  return {
    id: '0193a000-0000-7000-8000-000000000001',
    status: 'open',
    needsDelivery: true,
    currency: 'USD',
    pointsDiscountMinor: 0,
    points: null,
    wallet: null,
    addressId: mockAddress.id,
    address: mockAddress,
    itemsSubtotalMinor: 5000,
    discountTotalMinor: 0,
    shippingDiscountTotalMinor: 0,
    shippingTotalMinor: 500,
    taxTotalMinor: 400,
    taxStatus: 'ok',
    taxExempt: null,
    grandTotalMinor: 5900,
    paymentProvider: 'fake',
    cod: 'available',
    holdExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    orderId: null,
    appliedCoupons: [],
    appliedSpendTiers: [],
    spendTierNudges: [],
    appliedDeals: [],
    dealNudges: [],
    lines: [
      {
        id: '0193a000-0000-7000-8000-000000000020',
        productId: '0193a000-0000-7000-8000-000000000023',
        cartItemId: '0193a000-0000-7000-8000-000000000029',
        offerId: '0193a000-0000-7000-8000-000000000021',
        variantId: '0193a000-0000-7000-8000-000000000022',
        sellerId: '0193a000-0000-7000-8000-000000000024',
        sellerName: 'Apex Sellers',
        title: 'Cotton Tee',
        mediaKey: null,
        qty: 1,
        unitPriceMinor: 5000,
        listUnitPriceMinor: null,
        onSale: false,
        lineTotalMinor: 5000,
        dealDiscountMinor: 0,
        volumeBps: 0,
        campaignEntryId: null,
        campaignName: null,
        campaignPriceMinor: null,
        campaignPlatformPartMinor: 0,
        campaignSellerPartMinor: 0,
        kind: 'physical' as const,
      },
    ],
    groups: [
      {
        boxCount: 1,
        way: 'own_staff',
        kind: 'physical' as const,
        sellerId: '0193a000-0000-7000-8000-000000000024',
        sellerName: 'Apex Sellers',
        itemsSubtotalMinor: 5000,
        discountMinor: 0,
        pointsDiscountMinor: 0,
        spendTierDiscountMinor: 0,
        dealDiscountMinor: 0,
        shippingDiscountMinor: 0,
        shippingMinor: 500,
        taxMinor: 400,
        totalMinor: 5900,
        handlingDays: 2,
        delivers: true,
        fullShippingMinor: 0,
        deliverBy: null,
        lines: [
          {
            id: '0193a000-0000-7000-8000-000000000020',
            productId: '0193a000-0000-7000-8000-000000000023',
            cartItemId: '0193a000-0000-7000-8000-000000000029',
            offerId: '0193a000-0000-7000-8000-000000000021',
            variantId: '0193a000-0000-7000-8000-000000000022',
            sellerId: '0193a000-0000-7000-8000-000000000024',
            sellerName: 'Apex Sellers',
            title: 'Cotton Tee',
            mediaKey: null,
            qty: 1,
            unitPriceMinor: 5000,
            listUnitPriceMinor: null,
            onSale: false,
            lineTotalMinor: 5000,
            dealDiscountMinor: 0,
            volumeBps: 0,
            campaignEntryId: null,
            campaignName: null,
            campaignPriceMinor: null,
            campaignPlatformPartMinor: 0,
            campaignSellerPartMinor: 0,
            kind: 'physical' as const,
          },
        ],
      },
    ],
    ...over,
  };
}

describe('Checkout promo code summary', () => {
  beforeEach(() => {
    Object.defineProperty(window.navigator, 'onLine', {
      value: true,
      configurable: true,
      writable: true,
    });
  });

  it('renders applied coupon chip, Discounts line, and triggers remove', () => {
    const onApply = vi.fn().mockResolvedValue(true);
    const onRemove = vi.fn().mockResolvedValue(undefined);
    const session = makeSession({
      discountTotalMinor: 500,
      grandTotalMinor: 5400,
      appliedCoupons: [
        {
          couponId: '0193a000-0000-7000-8000-000000000030',
          code: 'WELCOME10',
          kind: 'percent',
          ownerType: 'platform',
          sellerId: null,
          discountMinor: 500,
          platformPartMinor: 500,
          sellerPartMinor: 0,
        },
      ],
    });

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <CheckoutOrderSummary
          session={session}
          locale="en"
          isPlacing={false}
          holdRemainingSeconds={600}
          holdExpired={false}
          isHoldLive
          canPlace
          isOffline={false}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          isHolding={false}
          onApplyCoupon={onApply}
          onRemoveCoupon={onRemove}
        />
      </NextIntlClientProvider>,
    );

    expect(screen.getByText('WELCOME10 -$5.00')).toBeTruthy();
    expect(screen.getByText('Discounts:')).toBeTruthy();
    expect(screen.getByText('-$5.00')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove WELCOME10' }));
    expect(onRemove).toHaveBeenCalledWith('WELCOME10');
  });

  it('prevents double-submit on rapid double-click of Apply and maps COUPON_MIN_SPEND', async () => {
    let resolveApply!: (val: Response) => void;
    const pendingApply = new Promise<Response>((res) => {
      resolveApply = res;
    });
    let applyCalls = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/checkout/sessions' && init?.method === 'POST') {
        return new Response(JSON.stringify({ data: makeSession() }), { status: 201 });
      }
      if (url === '/api/addresses') {
        return new Response(JSON.stringify({ data: [mockAddress] }), { status: 200 });
      }
      if (url.endsWith('/coupons') && init?.method === 'POST') {
        applyCalls++;
        return pendingApply;
      }
      return new Response(JSON.stringify({ data: makeSession() }), { status: 200 });
    });

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <CheckoutView locale="en" />
      </NextIntlClientProvider>,
    );

    const input = await screen.findByLabelText('Promo code');
    fireEvent.change(input, { target: { value: 'BIGSPEND' } });
    const applyBtn = screen.getByRole('button', { name: 'Apply' });

    fireEvent.click(applyBtn);
    fireEvent.click(applyBtn);

    expect(applyCalls).toBe(1);

    resolveApply(
      new Response(
        JSON.stringify({
          error: {
            type: 'about:blank',
            code: 'COUPON_MIN_SPEND',
            status: 422,
            title: 'Minimum spend not met',
            requestId: 'req-1',
            missingMinor: 1000,
            extra: { missingMinor: 1000 },
          },
        }),
        { status: 422 },
      ),
    );

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Spend $10.00 more on eligible items to use this code.',
      );
    });
    // L2: typed code remains in the promo input after an error
    expect((screen.getByLabelText('Promo code') as HTMLInputElement).value).toBe('BIGSPEND');
  });

  it('maps every code in couponErrorCodeSchema to its own localized message', async () => {
    for (const code of couponErrorCodeSchema.options) {
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/checkout/sessions' && init?.method === 'POST') {
          return new Response(JSON.stringify({ data: makeSession() }), { status: 201 });
        }
        if (url === '/api/addresses') {
          return new Response(JSON.stringify({ data: [mockAddress] }), { status: 200 });
        }
        if (url.endsWith('/coupons') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              error: {
                type: 'about:blank',
                title: 'Error',
                status: 422,
                code,
                requestId: 'req-loop',
                missingMinor: 500,
              },
            }),
            { status: 422 },
          );
        }
        return new Response(JSON.stringify({ data: makeSession() }), { status: 200 });
      });

      render(
        <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
          <CheckoutView locale="en" />
        </NextIntlClientProvider>,
      );
      const input = await screen.findByLabelText('Promo code');
      fireEvent.change(input, { target: { value: 'TESTCODE' } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

      await waitFor(() => {
        const alertText = screen.getByRole('alert').textContent ?? '';
        expect(alertText.length).toBeGreaterThan(0);
        expect(alertText).not.toContain('COUPON_');
        expect(alertText).not.toContain('Could not apply promo code');
      });
      cleanup();
    }
  });

  it('handles 409 COUPON_INVALID at place order by dropping chip and showing localized banner', async () => {
    const withChip = makeSession({
      discountTotalMinor: 500,
      grandTotalMinor: 5400,
      appliedCoupons: [
        {
          couponId: '0193a000-0000-7000-8000-000000000030',
          code: 'APEX5',
          kind: 'fixed',
          ownerType: 'seller',
          sellerId: '0193a000-0000-7000-8000-000000000024',
          discountMinor: 500,
          platformPartMinor: 0,
          sellerPartMinor: 500,
        },
      ],
    });
    const withoutChip = makeSession({
      discountTotalMinor: 0,
      grandTotalMinor: 5900,
      appliedCoupons: [],
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/checkout/sessions' && init?.method === 'POST') {
        return new Response(JSON.stringify({ data: withChip }), { status: 201 });
      }
      if (url === '/api/addresses') {
        return new Response(JSON.stringify({ data: [mockAddress] }), { status: 200 });
      }
      if (url.endsWith('/hold') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            data: { ...withChip, holdExpiresAt: new Date(Date.now() + 600_000).toISOString() },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/place') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            error: {
              type: 'https://errors.shopnetic.com/coupon_invalid',
              title: 'Conflict',
              status: 409,
              code: 'COUPON_INVALID',
              detail: 'raw internal detail should not appear',
              requestId: 'req-1',
              couponCode: 'APEX5',
              reason: 'COUPON_PAUSED',
              session: withoutChip,
            },
          }),
          { status: 409 },
        );
      }
      return new Response(JSON.stringify({ data: withChip }), { status: 200 });
    });

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <CheckoutView locale="en" />
      </NextIntlClientProvider>,
    );

    expect(await screen.findByText('APEX5 -$5.00')).toBeTruthy();

    // Advance to review step (session already has addressId, so delivery step is active)
    const delBtn = screen.queryByRole('button', { name: 'Continue to delivery' });
    if (delBtn) fireEvent.click(delBtn);
    fireEvent.click(screen.getAllByRole('button', { name: 'Continue to payment' })[0]!);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Continue to review' }))[0]!);

    await waitFor(() => {
      const btn = screen.getAllByRole('button', { name: 'Place your order' })[0];
      expect(btn).toBeTruthy();
      expect((btn as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Place your order' })[0]!);

    await waitFor(() => {
      expect(
        screen.getByText(
          'A promo code was removed or updated because it is no longer valid. Please review your new total.',
        ),
      ).toBeTruthy();
    });
    expect(screen.queryByText('APEX5 -$5.00')).toBeNull();
    expect(screen.queryByText(/raw internal detail/)).toBeNull();
  });

  it('renders free-shipping chip and Shipping discount row', () => {
    const session = makeSession({
      shippingDiscountTotalMinor: 500,
      grandTotalMinor: 5400,
      appliedCoupons: [
        {
          couponId: '0193a000-0000-7000-8000-000000000031',
          code: 'SHIPFREE',
          kind: 'free_shipping',
          ownerType: 'platform',
          sellerId: null,
          discountMinor: 500,
          platformPartMinor: 500,
          sellerPartMinor: 0,
        },
      ],
    });

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <CheckoutOrderSummary
          session={session}
          activeStep="delivery"
          locale="en"
          canContinueStep
          canPlace
          isHoldLive
          holdRemainingSeconds={600}
          isHolding={false}
          isPlacing={false}
          holdExpired={false}
          holdFailed={false}
          isOffline={false}
          onContinueStep={vi.fn()}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          onApplyCoupon={vi.fn().mockResolvedValue(true)}
          onRemoveCoupon={vi.fn().mockResolvedValue(undefined)}
        />
      </NextIntlClientProvider>,
    );

    expect(screen.getByText('SHIPFREE -$5.00')).toBeTruthy();
    expect(screen.getByText('Shipping discount:')).toBeTruthy();
  });

  it('renders applied spend tier row above code Discounts (which shows code part only) and nudge progressbar', () => {
    const session = makeSession({
      itemsSubtotalMinor: 12000,
      discountTotalMinor: 2500, // 1500 tier + 1000 code
      grandTotalMinor: 10400,
      appliedSpendTiers: [
        {
          tierId: '0193a000-0000-7000-8000-000000000040',
          name: 'Spend more, save more',
          ownerType: 'platform',
          sellerId: null,
          sellerName: null,
          thresholdMinor: 10000,
          saveMinor: 1500,
          discountMinor: 1500,
        },
      ],
      spendTierNudges: [
        {
          tierId: '0193a000-0000-7000-8000-000000000040',
          name: 'Spend more, save more',
          ownerType: 'platform',
          sellerId: null,
          sellerName: null,
          thresholdMinor: 20000,
          currentMinor: 12000,
          missingMinor: 8000,
          saveMinor: 4000,
        },
      ],
    });

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <CheckoutOrderSummary
          session={session}
          activeStep="delivery"
          locale="en"
          canContinueStep
          canPlace
          isHoldLive
          holdRemainingSeconds={600}
          isHolding={false}
          isPlacing={false}
          holdExpired={false}
          holdFailed={false}
          isOffline={false}
          onContinueStep={vi.fn()}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          onApplyCoupon={vi.fn().mockResolvedValue(true)}
          onRemoveCoupon={vi.fn().mockResolvedValue(undefined)}
        />
      </NextIntlClientProvider>,
    );

    expect(screen.getByText('Spend $100.00, save $15.00')).toBeTruthy();
    expect(screen.getByText('-$15.00')).toBeTruthy();
    expect(screen.getByText('Discounts:')).toBeTruthy();
    expect(screen.getByText('-$10.00')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('12000');
  });

  it('C4: deal row above the tier row, Discounts code only, and a nudge with a product link', () => {
    const reward = {
      buyQty: 2,
      getQty: 1,
      rewardKind: 'free' as const,
      percentBps: null,
      amountMinor: null,
    };
    const session = makeSession({
      itemsSubtotalMinor: 13192,
      discountTotalMinor: 3738, // 1299 deal + 1500 tier + 939 code
      grandTotalMinor: 10291,
      appliedDeals: [
        {
          dealId: '0193a000-0000-7000-8000-000000000050',
          name: 'Apex 3 for 2',
          ownerType: 'seller',
          sellerId: '0193a000-0000-7000-8000-000000000051',
          sellerName: 'Apex',
          ...reward,
          sets: 1,
          discountMinor: 1299,
          getLineIds: [],
        },
      ],
      appliedSpendTiers: [
        {
          tierId: '0193a000-0000-7000-8000-000000000040',
          name: 'Spend more, save more',
          ownerType: 'platform',
          sellerId: null,
          sellerName: null,
          thresholdMinor: 10000,
          saveMinor: 1500,
          discountMinor: 1500,
        },
      ],
      dealNudges: [
        {
          dealId: '0193a000-0000-7000-8000-000000000052',
          name: 'Tee + cap',
          ownerType: 'seller',
          sellerId: '0193a000-0000-7000-8000-000000000051',
          sellerName: 'Apex',
          ...reward,
          buyQty: 1,
          missingBuyQty: 0,
          missingGetQty: 1,
          getProductIds: ['0193a000-0000-7000-8000-000000000053'],
          targetProduct: {
            productId: '0193a000-0000-7000-8000-000000000053',
            title: 'Cap',
            slug: 'apex-cap',
          },
          getProductTitle: 'Cap',
        },
      ],
    });
    const { container } = render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <CheckoutOrderSummary
          session={session}
          activeStep="delivery"
          locale="en"
          canContinueStep
          canPlace
          isHoldLive
          holdRemainingSeconds={600}
          isHolding={false}
          isPlacing={false}
          holdExpired={false}
          holdFailed={false}
          isOffline={false}
          onContinueStep={vi.fn()}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          onApplyCoupon={vi.fn().mockResolvedValue(true)}
          onRemoveCoupon={vi.fn().mockResolvedValue(undefined)}
        />
      </NextIntlClientProvider>,
    );
    const text = container.textContent ?? '';
    expect(screen.getByText('Buy 2, get 1 free')).toBeTruthy();
    expect(screen.getByText('-$12.99')).toBeTruthy();
    expect(text.indexOf('Buy 2, get 1 free')).toBeLessThan(
      text.indexOf('Spend $100.00, save $15.00'),
    );
    expect(screen.getByText('-$9.39')).toBeTruthy(); // Discounts: code part only
    expect(screen.getByText('Add 1 × Cap to get it free')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View product' }).getAttribute('href')).toBe(
      '/en/p/apex-cap',
    );
  });
});

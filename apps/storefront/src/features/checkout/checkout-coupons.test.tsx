import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { CheckoutSessionView } from '@shopnetic/contracts';
import checkoutMessages from '../../../messages/en/checkout.json';
import commonMessages from '../../../messages/en/common.json';
import { CheckoutOrderSummary } from './components/checkout-order-summary';
import { CheckoutView } from './components/checkout-view';

const messages = { ...commonMessages, ...checkoutMessages };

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

const mockAddress = {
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
    currency: 'USD',
    addressId: mockAddress.id,
    address: mockAddress,
    itemsSubtotalMinor: 5000,
    discountTotalMinor: 0,
    shippingTotalMinor: 500,
    taxTotalMinor: 400,
    grandTotalMinor: 5900,
    cod: 'available',
    holdExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    orderId: null,
    appliedCoupons: [],
    lines: [
      {
        id: '0193a000-0000-7000-8000-000000000020',
        productId: '0193a000-0000-7000-8000-000000000023',
        cartItemId: 'item-1',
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
      },
    ],
    groups: [
      {
        sellerId: '0193a000-0000-7000-8000-000000000024',
        sellerName: 'Apex Sellers',
        itemsSubtotalMinor: 5000,
        discountMinor: 0,
        shippingMinor: 500,
        taxMinor: 400,
        totalMinor: 5900,
        handlingDays: 2,
        lines: [
          {
            id: '0193a000-0000-7000-8000-000000000020',
            productId: '0193a000-0000-7000-8000-000000000023',
            cartItemId: 'item-1',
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
    const onApply = vi.fn().mockResolvedValue(undefined);
    const onRemove = vi.fn().mockResolvedValue(undefined);
    const session = makeSession({
      discountTotalMinor: 500,
      grandTotalMinor: 5400,
      appliedCoupons: [
        {
          couponId: '0193a000-0000-7000-8000-000000000030',
          code: 'WELCOME10',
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
  });
});

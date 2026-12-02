import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddressView, CheckoutSessionView } from '@shopnetic/contracts';
import checkoutMessages from '../../../messages/en/checkout.json';
import { CheckoutView } from './components/checkout-view';

const mockPush = vi.fn();
const mockReplace = vi.fn();
const mockRouter = {
  push: mockPush,
  replace: mockReplace,
};

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
}));

vi.mock('@/features/auth/session-store', () => ({
  useSession: () => ({
    status: 'user',
    user: { id: 'u1', email: 'buyer@shopnetic.local', displayName: 'Buyer' },
  }),
}));

vi.mock('@/features/cart/cart-store', () => ({
  cartStore: {
    refetchSummary: vi.fn(),
  },
}));

const mockSubmit = vi.fn();
const mockCreatePaymentMethod = vi.fn();
const mockHandleNextAction = vi.fn();
const mockLoadStripe = vi.fn();
const capturedElementsOptions: unknown[] = [];
const capturedPaymentElementOptions: unknown[] = [];
let triggerLoadError = false;
let autoReady = true;

vi.mock('@stripe/stripe-js', () => ({
  loadStripe: (...args: unknown[]) => mockLoadStripe(...args),
}));

vi.mock('@stripe/react-stripe-js', async () => {
  const React = await import('react');
  return {
    Elements: ({ children, options }: { children: React.ReactNode; options?: unknown }) => {
      capturedElementsOptions.push(options);
      return <div data-testid="stripe-elements">{children}</div>;
    },
    PaymentElement: ({
      options,
      onReady,
      onLoadError,
    }: {
      options?: unknown;
      onReady?: () => void;
      onLoadError?: () => void;
    }) => {
      capturedPaymentElementOptions.push(options);
      React.useEffect(() => {
        if (triggerLoadError) {
          onLoadError?.();
        } else if (autoReady) {
          onReady?.();
        }
      }, [onReady, onLoadError]);
      return <div data-testid="stripe-payment-element" />;
    },
    useStripe: () => ({
      createPaymentMethod: mockCreatePaymentMethod,
      handleNextAction: mockHandleNextAction,
    }),
    useElements: () => ({
      submit: mockSubmit,
    }),
  };
});

const mockAddress: AddressView = {
  id: '0193a000-0000-7000-8000-000000000099',
  accountId: '0193a000-0000-7000-8000-000000000090',
  fullName: 'Jane Buyer',
  line1: '123 Market St',
  line2: null,
  city: 'San Francisco',
  state: 'CA',
  postalCode: '94105',
  country: 'US',
  phone: null,
  isDefault: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function makeStripeSession(twoSellers = true): CheckoutSessionView {
  const line1 = {
    id: '0193a000-0000-7000-8000-000000000011',
    cartItemId: '0193a000-0000-7000-8000-000000000021',
    offerId: '0193a000-0000-7000-8000-000000000031',
    sellerId: '0193a000-0000-7000-8000-000000000041',
    variantId: '0193a000-0000-7000-8000-000000000051',
    productId: '0193a000-0000-7000-8000-000000000061',
    qty: 1,
    unitPriceMinor: 2000,
    listUnitPriceMinor: 2000,
    onSale: false,
    lineTotalMinor: 2000,
    title: 'Seller A Tee',
    mediaKey: null,
    sellerName: 'Seller A',
    dealDiscountMinor: 0,
    volumeBps: 0,
  };
  const line2 = {
    id: '0193a000-0000-7000-8000-000000000012',
    cartItemId: '0193a000-0000-7000-8000-000000000022',
    offerId: '0193a000-0000-7000-8000-000000000032',
    sellerId: '0193a000-0000-7000-8000-000000000042',
    variantId: '0193a000-0000-7000-8000-000000000052',
    productId: '0193a000-0000-7000-8000-000000000062',
    qty: 1,
    unitPriceMinor: 3000,
    listUnitPriceMinor: 3000,
    onSale: false,
    lineTotalMinor: 3000,
    title: 'Seller B Mug',
    mediaKey: null,
    sellerName: 'Seller B',
    dealDiscountMinor: 0,
    volumeBps: 0,
  };
  const groups = twoSellers
    ? [
        {
          sellerId: line1.sellerId,
          sellerName: 'Seller A',
          itemsSubtotalMinor: 2000,
          shippingMinor: 499,
          taxMinor: 206,
          totalMinor: 2705,
          discountMinor: 0,
          spendTierDiscountMinor: 0,
          dealDiscountMinor: 0,
          pointsDiscountMinor: 0,
          shippingDiscountMinor: 0,
          handlingDays: 2,
          lines: [line1],
        },
        {
          sellerId: line2.sellerId,
          sellerName: 'Seller B',
          itemsSubtotalMinor: 3000,
          shippingMinor: 499,
          taxMinor: 289,
          totalMinor: 3788,
          discountMinor: 0,
          spendTierDiscountMinor: 0,
          dealDiscountMinor: 0,
          pointsDiscountMinor: 0,
          shippingDiscountMinor: 0,
          handlingDays: 2,
          lines: [line2],
        },
      ]
    : [
        {
          sellerId: line1.sellerId,
          sellerName: 'Seller A',
          itemsSubtotalMinor: 2000,
          shippingMinor: 499,
          taxMinor: 206,
          totalMinor: 2705,
          discountMinor: 0,
          spendTierDiscountMinor: 0,
          dealDiscountMinor: 0,
          pointsDiscountMinor: 0,
          shippingDiscountMinor: 0,
          handlingDays: 2,
          lines: [line1],
        },
      ];

  return {
    id: '0193a000-0000-7000-8000-000000000001',
    status: 'open',
    currency: 'USD',
    addressId: mockAddress.id,
    address: mockAddress,
    itemsSubtotalMinor: twoSellers ? 5000 : 2000,
    shippingTotalMinor: twoSellers ? 998 : 499,
    taxTotalMinor: twoSellers ? 495 : 206,
    discountTotalMinor: 0,
    shippingDiscountTotalMinor: 0,
    pointsDiscountMinor: 0,
    points: null,
    grandTotalMinor: twoSellers ? 6493 : 2705,
    paymentProvider: 'stripe',
    cod: 'available',
    holdExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    orderId: null,
    appliedCoupons: [],
    appliedSpendTiers: [],
    spendTierNudges: [],
    appliedDeals: [],
    dealNudges: [],
    groups,
    lines: twoSellers ? [line1, line2] : [line1],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function renderCheckout() {
  return render(
    <NextIntlClientProvider locale="en" messages={checkoutMessages}>
      <CheckoutView locale="en" />
    </NextIntlClientProvider>,
  );
}

describe('Checkout Stripe Payment Element & 3DS loop', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_test_mock_123';
    triggerLoadError = false;
    autoReady = true;
    capturedElementsOptions.length = 0;
    capturedPaymentElementOptions.length = 0;
    mockLoadStripe.mockResolvedValue({
      createPaymentMethod: mockCreatePaymentMethod,
      handleNextAction: mockHandleNextAction,
    });
    mockSubmit.mockResolvedValue({});
    mockCreatePaymentMethod.mockResolvedValue({ paymentMethod: { id: 'pm_test_123' } });
    mockHandleNextAction.mockResolvedValue({});
  });

  it('mounts cards-only PaymentElement with multi-seller hold note', async () => {
    const sess = makeStripeSession(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const u = String(url);
        if (u.endsWith('/api/checkout/sessions')) {
          return new Response(JSON.stringify({ data: sess }), { status: 201 });
        }
        if (u.endsWith('/api/addresses')) {
          return new Response(JSON.stringify({ data: [mockAddress] }), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    renderCheckout();
    await waitFor(() => {
      expect(screen.getByTestId('stripe-payment-element')).toBeTruthy();
    });

    expect(capturedElementsOptions[0]).toEqual(
      expect.objectContaining({
        mode: 'payment',
        currency: 'usd',
        paymentMethodCreation: 'manual',
        allowedPaymentMethodTypes: ['card'],
      }),
    );
    expect(capturedPaymentElementOptions[0]).toEqual(
      expect.objectContaining({
        wallets: { applePay: 'never', googlePay: 'never' },
      }),
    );
    expect(
      screen.getByText(
        "You'll see one pending hold per seller. Each is charged when that seller's parcel leaves.",
      ),
    ).toBeTruthy();
  });

  it('shows skeleton while loading and load-error message when Stripe.js fails to load', async () => {
    autoReady = false;
    const sess = makeStripeSession(false);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const u = String(url);
        if (u.endsWith('/api/checkout/sessions')) {
          return new Response(JSON.stringify({ data: sess }), { status: 201 });
        }
        return new Response(JSON.stringify({ data: [mockAddress] }), { status: 200 });
      }),
    );

    renderCheckout();
    await waitFor(() => {
      expect(screen.getByTestId('stripe-element-skeleton')).toBeTruthy();
    });
  });

  it('shows load-error message when Stripe.js fails to load', async () => {
    triggerLoadError = true;
    autoReady = false;
    mockLoadStripe.mockResolvedValueOnce(null);
    const sess = makeStripeSession(false);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const u = String(url);
        if (u.endsWith('/api/checkout/sessions')) {
          return new Response(JSON.stringify({ data: sess }), { status: 201 });
        }
        return new Response(JSON.stringify({ data: [mockAddress] }), { status: 200 });
      }),
    );

    renderCheckout();
    await waitFor(() => {
      expect(
        screen.getAllByText('The payment form could not load. Check your connection or try again.')
          .length,
      ).toBeGreaterThan(0);
    });
  });

  it('runs 3-D Secure actions sequentially and retries with the same idempotency key; prevents double click', async () => {
    const sess = makeStripeSession(true);
    const placeKeys: string[] = [];
    let placeCall = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith('/api/checkout/sessions')) {
          return new Response(JSON.stringify({ data: sess }), { status: 201 });
        }
        if (u.endsWith('/api/addresses')) {
          return new Response(JSON.stringify({ data: [mockAddress] }), { status: 200 });
        }
        if (u.includes('/hold')) {
          return new Response(JSON.stringify({ data: { holdExpiresAt: sess.holdExpiresAt } }), {
            status: 200,
          });
        }
        if (u.includes('/place')) {
          placeCall++;
          const headers = init?.headers as Record<string, string> | undefined;
          placeKeys.push(headers?.['idempotency-key'] ?? '');
          if (placeCall === 1) {
            return new Response(
              JSON.stringify({
                error: {
                  type: 'about:blank',
                  title: 'Action required',
                  status: 402,
                  code: 'PAYMENT_ACTION_REQUIRED',
                  requestId: 'req_1',
                  actions: [
                    { sellerId: sess.groups[0]!.sellerId, clientSecret: 'sec_1' },
                    { sellerId: sess.groups[1]!.sellerId, clientSecret: 'sec_2' },
                  ],
                },
              }),
              { status: 402 },
            );
          }
          return new Response(JSON.stringify({ data: { orderNumber: 'SN-261202-STRIPE1' } }), {
            status: 201,
          });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    renderCheckout();
    await waitFor(() => {
      expect(screen.getByTestId('stripe-payment-element')).toBeTruthy();
    });

    // Advance Delivery -> Payment -> Review
    fireEvent.click(screen.getAllByRole('button', { name: 'Continue to payment' })[0]!);
    await waitFor(() => {
      const btn = screen.getAllByRole('button', { name: 'Continue to review' })[0]!;
      expect((btn as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Continue to review' })[0]!);

    await waitFor(() => {
      const btn = screen.getAllByRole('button', { name: 'Place your order' })[0]!;
      expect((btn as HTMLButtonElement).disabled).toBe(false);
    });

    const placeBtn = screen.getAllByRole('button', { name: 'Place your order' })[0]!;
    // Double click
    fireEvent.click(placeBtn);
    fireEvent.click(placeBtn);

    await waitFor(
      () => {
        expect(mockHandleNextAction).toHaveBeenCalledTimes(2);
        expect(mockPush).toHaveBeenCalledWith('/en/orders/SN-261202-STRIPE1/confirmation');
      },
      { timeout: 3000 },
    );

    expect(mockCreatePaymentMethod).toHaveBeenCalledTimes(1);
    expect(mockHandleNextAction).toHaveBeenNthCalledWith(1, { clientSecret: 'sec_1' });
    expect(mockHandleNextAction).toHaveBeenNthCalledWith(2, { clientSecret: 'sec_2' });
    expect(placeKeys.length).toBe(2);
    expect(placeKeys[0]).toBe(placeKeys[1]);
  });

  it('shows threeDsFailed copy when handleNextAction fails', async () => {
    const sess = makeStripeSession(false);
    mockHandleNextAction.mockResolvedValueOnce({ error: { message: 'cancelled' } });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const u = String(url);
        if (u.endsWith('/api/checkout/sessions')) {
          return new Response(JSON.stringify({ data: sess }), { status: 201 });
        }
        if (u.endsWith('/api/addresses')) {
          return new Response(JSON.stringify({ data: [mockAddress] }), { status: 200 });
        }
        if (u.includes('/hold')) {
          return new Response(JSON.stringify({ data: { holdExpiresAt: sess.holdExpiresAt } }), {
            status: 200,
          });
        }
        if (u.includes('/place')) {
          return new Response(
            JSON.stringify({
              error: {
                type: 'about:blank',
                title: 'Action required',
                status: 402,
                code: 'PAYMENT_ACTION_REQUIRED',
                requestId: 'req_1',
                actions: [{ sellerId: sess.groups[0]!.sellerId, clientSecret: 'sec_1' }],
              },
            }),
            { status: 402 },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    renderCheckout();
    await waitFor(() => {
      expect(screen.getByTestId('stripe-payment-element')).toBeTruthy();
    });

    fireEvent.click(screen.getAllByRole('button', { name: 'Continue to payment' })[0]!);
    await waitFor(() => {
      const btn = screen.getAllByRole('button', { name: 'Continue to review' })[0]!;
      expect((btn as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Continue to review' })[0]!);

    await waitFor(() => {
      const btn = screen.getAllByRole('button', { name: 'Place your order' })[0]!;
      expect((btn as HTMLButtonElement).disabled).toBe(false);
    });

    fireEvent.click(screen.getAllByRole('button', { name: 'Place your order' })[0]!);

    await waitFor(() => {
      expect(
        screen.getByText('Your bank did not confirm the payment. Try again or use another card.'),
      ).toBeTruthy();
    });
    expect(mockPush).not.toHaveBeenCalled();
  });
});

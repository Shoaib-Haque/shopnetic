// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddressView, CheckoutSessionView, SavedCardView } from '@shopnetic/contracts';
import checkoutMessages from '../../../messages/en/checkout.json';
import { CheckoutView } from './components/checkout-view';

const mockPush = vi.fn();
const mockReplace = vi.fn();
const mockRouter = { push: mockPush, replace: mockReplace };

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
  cartStore: { refetchSummary: vi.fn() },
}));

const mockSubmit = vi.fn();
const mockElementsUpdate = vi.fn();
const mockCreatePaymentMethod = vi.fn();
const mockHandleNextAction = vi.fn();
const mockLoadStripe = vi.fn();
const mockStripeObj = {
  createPaymentMethod: mockCreatePaymentMethod,
  handleNextAction: mockHandleNextAction,
};
const mockElementsObj = {
  submit: mockSubmit,
  update: mockElementsUpdate,
};

vi.mock('@stripe/stripe-js', () => ({
  loadStripe: (...args: unknown[]) => mockLoadStripe(...args),
}));

vi.mock('@stripe/react-stripe-js', async () => {
  const React = await import('react');
  return {
    Elements: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="stripe-elements">{children}</div>
    ),
    PaymentElement: ({ onReady }: { onReady?: () => void }) => {
      React.useEffect(() => {
        onReady?.();
      }, [onReady]);
      return <div data-testid="stripe-payment-element" />;
    },
    useStripe: () => mockStripeObj,
    useElements: () => mockElementsObj,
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

function makeSession(paymentProvider: 'stripe' | 'fake' = 'stripe'): CheckoutSessionView {
  const line = {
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
    campaignEntryId: null,
    campaignName: null,
    campaignPriceMinor: null,
    campaignPlatformPartMinor: 0,
    campaignSellerPartMinor: 0,
    kind: 'physical' as const,
  };
  return {
    id: '0193a000-0000-7000-8000-000000000001',
    status: 'open',
    needsDelivery: true,
    currency: 'USD',
    addressId: mockAddress.id,
    wallet: null,
    address: mockAddress,
    itemsSubtotalMinor: 2000,
    shippingTotalMinor: 499,
    taxTotalMinor: 206,
    taxStatus: 'ok',
    taxExempt: null,
    discountTotalMinor: 0,
    shippingDiscountTotalMinor: 0,
    grandTotalMinor: 2705,
    paymentProvider,
    cod: 'available',
    holdExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
    orderId: null,
    appliedCoupons: [],
    appliedSpendTiers: [],
    spendTierNudges: [],
    appliedDeals: [],
    dealNudges: [],
    pointsDiscountMinor: 0,
    points: null,
    groups: [
      {
        boxCount: 1,
        way: 'own_staff',
        kind: 'physical' as const,
        sellerId: line.sellerId,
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
        delivers: true,
        fullShippingMinor: 0,
        deliverBy: null,
        lines: [line],
      },
    ],
    lines: [line],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

const activeCard: SavedCardView = {
  id: '0193a000-0000-7000-8000-111111111111',
  brand: 'visa',
  last4: '4242',
  expMonth: 12,
  expYear: 2030,
  expired: false,
};

const expiredCard: SavedCardView = {
  id: '0193a000-0000-7000-8000-222222222222',
  brand: 'mastercard',
  last4: '5555',
  expMonth: 1,
  expYear: 2022,
  expired: true,
};

function renderCheckout() {
  return render(
    <NextIntlClientProvider locale="en" messages={checkoutMessages}>
      <CheckoutView locale="en" />
    </NextIntlClientProvider>,
  );
}

describe('Checkout Stripe S2 saved cards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env['NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY'] = 'pk_test_123';
    mockLoadStripe.mockResolvedValue(mockStripeObj);
    mockSubmit.mockResolvedValue({});
    mockCreatePaymentMethod.mockResolvedValue({ paymentMethod: { id: 'pm_new_1' } });
    mockHandleNextAction.mockResolvedValue({});
  });

  afterEach(() => {
    cleanup();
  });

  it('shows saved card radios, disables expired, mounts new-card Element only when "Use a new card" is chosen, and sends new key per Place click', async () => {
    const sess = makeSession('stripe');
    const placeBodies: unknown[] = [];
    const placeKeys: string[] = [];
    let placeAttempt = 0;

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
        if (u.endsWith('/api/account/cards')) {
          return new Response(
            JSON.stringify({ data: { cards: [expiredCard, activeCard], limit: 5 } }),
            { status: 200 },
          );
        }
        if (u.includes('/hold')) {
          return new Response(JSON.stringify({ data: { holdExpiresAt: sess.holdExpiresAt } }), {
            status: 200,
          });
        }
        if (u.includes('/place')) {
          placeAttempt++;
          const headers = init?.headers as Record<string, string> | undefined;
          placeKeys.push(headers?.['idempotency-key'] ?? '');
          placeBodies.push(JSON.parse(String(init?.body ?? '{}')));
          if (placeAttempt === 1) {
            return new Response(
              JSON.stringify({
                error: {
                  type: 'about:blank',
                  title: 'Conflict',
                  status: 409,
                  code: 'IDEMPOTENCY_CONFLICT',
                  requestId: 'req_1',
                },
              }),
              { status: 409 },
            );
          }
          return new Response(JSON.stringify({ data: { orderNumber: 'SN-261202-SAVED1' } }), {
            status: 201,
          });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    renderCheckout();
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Continue to payment' }).length).toBeGreaterThan(
        0,
      );
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Continue to payment' })[0]!);

    await waitFor(() => {
      expect(screen.getByText('VISA •••• 4242')).toBeTruthy();
      expect(screen.getByText('MASTERCARD •••• 5555')).toBeTruthy();
      expect(screen.getByText('Expired')).toBeTruthy();
    });

    // Expired radio is disabled; active saved card is selected by default; Stripe PaymentElement NOT mounted
    const expiredRadio = screen.getByDisplayValue(expiredCard.id) as HTMLInputElement;
    const activeRadio = screen.getByDisplayValue(activeCard.id) as HTMLInputElement;
    expect(expiredRadio.disabled).toBe(true);
    expect(activeRadio.checked).toBe(true);
    expect(screen.queryByTestId('stripe-payment-element')).toBeNull();

    // Switch to "Use a new card" -> mounts PaymentElement, then switch back to saved card
    const newCardRadio = screen.getByDisplayValue('stripe_card') as HTMLInputElement;
    fireEvent.click(newCardRadio);
    await waitFor(() => {
      expect(screen.getByTestId('stripe-payment-element')).toBeTruthy();
    });
    fireEvent.click(activeRadio);
    await waitFor(() => {
      expect(screen.queryByTestId('stripe-payment-element')).toBeNull();
    });

    // Continue to review & Place twice (first gets 409 IDEMPOTENCY_CONFLICT, second succeeds with a new key)
    fireEvent.click(screen.getAllByRole('button', { name: 'Continue to review' })[0]!);
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Place your order' }).length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getAllByRole('button', { name: 'Place your order' })[0]!);
    await waitFor(() => {
      expect(
        screen.getAllByText('Something changed while placing your order. Please try again.').length,
      ).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getAllByRole('button', { name: 'Place your order' })[0]!);
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/en/orders/SN-261202-SAVED1/confirmation');
    });

    expect(placeKeys.length).toBe(2);
    expect(placeKeys[0]).not.toBe(placeKeys[1]);
    expect(placeBodies[0]).toEqual({
      paymentMethodType: 'card',
      savedCardId: activeCard.id,
      expectedGrandTotalMinor: 2705,
    });
  });

  it('hides save checkbox at limit 5 with limit text, and hides it for fake provider', async () => {
    const fiveCards: SavedCardView[] = Array.from({ length: 5 }, (_, i) => ({
      id: `0193a000-0000-7000-8000-0000000000a${i}`,
      brand: 'visa',
      last4: `424${i}`,
      expMonth: 12,
      expYear: 2030,
      expired: false,
    }));

    const stripeSess = makeSession('stripe');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const u = String(url);
        if (u.endsWith('/api/checkout/sessions')) {
          return new Response(JSON.stringify({ data: stripeSess }), { status: 201 });
        }
        if (u.endsWith('/api/addresses')) {
          return new Response(JSON.stringify({ data: [mockAddress] }), { status: 200 });
        }
        if (u.endsWith('/api/account/cards')) {
          return new Response(JSON.stringify({ data: { cards: fiveCards, limit: 5 } }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    renderCheckout();
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Continue to payment' }).length).toBeGreaterThan(
        0,
      );
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Continue to payment' })[0]!);
    await waitFor(() => {
      expect(screen.getByDisplayValue('stripe_card')).toBeTruthy();
    });
    fireEvent.click(screen.getByDisplayValue('stripe_card'));

    await waitFor(() => {
      expect(
        screen.getByText('You can save up to 5 cards. Remove one on your account page.'),
      ).toBeTruthy();
    });
    expect(screen.queryByText('Save this card for future checkouts')).toBeNull();

    cleanup();

    const fakeSess = makeSession('fake');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const u = String(url);
        if (u.endsWith('/api/checkout/sessions')) {
          return new Response(JSON.stringify({ data: fakeSess }), { status: 201 });
        }
        if (u.endsWith('/api/addresses')) {
          return new Response(JSON.stringify({ data: [mockAddress] }), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );
    renderCheckout();
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Continue to payment' }).length).toBeGreaterThan(
        0,
      );
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Continue to payment' })[0]!);
    expect(screen.queryByText('Save this card for future checkouts')).toBeNull();
  });

  it('S2-L3: shows unavailable card message and refreshes saved cards on SAVED_CARD_UNAVAILABLE', async () => {
    const sess = makeSession('stripe');
    let cardFetches = 0;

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
        if (u.endsWith('/api/account/cards')) {
          cardFetches++;
          return new Response(
            JSON.stringify({ data: { cards: cardFetches === 1 ? [activeCard] : [], limit: 5 } }),
            { status: 200 },
          );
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
                title: 'Unprocessable Entity',
                status: 422,
                code: 'SAVED_CARD_UNAVAILABLE',
                requestId: 'req_l3',
              },
            }),
            { status: 422 },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    renderCheckout();
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Continue to payment' }).length).toBeGreaterThan(
        0,
      );
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Continue to payment' })[0]!);
    await waitFor(() => {
      expect(screen.getByText('VISA •••• 4242')).toBeTruthy();
    });

    fireEvent.click(screen.getAllByRole('button', { name: 'Continue to review' })[0]!);
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Place your order' }).length).toBeGreaterThan(0);
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Place your order' })[0]!);
    await waitFor(() => {
      expect(
        screen.getByText('This saved card is no longer available. Please choose another card.'),
      ).toBeTruthy();
    });
    await waitFor(() => {
      expect(cardFetches).toBeGreaterThanOrEqual(2);
    });
  });
});

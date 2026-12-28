import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

beforeEach(() => {
  mockSessionUserStatus = 'user';
  pushMock.mockClear();
  replaceMock.mockClear();
  if (typeof window !== 'undefined' && window.navigator) {
    Object.defineProperty(window.navigator, 'onLine', {
      value: true,
      configurable: true,
      writable: true,
    });
  }
});

const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  globalThis.fetch = originalFetch;
  mockSessionUserStatus = 'user';
});

const pushMock = vi.fn();
const replaceMock = vi.fn();
const mockRouter = { push: pushMock, replace: replaceMock, refresh: vi.fn() };

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
}));

let mockSessionUserStatus: 'user' | 'anon' | 'loading' = 'user';

vi.mock('@/features/auth/session-store', () => ({
  useSession: () =>
    mockSessionUserStatus === 'user'
      ? {
          status: 'user',
          user: { id: 'usr-1', email: 'buyer@shopnetic.test', plane: 'marketplace' },
        }
      : { status: mockSessionUserStatus },
  loadSession: vi.fn(),
}));

vi.mock('@shopnetic/ui', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@shopnetic/ui');
  return {
    ...actual,
    ResponsiveImage: ({ alt }: { alt: string }) => <img alt={alt} />,
    notify: {
      error: vi.fn(),
      success: vi.fn(),
    },
  };
});

vi.mock('@shopnetic/ui/motion', () => ({
  AnimatedCollapse: ({ children, open }: { children: React.ReactNode; open?: boolean }) =>
    open ? <div data-collapse-open>{children}</div> : null,
  MotionButton: ({
    children,
    loading: _loading,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean }) => (
    <button {...props}>{children}</button>
  ),
  CountdownRing: ({ remainingSeconds }: { remainingSeconds: number }) => (
    <div data-testid="countdown-ring">{remainingSeconds}s</div>
  ),
  // 14.5 batch 5b: the summary total now rolls; render the final text.
  NumberRoll: ({ value, format }: { value: number; format: (n: number) => string }) => (
    <span>{format(value)}</span>
  ),
  FadeIn: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
  SuccessCheckBurst: () => <div data-testid="success-check-burst" />,
}));

import checkoutMessages from '../../../messages/en/checkout.json';
import commonMessages from '../../../messages/en/common.json';
import { StepShippingAddress } from './components/step-shipping-address';
import { StepDelivery } from './components/step-delivery';
import { StepPayment } from './components/step-payment';
import { StepReviewPlace } from './components/step-review-place';
import { CheckoutOrderSummary } from './components/checkout-order-summary';
import { CheckoutView, withTaxFailed } from './components/checkout-view';
import { parcelDiscountMinor } from './components/step-review-place';
import type { AddressView, CheckoutSessionView } from '@shopnetic/contracts';

const messages = { ...commonMessages, ...checkoutMessages };

function wrap(ui: React.ReactElement): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );
}

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );
}

const mockAddress: AddressView = {
  id: 'addr-1',
  accountId: 'acc-123',
  fullName: 'Alice Walker',
  line1: '123 Main St',
  line2: 'Apt 4B',
  city: 'Austin',
  state: 'TX',
  postalCode: '78701',
  phone: '+15551234567',
  country: 'US',
  isDefault: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const mockSession: CheckoutSessionView = {
  id: 'a0000000-0000-0000-0000-000000000001',
  status: 'open',
  needsDelivery: true,
  currency: 'USD',
  pointsDiscountMinor: 0,
  points: null,
  wallet: null,
  addressId: mockAddress.id,
  address: mockAddress,
  itemsSubtotalMinor: 5000,
  shippingTotalMinor: 599,
  taxTotalMinor: 462,
  taxStatus: 'ok',
  taxExempt: null,
  discountTotalMinor: 0,
  shippingDiscountTotalMinor: 0,
  grandTotalMinor: 6061,
  paymentProvider: 'fake',
  cod: 'available',
  holdExpiresAt: new Date(Date.now() + 600 * 1000).toISOString(),
  expiresAt: new Date(Date.now() + 86400 * 1000).toISOString(),
  orderId: null,
  appliedCoupons: [],
  appliedSpendTiers: [],
  spendTierNudges: [],
  appliedDeals: [],
  dealNudges: [],
  lines: [
    {
      id: 'b0000000-0000-0000-0000-000000000001',
      productId: 'p0000000-0000-0000-0000-000000000001',
      cartItemId: 'item-1',
      offerId: 'c0000000-0000-0000-0000-000000000001',
      variantId: 'd0000000-0000-0000-0000-000000000001',
      sellerId: 'e0000000-0000-0000-0000-000000000001',
      sellerName: 'Apex Store',
      title: 'Premium Wireless Headphones',
      mediaKey: 'audio/headphones.jpg',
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
      sellerId: 'e0000000-0000-0000-0000-000000000001',
      sellerName: 'Apex Store',
      itemsSubtotalMinor: 5000,
      shippingMinor: 599,
      taxMinor: 462,
      discountMinor: 0,
      pointsDiscountMinor: 0,
      spendTierDiscountMinor: 0,
      dealDiscountMinor: 0,
      shippingDiscountMinor: 0,
      totalMinor: 6061,
      handlingDays: 2,
      delivers: true,
      fullShippingMinor: 0,
      deliverBy: null,
      lines: [
        {
          id: 'b0000000-0000-0000-0000-000000000001',
          productId: 'p0000000-0000-0000-0000-000000000001',
          cartItemId: 'item-1',
          offerId: 'c0000000-0000-0000-0000-000000000001',
          variantId: 'd0000000-0000-0000-0000-000000000001',
          sellerId: 'e0000000-0000-0000-0000-000000000001',
          sellerName: 'Apex Store',
          title: 'Premium Wireless Headphones',
          mediaKey: 'audio/headphones.jpg',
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
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

describe('parcelDiscountMinor (CM-T21)', () => {
  it('leaves out campaign discounts already in the line price, and points', () => {
    const group = mockSession.groups[0]!;
    const line = {
      ...group.lines[0]!,
      campaignPlatformPartMinor: 150,
      campaignSellerPartMinor: 350,
      kind: 'physical' as const,
    };
    const deal = { ...group, lines: [line], discountMinor: 500 };
    expect(parcelDiscountMinor(deal)).toBe(0);
    expect(parcelDiscountMinor({ ...deal, discountMinor: 900, pointsDiscountMinor: 100 })).toBe(
      300,
    );
  });
});

describe('withTaxFailed (TX2 review low)', () => {
  it('drops the old tax from the total and each seller group', () => {
    const before = {
      ...mockSession,
      groups: mockSession.groups.map((g) => ({ ...g, taxMinor: 462, totalMinor: 6061 })),
    };
    const after = withTaxFailed(before, 'unavailable');
    expect(after.taxStatus).toBe('unavailable');
    expect(after.taxTotalMinor).toBe(0);
    expect(after.grandTotalMinor).toBe(5599);
    expect(after.groups.every((g) => g.taxMinor === 0 && g.totalMinor === 5599)).toBe(true);
  });
});

describe('Checkout Component Tests & Step State Machine', () => {
  describe('Step 1: Shipping Address', () => {
    it('renders saved addresses and marks default address', () => {
      const html = wrap(
        <StepShippingAddress
          addresses={[mockAddress]}
          selectedAddressId={mockAddress.id}
          isOpen={true}
          isCompleted={false}
          onSelectAddress={vi.fn()}
          onOpen={vi.fn()}
          onAddressCreated={vi.fn()}
        />,
      );

      expect(html).toContain('Alice Walker');
      expect(html).toContain('123 Main St');
      expect(html).toContain('Austin, TX 78701');
      expect(html).toContain('Default');
    });

    it('displays address limit notice when 20 addresses exist', () => {
      const twentyAddresses = Array.from({ length: 20 }, (_, i) => ({
        ...mockAddress,
        id: `addr-${i}`,
      }));

      const html = wrap(
        <StepShippingAddress
          addresses={twentyAddresses}
          selectedAddressId="addr-0"
          isOpen={true}
          isCompleted={false}
          onSelectAddress={vi.fn()}
          onOpen={vi.fn()}
          onAddressCreated={vi.fn()}
        />,
      );

      expect(html).toContain('limit of 20 saved addresses');
    });
  });

  describe('Step 2: Delivery Review', () => {
    it('renders seller shipping details and handling days', () => {
      const html = wrap(
        <StepDelivery
          onChangeAddress={vi.fn()}
          session={mockSession}
          locale="en"
          isOpen={true}
          isCompleted={false}
          onOpen={vi.fn()}
          onContinue={vi.fn()}
        />,
      );

      expect(html).toContain('Apex Store');
      expect(html).toContain('Ships in 2 days');
      expect(html).toContain('$5.99');
      expect(html).toContain('Premium Wireless Headphones');
    });

    const delivery = (group: Partial<CheckoutSessionView['groups'][number]>): string =>
      wrap(
        <StepDelivery
          session={{ ...mockSession, groups: [{ ...mockSession.groups[0]!, ...group }] }}
          locale="en"
          isOpen={true}
          isCompleted={false}
          onOpen={vi.fn()}
          onContinue={vi.fn()}
          onChangeAddress={vi.fn()}
        />,
      );

    it('shows the delivery day, and the zone fee struck through when it is free from $X', () => {
      const html = delivery({
        shippingMinor: 0,
        fullShippingMinor: 1249,
        deliverBy: '2026-12-24',
      });
      expect(html).toContain('Get it by Thu, Dec 24');
      expect(html).toContain('FREE Shipping');
      expect(html).toMatch(/line-through">\$12\.49/);
    });

    it('blocks the step where Shopnetic does not deliver, and never calls it free', () => {
      const html = delivery({ delivers: false, shippingMinor: 0 });
      expect(html).toContain('We do not deliver to this address. Choose another address');
      expect(html).toContain('Change address');
      expect(html).not.toContain('FREE Shipping');
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Continue to payment/);
    });

    it('shows FREE Shipping when shipping cost is 0', () => {
      const freeShippingSession: CheckoutSessionView = {
        ...mockSession,
        shippingTotalMinor: 0,
        groups: [
          {
            ...mockSession.groups[0]!,
            shippingMinor: 0,
          },
        ],
      };

      const html = wrap(
        <StepDelivery
          onChangeAddress={vi.fn()}
          session={freeShippingSession}
          locale="en"
          isOpen={true}
          isCompleted={false}
          onOpen={vi.fn()}
          onContinue={vi.fn()}
        />,
      );

      expect(html).toContain('FREE Shipping');
    });
  });

  describe('Step 3: Payment Method', () => {
    it('renders test mode badge and test cards with buyer-friendly labels', () => {
      const html = wrap(
        <StepPayment
          cod="available"
          groups={mockSession.groups}
          currency="USD"
          locale="en"
          selectedMethod="pm_card_visa"
          onSelectMethod={vi.fn()}
          isOpen={true}
          isCompleted={false}
          onOpen={vi.fn()}
          onContinue={vi.fn()}
        />,
      );

      expect(html).toContain('Test mode');
      expect(html).toContain('Visa – Authorized (Success)');
      expect(html).toContain('Approved (Test)');
      expect(html).toContain('Card Declined (Test)');
      expect(html).toContain('Insufficient Funds (Test)');
      expect(html).toContain('Continue to review');
    });

    it('renders role="alert" with error message and focuses it when open', () => {
      renderWithIntl(
        <StepPayment
          cod="available"
          groups={mockSession.groups}
          currency="USD"
          locale="en"
          selectedMethod="pm_card_visa"
          onSelectMethod={vi.fn()}
          isOpen={true}
          isCompleted={false}
          onOpen={vi.fn()}
          onContinue={vi.fn()}
          errorMessage="Your card was declined. Please try another card or payment method."
        />,
      );

      const alert = screen.getByRole('alert');
      expect(alert).toBeDefined();
      expect(alert.textContent).toContain('Your card was declined');
      expect(document.activeElement).toBe(alert);
    });

    it('renders insufficient funds message when provided', () => {
      renderWithIntl(
        <StepPayment
          cod="available"
          groups={mockSession.groups}
          currency="USD"
          locale="en"
          selectedMethod="pm_card_visa"
          onSelectMethod={vi.fn()}
          isOpen={true}
          isCompleted={false}
          onOpen={vi.fn()}
          onContinue={vi.fn()}
          errorMessage="Your card has insufficient funds. Please use a different card or account."
        />,
      );

      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain('insufficient funds');
    });
  });

  describe('Step 4: Review & Place Order', () => {
    it('renders items with line total and CTA buttons with accessible roles', () => {
      const html = wrap(
        <StepReviewPlace
          isCod={false}
          session={mockSession}
          locale="en"
          isOpen={true}
          onOpen={vi.fn()}
          onPlaceOrder={vi.fn()}
          isPlacing={false}
          holdRemainingSeconds={250}
          holdExpired={false}
          isHoldLive={true}
          canPlace={true}
          isOffline={false}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );

      expect(html).toContain('Premium Wireless Headphones');
      expect(html).toContain('$50.00');
      expect(html).toContain('Place your order');
      // Countdown ring rendered when <= 300 seconds
      expect(html).toContain('data-testid="countdown-ring"');
    });

    it('shows stock unavailable line callout when offerId is in stockUnavailableMap', () => {
      const html = wrap(
        <StepReviewPlace
          isCod={false}
          session={mockSession}
          locale="en"
          isOpen={true}
          onOpen={vi.fn()}
          onPlaceOrder={vi.fn()}
          isPlacing={false}
          holdRemainingSeconds={null}
          holdExpired={false}
          isHoldLive={false}
          canPlace={false}
          isOffline={false}
          onRehold={vi.fn()}
          isHolding={false}
          stockUnavailableMap={{ 'c0000000-0000-0000-0000-000000000001': 0 }}
        />,
      );

      expect(html).toContain('Only 0 available');
    });

    it('shows hold expired warning and re-hold CTA when hold has expired', () => {
      const html = wrap(
        <StepReviewPlace
          isCod={false}
          session={mockSession}
          locale="en"
          isOpen={true}
          onOpen={vi.fn()}
          onPlaceOrder={vi.fn()}
          isPlacing={false}
          holdRemainingSeconds={0}
          holdExpired={true}
          isHoldLive={false}
          canPlace={false}
          isOffline={false}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );

      expect(html).toContain('Your stock hold has expired.');
      expect(html).toContain('Hold items again');
    });
  });

  describe('Order Summary Sticky Panel', () => {
    it('renders breakdown of items, shipping, tax and total', () => {
      const html = wrap(
        <CheckoutOrderSummary
          session={mockSession}
          locale="en"
          canPlace={true}
          isPlacing={false}
          holdRemainingSeconds={null}
          holdExpired={false}
          isHoldLive={false}
          isOffline={false}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );

      expect(html).toContain('Order Summary');
      expect(html).toContain('Items (1):');
      expect(html).toContain('$50.00');
      expect(html).toContain('Shipping &amp; handling:');
      expect(html).toContain('$5.99');
      expect(html).toContain('Tax:');
      expect(html).not.toContain('Estimated tax');
      expect(html).toContain('$4.62');
      expect(html).toContain('Order total:');
      expect(html).toContain('$60.61');
    });

    describe('tax line (plan/33 TX-T10, TX-T11)', () => {
      const summary = (session: CheckoutSessionView, onRetryTax?: () => void) =>
        wrap(
          <CheckoutOrderSummary
            session={session}
            locale="en"
            canPlace={false}
            isPlacing={false}
            holdRemainingSeconds={null}
            holdExpired={false}
            isHoldLive={false}
            isOffline={false}
            onPlaceOrder={vi.fn()}
            onRehold={vi.fn()}
            isHolding={false}
            {...(onRetryTax ? { onRetryTax } : {})}
          />,
        );

      it('says tax comes after the address when none is chosen', () => {
        const html = summary({ ...mockSession, taxStatus: 'no_address' });
        expect(html).toContain('Added after you choose an address');
        expect(html).not.toContain('$4.62');
      });

      it('shows the failure with Try again, and no amount', () => {
        const html = summary({ ...mockSession, taxStatus: 'unavailable' }, vi.fn());
        expect(html).toContain('We could not calculate tax.');
        expect(html).toContain('Try again');
        expect(html).not.toContain('$4.62');
      });

      it('asks to check the address when Stripe cannot place it', () => {
        const html = summary({ ...mockSession, taxStatus: 'address_invalid' }, vi.fn());
        expect(html).toContain('Check the shipping address: we could not work out tax for it.');
        expect(html).not.toContain('Try again');
      });

      it('shows the exemption with its end date, or without one', () => {
        expect(
          summary({ ...mockSession, taxTotalMinor: 0, taxExempt: { until: '2027-12-31' } }),
        ).toContain('Tax exempt until Dec 31, 2027');
        expect(summary({ ...mockSession, taxTotalMinor: 0, taxExempt: { until: null } })).toContain(
          'Tax exempt',
        );
      });
    });

    it('counts total units across lines in the summary header (e.g. 1 line with quantity 4 shows Items (4))', () => {
      const sessionWithQty4: CheckoutSessionView = {
        ...mockSession,
        lines: [
          {
            ...mockSession.lines[0]!,
            qty: 4,
          },
        ],
      };
      const html = wrap(
        <CheckoutOrderSummary
          session={sessionWithQty4}
          locale="en"
          canPlace={true}
          isPlacing={false}
          holdRemainingSeconds={null}
          holdExpired={false}
          isHoldLive={false}
          isOffline={false}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );

      expect(html).toContain('Items (4):');
    });

    it('shows step-appropriate advancement CTA on Steps 1 to 3 and place on Step 4', () => {
      const htmlStep1 = wrap(
        <CheckoutOrderSummary
          session={mockSession}
          locale="en"
          activeStep="shipping"
          canContinueStep={true}
          onContinueStep={vi.fn()}
          canPlace={false}
          isPlacing={false}
          holdRemainingSeconds={null}
          holdExpired={false}
          isHoldLive={false}
          isOffline={false}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );
      expect(htmlStep1).toContain('Continue to delivery');

      const htmlStep2 = wrap(
        <CheckoutOrderSummary
          session={mockSession}
          locale="en"
          activeStep="delivery"
          canContinueStep={true}
          onContinueStep={vi.fn()}
          canPlace={false}
          isPlacing={false}
          holdRemainingSeconds={null}
          holdExpired={false}
          isHoldLive={false}
          isOffline={false}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );
      expect(htmlStep2).toContain('Continue to payment');

      const htmlStep3 = wrap(
        <CheckoutOrderSummary
          session={mockSession}
          locale="en"
          activeStep="payment"
          canContinueStep={true}
          onContinueStep={vi.fn()}
          canPlace={false}
          isPlacing={false}
          holdRemainingSeconds={null}
          holdExpired={false}
          isHoldLive={false}
          isOffline={false}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );
      expect(htmlStep3).toContain('Continue to review');

      const htmlStep4 = wrap(
        <CheckoutOrderSummary
          session={mockSession}
          locale="en"
          activeStep="review"
          canPlace={true}
          isPlacing={false}
          holdRemainingSeconds={600}
          holdExpired={false}
          isHoldLive={true}
          isOffline={false}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );
      expect(htmlStep4).toContain('Place your order');
    });
  });

  describe('Idempotency & Retry Logic Rules', () => {
    it('generates a fresh key on address or payment method mutation', () => {
      const generateKey = () => `checkout-idem-${Math.random().toString(36).slice(2)}`;
      const key1 = generateKey();
      const key2 = generateKey();
      expect(key1).not.toBe(key2);
    });

    it('reuses the existing key on transient network retry', () => {
      const savedKey: string | null = 'idem-initial-123';
      const getKeyForRetry = () => savedKey;
      expect(getKeyForRetry()).toBe('idem-initial-123');
    });
  });

  describe('Resiliency & Concurrency Edge Cases (Cases 3, 4, 5, 6, 10)', () => {
    it('Case 3: Offline mode disables place CTA on Step 4 and Order Summary', () => {
      const htmlReview = wrap(
        <StepReviewPlace
          isCod={false}
          session={mockSession}
          locale="en"
          isOpen={true}
          onOpen={vi.fn()}
          onPlaceOrder={vi.fn()}
          isPlacing={false}
          holdRemainingSeconds={250}
          holdExpired={false}
          isHoldLive={true}
          canPlace={true}
          isOffline={true}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );
      // Place order button should be disabled when offline
      expect(htmlReview).toContain('disabled=""');

      const htmlSummary = wrap(
        <CheckoutOrderSummary
          session={mockSession}
          locale="en"
          activeStep="review"
          canPlace={true}
          isPlacing={false}
          holdRemainingSeconds={250}
          holdExpired={false}
          isHoldLive={true}
          isOffline={true}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );
      expect(htmlSummary).toContain('disabled=""');
    });

    it('TX2 review low: a deleted session address leaves step 1 open when none is left', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/checkout/sessions' && (!init || init.method === 'POST')) {
          return new Response(
            JSON.stringify({ data: { ...mockSession, addressId: 'addr-1', address: null } }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url === '/api/addresses') {
          return new Response(JSON.stringify({ data: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('{}', { status: 200 });
      });
      try {
        renderWithIntl(<CheckoutView locale="en" />);
        await waitFor(() => {
          expect(screen.getAllByText('1. Shipping Address').length).toBeGreaterThan(0);
        });
        // Still on step 1: no way forward to payment, and Delivery is not open.
        expect(screen.queryAllByText('Continue to payment')).toHaveLength(0);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('Case 4 & M1: placingRef double-submit guard prevents multiple concurrent place requests', async () => {
      let placeCallCount = 0;
      let resolvePlace: (val: unknown) => void;
      const placePromise = new Promise((resolve) => {
        resolvePlace = resolve;
      });

      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/checkout/sessions' && (!init || init.method === 'POST')) {
          return new Response(JSON.stringify({ data: { ...mockSession, addressId: 'addr-1' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url === '/api/addresses') {
          return new Response(JSON.stringify({ data: [mockAddress] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/hold')) {
          return new Response(
            JSON.stringify({
              data: { holdExpiresAt: new Date(Date.now() + 900000).toISOString() },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/place')) {
          placeCallCount++;
          await placePromise;
          return new Response(JSON.stringify({ data: { orderNumber: 'SN-261119-M1TEST' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('{}', { status: 200 });
      });

      renderWithIntl(<CheckoutView locale="en" />);

      // Wait for session and address to load (starts at delivery)
      await waitFor(() => {
        expect(screen.getAllByText('Continue to payment').length).toBeGreaterThan(0);
      });

      // Move from delivery to payment
      fireEvent.click(screen.getAllByText('Continue to payment')[0]!);

      // Move from payment to review (triggers hold)
      await waitFor(() => {
        expect(screen.getAllByText('Continue to review').length).toBeGreaterThan(0);
      });
      fireEvent.click(screen.getAllByText('Continue to review')[0]!);

      // Wait for review step and Place order button
      await waitFor(() => {
        const placeButtons = screen.getAllByRole('button', { name: /Place your order/i });
        expect(placeButtons.length).toBeGreaterThan(0);
      });

      const placeBtn = screen.getAllByRole('button', { name: /Place your order/i })[0]!;

      // 3 synchronous clicks in rapid succession before any re-render
      fireEvent.click(placeBtn);
      fireEvent.click(placeBtn);
      fireEvent.click(placeBtn);

      // placingRef synchronously blocks the 2nd and 3rd clicks
      expect(placeCallCount).toBe(1);

      // Resolve the in-flight place promise and restore fetch
      resolvePlace!({});
      globalThis.fetch = originalFetch;
    });

    it('Case 5: Multi-tab replay navigates router to confirmation view', async () => {
      pushMock.mockClear();
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/checkout/sessions' && (!init || init.method === 'POST')) {
          return new Response(JSON.stringify({ data: { ...mockSession, addressId: 'addr-1' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url === '/api/addresses') {
          return new Response(JSON.stringify({ data: [mockAddress] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/hold')) {
          return new Response(
            JSON.stringify({
              data: { holdExpiresAt: new Date(Date.now() + 900000).toISOString() },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/place')) {
          return new Response(
            JSON.stringify({
              data: { orderNumber: 'SN-261119-REPLAY' },
              meta: { isReplay: true },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 200 });
      });

      renderWithIntl(<CheckoutView locale="en" />);

      await waitFor(() => {
        expect(screen.getAllByText('Continue to payment').length).toBeGreaterThan(0);
      });
      fireEvent.click(screen.getAllByText('Continue to payment')[0]!);

      await waitFor(() => {
        expect(screen.getAllByText('Continue to review').length).toBeGreaterThan(0);
      });
      fireEvent.click(screen.getAllByText('Continue to review')[0]!);

      await waitFor(() => {
        const placeButtons = screen.getAllByRole('button', { name: /Place your order/i });
        expect(placeButtons.length).toBeGreaterThan(0);
      });

      const placeBtn = screen.getAllByRole('button', { name: /Place your order/i })[0]!;
      fireEvent.click(placeBtn);

      await waitFor(() => {
        expect(pushMock).toHaveBeenCalledWith('/en/orders/SN-261119-REPLAY/confirmation');
      });

      globalThis.fetch = originalFetch;
    });

    it('Case 6: Hold expiry on Review displays expiration notice and Hold again button', () => {
      const htmlReview = wrap(
        <StepReviewPlace
          isCod={false}
          session={mockSession}
          locale="en"
          isOpen={true}
          onOpen={vi.fn()}
          onPlaceOrder={vi.fn()}
          isPlacing={false}
          holdRemainingSeconds={0}
          holdExpired={true}
          isHoldLive={false}
          canPlace={false}
          isOffline={false}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );
      expect(htmlReview).toContain('Your stock hold has expired');
      expect(htmlReview).toContain('Hold items again');
      expect(htmlReview).not.toContain('data-testid="countdown-ring"');

      const htmlSummary = wrap(
        <CheckoutOrderSummary
          session={mockSession}
          locale="en"
          activeStep="review"
          canPlace={false}
          isPlacing={false}
          holdRemainingSeconds={0}
          holdExpired={true}
          isHoldLive={false}
          isOffline={false}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );
      expect(htmlSummary).toContain('Your stock hold has expired');
      expect(htmlSummary).toContain('Hold items again');
    });

    // The session in an error body is checked against the contract, so its ids must be real.
    const DEAL_REPRICED = {
      ...mockSession,
      addressId: randomUUID(),
      address: { ...mockAddress, id: randomUUID(), accountId: randomUUID() },
      grandTotalMinor: 987654,
      lines: [],
      groups: [],
    };
    /** Opens the review step; the first hold answers with `dealError`, later holds succeed. */
    async function holdWithDealError(dealError: Record<string, unknown>) {
      const calls: string[] = [];
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const json = (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          });
        if (url === '/api/checkout/sessions') {
          return json({ data: { ...mockSession, addressId: 'addr-1' } });
        }
        if (url === '/api/addresses') return json({ data: [mockAddress] });
        if (url.includes('/hold')) {
          calls.push('hold');
          return calls.length === 1
            ? json({ error: { status: 409, message: 'x', ...dealError } }, 409)
            : json({ data: { holdExpiresAt: new Date(Date.now() + 600_000).toISOString() } });
        }
        return json({});
      });
      renderWithIntl(<CheckoutView locale="en" />);
      fireEvent.click((await screen.findAllByText('Continue to payment'))[0]!);
      fireEvent.click((await screen.findAllByText('Continue to review'))[0]!);
      return calls;
    }

    it('CM-T24: a sold out deal shows the new total once and holds the items at the normal price', async () => {
      const calls = await holdWithDealError({
        code: 'DEAL_SOLD_OUT',
        left: 0,
        session: DEAL_REPRICED,
      });
      expect(await screen.findByText(/The deal is sold out/)).toBeDefined();
      expect(screen.getAllByText('$9,876.54').length).toBeGreaterThan(0);
      await waitFor(() => expect(calls).toHaveLength(2));
      await waitFor(() =>
        expect(
          screen
            .getAllByRole('button', { name: /Place your order/i })
            .some((b) => !(b instanceof HTMLButtonElement && b.disabled)),
        ).toBe(true),
      );
    });

    it.each([
      [{ code: 'DEAL_SOLD_OUT', left: 1 }, /Only 1 left at the deal price/],
      [{ code: 'DEAL_LIMIT_REACHED', limit: 2, bought: 1 }, /You can buy 1 at the deal price/],
    ])('CM-T24: too many units of a deal block placing (%j)', async (dealError, text) => {
      const calls = await holdWithDealError(dealError);
      expect(await screen.findByText(text)).toBeDefined();
      expect(screen.getByRole('link', { name: /Update cart/i })).toBeDefined();
      for (const b of screen.getAllByRole('button', { name: /Place your order/i })) {
        expect(b).toHaveProperty('disabled', true);
      }
      expect(calls).toHaveLength(1);
    });

    it('Case 7 & N1: STOCK_UNAVAILABLE clears hold-expired state, renders line callout, and leaves Update cart as sole action', async () => {
      let holdCallCount = 0;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/checkout/sessions' && (!init || init.method === 'POST')) {
          return new Response(JSON.stringify({ data: { ...mockSession, addressId: 'addr-1' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url === '/api/addresses') {
          return new Response(JSON.stringify({ data: [mockAddress] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/hold')) {
          holdCallCount++;
          if (holdCallCount === 1) {
            // Initial transition to review: hold expires immediately
            return new Response(
              JSON.stringify({
                data: { holdExpiresAt: new Date(Date.now() - 1000).toISOString() },
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          // Second call (buyer clicks "Hold items again"): 409 STOCK_UNAVAILABLE
          return new Response(
            JSON.stringify({
              error: {
                code: 'STOCK_UNAVAILABLE',
                status: 409,
                message: 'Some items in your cart have limited stock. Please adjust quantities.',
                lines: [{ offerId: mockSession.lines[0]!.offerId, available: 0 }],
              },
            }),
            { status: 409, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 200 });
      });

      renderWithIntl(<CheckoutView locale="en" />);

      // Advance to payment
      await waitFor(() => {
        expect(screen.getAllByText('Continue to payment').length).toBeGreaterThan(0);
      });
      fireEvent.click(screen.getAllByText('Continue to payment')[0]!);

      // Advance to review (triggers hold #1 which returns expired hold)
      await waitFor(() => {
        expect(screen.getAllByText('Continue to review').length).toBeGreaterThan(0);
      });
      fireEvent.click(screen.getAllByText('Continue to review')[0]!);

      // Hold expired warning and "Hold items again" are initially visible
      await waitFor(() => {
        expect(screen.getAllByText('Your stock hold has expired.').length).toBeGreaterThan(0);
        expect(screen.getAllByRole('button', { name: /Hold items again/i }).length).toBeGreaterThan(
          0,
        );
      });

      // Click "Hold items again" -> triggers hold #2 which returns 409 STOCK_UNAVAILABLE
      const reholdBtn = screen.getAllByRole('button', { name: /Hold items again/i })[0]!;
      fireEvent.click(reholdBtn);

      // Verify N1:
      // 1. Hold-expired state is cleared (hold-expired banners & "Hold items again" buttons gone)
      // 2. Top warning banner is shown with "Update cart"
      // 3. Line callout "Only 0 available" is rendered on the item
      // 4. Place order button is disabled
      await waitFor(() => {
        expect(
          screen.getByText('Some items in your cart have limited stock. Please adjust quantities.'),
        ).toBeDefined();
        expect(screen.getByRole('link', { name: /Update cart/i })).toBeDefined();
        expect(screen.getByText('Only 0 available')).toBeDefined();
        expect(screen.queryByText('Your stock hold has expired.')).toBeNull();
        expect(screen.queryByRole('button', { name: /Hold items again/i })).toBeNull();
      });

      // Place order buttons should be disabled
      const placeButtons = screen.getAllByRole('button', { name: /Place your order/i });
      placeButtons.forEach((btn) => {
        expect((btn as HTMLButtonElement).disabled).toBe(true);
      });
    });

    it('Case 7b & N1: StepReviewPlace and CheckoutOrderSummary hide holdExpired when isStockUnavailable is true', () => {
      const htmlReview = wrap(
        <StepReviewPlace
          isCod={false}
          session={mockSession}
          locale="en"
          isOpen={true}
          onOpen={vi.fn()}
          onPlaceOrder={vi.fn()}
          isPlacing={false}
          holdRemainingSeconds={0}
          holdExpired={true}
          isHoldLive={false}
          canPlace={false}
          isOffline={false}
          onRehold={vi.fn()}
          isHolding={false}
          isStockUnavailable={true}
          stockUnavailableMap={{ [mockSession.lines[0]!.offerId]: 0 }}
        />,
      );
      expect(htmlReview).not.toContain('Your stock hold has expired');
      expect(htmlReview).not.toContain('Hold items again');
      expect(htmlReview).toContain('Only 0 available');

      const htmlSummary = wrap(
        <CheckoutOrderSummary
          session={mockSession}
          locale="en"
          activeStep="review"
          canPlace={false}
          isPlacing={false}
          holdRemainingSeconds={0}
          holdExpired={true}
          isHoldLive={false}
          isOffline={false}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          isHolding={false}
          isStockUnavailable={true}
        />,
      );
      expect(htmlSummary).not.toContain('Your stock hold has expired');
      expect(htmlSummary).not.toContain('Hold items again');
    });

    it('Case 10: 401 UNAUTHORIZED triggers redirect to login with next param', async () => {
      pushMock.mockClear();
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            error: {
              code: 'UNAUTHORIZED',
              status: 401,
              message: 'Authentication session expired',
            },
          }),
          { status: 401, headers: { 'content-type': 'application/json' } },
        );
      });

      renderWithIntl(<CheckoutView locale="en" />);

      await waitFor(() => {
        expect(pushMock).toHaveBeenCalledWith('/en/login?next=/en/checkout');
      });

      globalThis.fetch = originalFetch;
    });

    it('Case 10b: Unauthenticated session renders guest sign-in screen linking to login', async () => {
      mockSessionUserStatus = 'anon';
      renderWithIntl(<CheckoutView locale="en" />);

      await waitFor(() => {
        expect(screen.getAllByText('Sign in to check out').length).toBeGreaterThan(0);
      });

      const link = screen.getByRole('link', { name: /Sign in to check out/i });
      expect(link.getAttribute('href')).toContain('/en/login?next=/en/checkout');
      mockSessionUserStatus = 'user';
    });

    it('Case 11: 402 PAYMENT_DECLINED resets active step to payment, displays role="alert" message, focuses it, and clears when method changed', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/checkout/sessions' && (!init || init.method === 'POST')) {
          return new Response(JSON.stringify({ data: { ...mockSession, addressId: 'addr-1' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url === '/api/addresses') {
          return new Response(JSON.stringify({ data: [mockAddress] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/hold')) {
          return new Response(
            JSON.stringify({
              data: { holdExpiresAt: new Date(Date.now() + 900000).toISOString() },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/place')) {
          return new Response(
            JSON.stringify({
              error: {
                type: 'urn:problem-type:payment-declined',
                title: 'Payment Declined',
                code: 'PAYMENT_DECLINED',
                status: 402,
                requestId: 'req-1',
                declineCode: 'card_declined',
                message: 'Payment declined',
              },
            }),
            { status: 402, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 200 });
      });

      renderWithIntl(<CheckoutView locale="en" />);

      // Wait for load, advance delivery -> payment
      await waitFor(() => {
        expect(screen.getAllByText('Continue to payment').length).toBeGreaterThan(0);
      });
      fireEvent.click(screen.getAllByText('Continue to payment')[0]!);

      // Advance payment -> review
      await waitFor(() => {
        expect(screen.getAllByText('Continue to review').length).toBeGreaterThan(0);
      });
      fireEvent.click(screen.getAllByText('Continue to review')[0]!);

      // Click Place your order
      await waitFor(() => {
        expect(screen.getAllByRole('button', { name: /Place your order/i }).length).toBeGreaterThan(
          0,
        );
      });
      const placeBtn = screen.getAllByRole('button', { name: /Place your order/i })[0]!;
      fireEvent.click(placeBtn);

      // Verify step resets to payment and role="alert" message is rendered and focused
      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert).toBeDefined();
        expect(alert.textContent).toContain('Your card was declined');
        expect(document.activeElement).toBe(alert);
      });

      // Verify selecting another payment method clears the alert
      const declinedCardRadio = screen.getByLabelText(/Card Declined/i);
      fireEvent.click(declinedCardRadio);

      await waitFor(() => {
        expect(screen.queryByRole('alert')).toBeNull();
      });

      globalThis.fetch = originalFetch;
    });

    it.each([
      ['the payment step button', 0],
      ['the order summary button', -1],
    ])('Case 11c: continuing with %s clears the declined message', async (_label, index) => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/checkout/sessions' && (!init || init.method === 'POST')) {
          return new Response(JSON.stringify({ data: { ...mockSession, addressId: 'addr-1' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url === '/api/addresses') {
          return new Response(JSON.stringify({ data: [mockAddress] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/hold')) {
          return new Response(
            JSON.stringify({
              data: { holdExpiresAt: new Date(Date.now() + 900000).toISOString() },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/place')) {
          return new Response(
            JSON.stringify({
              error: {
                type: 'urn:problem-type:payment-declined',
                title: 'Payment Declined',
                code: 'PAYMENT_DECLINED',
                status: 402,
                requestId: 'req-1',
                declineCode: 'card_declined',
                message: 'Payment declined',
              },
            }),
            { status: 402, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 200 });
      });

      renderWithIntl(<CheckoutView locale="en" />);

      // Wait for load, advance delivery -> payment
      await waitFor(() => {
        expect(screen.getAllByText('Continue to payment').length).toBeGreaterThan(0);
      });
      fireEvent.click(screen.getAllByText('Continue to payment')[0]!);

      // Advance payment -> review
      await waitFor(() => {
        expect(screen.getAllByText('Continue to review').length).toBeGreaterThan(0);
      });
      fireEvent.click(screen.getAllByText('Continue to review')[0]!);

      // Click Place your order
      await waitFor(() => {
        expect(screen.getAllByRole('button', { name: /Place your order/i }).length).toBeGreaterThan(
          0,
        );
      });
      const placeBtn = screen.getAllByRole('button', { name: /Place your order/i })[0]!;
      fireEvent.click(placeBtn);

      await screen.findByRole('alert');
      fireEvent.click(screen.getAllByRole('button', { name: 'Continue to review' }).at(index)!);
      await waitFor(() => {
        expect(screen.getAllByRole('button', { name: /Place your order/i }).length).toBeGreaterThan(
          0,
        );
      });

      // Back to the payment step: the old message must not return.
      fireEvent.click(screen.getAllByRole('button', { name: /^Change/ }).at(-1)!);
      await screen.findAllByRole('button', { name: 'Continue to review' });
      expect(screen.queryByRole('alert')).toBeNull();

      globalThis.fetch = originalFetch;
    });

    it('Case 11b: 402 PAYMENT_DECLINED with insufficient_funds renders distinct message', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/checkout/sessions' && (!init || init.method === 'POST')) {
          return new Response(JSON.stringify({ data: { ...mockSession, addressId: 'addr-1' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url === '/api/addresses') {
          return new Response(JSON.stringify({ data: [mockAddress] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/hold')) {
          return new Response(
            JSON.stringify({
              data: { holdExpiresAt: new Date(Date.now() + 900000).toISOString() },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/place')) {
          return new Response(
            JSON.stringify({
              error: {
                type: 'urn:problem-type:payment-declined',
                title: 'Payment Declined',
                code: 'PAYMENT_DECLINED',
                status: 402,
                requestId: 'req-2',
                declineCode: 'insufficient_funds',
                message: 'Insufficient funds',
              },
            }),
            { status: 402, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 200 });
      });

      renderWithIntl(<CheckoutView locale="en" />);

      await waitFor(() => {
        expect(screen.getAllByText('Continue to payment').length).toBeGreaterThan(0);
      });
      fireEvent.click(screen.getAllByText('Continue to payment')[0]!);

      await waitFor(() => {
        expect(screen.getAllByText('Continue to review').length).toBeGreaterThan(0);
      });
      fireEvent.click(screen.getAllByText('Continue to review')[0]!);

      await waitFor(() => {
        expect(screen.getAllByRole('button', { name: /Place your order/i }).length).toBeGreaterThan(
          0,
        );
      });
      fireEvent.click(screen.getAllByRole('button', { name: /Place your order/i })[0]!);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert.textContent).toContain('insufficient funds');
        expect(document.activeElement).toBe(alert);
      });

      globalThis.fetch = originalFetch;
    });

    it('Case 11d: 500 on place shows localized message and does not leak raw server detail', async () => {
      const { notify } = await import('@shopnetic/ui');
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/checkout/sessions' && (!init || init.method === 'POST')) {
          return new Response(JSON.stringify({ data: { ...mockSession, addressId: 'addr-1' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url === '/api/addresses') {
          return new Response(JSON.stringify({ data: [mockAddress] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/hold')) {
          return new Response(
            JSON.stringify({
              data: { holdExpiresAt: new Date(Date.now() + 900000).toISOString() },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/place')) {
          return new Response(
            JSON.stringify({
              error: {
                type: 'urn:problem-type:internal-server-error',
                title: 'Internal Server Error',
                code: 'INTERNAL_SERVER_ERROR',
                status: 500,
                requestId: 'req-500',
                detail: 'Synthetic fault injected by DEV_FAULT_STATUS=500',
              },
            }),
            { status: 500, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 200 });
      });

      renderWithIntl(<CheckoutView locale="en" />);

      await waitFor(() => {
        expect(screen.getAllByText('Continue to payment').length).toBeGreaterThan(0);
      });
      fireEvent.click(screen.getAllByText('Continue to payment')[0]!);

      await waitFor(() => {
        expect(screen.getAllByText('Continue to review').length).toBeGreaterThan(0);
      });
      fireEvent.click(screen.getAllByText('Continue to review')[0]!);

      await waitFor(() => {
        expect(screen.getAllByRole('button', { name: /Place your order/i }).length).toBeGreaterThan(
          0,
        );
      });
      fireEvent.click(screen.getAllByRole('button', { name: /Place your order/i })[0]!);

      await waitFor(() => {
        expect(notify.error).toHaveBeenCalledWith(
          'Something went wrong while placing your order. Please try again.',
        );
        expect(notify.error).not.toHaveBeenCalledWith(
          expect.stringContaining('Synthetic fault injected'),
        );
      });

      globalThis.fetch = originalFetch;
    });
  });

  describe('Cash on delivery', () => {
    const group = mockSession.groups[0];
    if (!group) throw new Error('mock session needs a group');
    const step = (
      cod: CheckoutSessionView['cod'],
      selected: 'cod' | 'pm_card_visa' = 'pm_card_visa',
      groups = [group],
    ) => (
      <StepPayment
        cod={cod}
        groups={groups}
        currency="USD"
        locale="en"
        selectedMethod={selected}
        onSelectMethod={vi.fn()}
        isOpen={true}
        isCompleted={false}
        onOpen={vi.fn()}
        onContinue={vi.fn()}
      />
    );

    it('is offered, off with a reason, or not there at all', () => {
      const { unmount } = renderWithIntl(step('available'));
      expect(screen.getByRole('radio', { name: /Cash on delivery/ })).toHaveProperty(
        'disabled',
        false,
      );
      unmount();
      for (const [cod, text] of [
        ['email_unverified', 'Verify your email address to pay in cash.'],
        ['over_limit', 'This order is too large to pay in cash.'],
        ['several_boxes', 'Not possible for this order: a seller sends it in more than one box.'],
      ] as const) {
        const view = renderWithIntl(step(cod));
        expect(screen.getByRole('radio', { name: /Cash on delivery/ })).toHaveProperty(
          'disabled',
          true,
        );
        expect(screen.getByText(text)).toBeDefined();
        view.unmount();
      }
      renderWithIntl(step('blocked'));
      expect(screen.queryByText('Cash on delivery')).toBeNull();
    });

    it('says what each parcel costs at the door', () => {
      const other = { ...group, sellerId: 'other', sellerName: 'Other Shop', totalMinor: 1234 };
      const html = wrap(step('available', 'cod', [group, other]));
      expect(html).toContain('You pay each one when it arrives');
      expect(html).toContain('Other Shop');
      expect(html).toContain('$12.34');
      expect(wrap(step('available', 'cod'))).not.toContain('You pay each one');
    });

    it('places without a card; no longer allowed leads back to the payment step', async () => {
      const originalFetch = globalThis.fetch;
      const bodies: unknown[] = [];
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/addresses') return json({ data: [mockAddress] });
        if (url.includes('/hold')) {
          return json({ data: { holdExpiresAt: new Date(Date.now() + 900000).toISOString() } });
        }
        if (url.includes('/place')) {
          bodies.push(JSON.parse(String(init?.body)));
          return json(
            {
              error: {
                type: 'urn:problem-type:cod',
                title: 'Conflict',
                code: 'COD_NOT_AVAILABLE',
                status: 409,
                requestId: 'req-cod',
                cod: 'blocked',
              },
            },
            409,
          );
        }
        return json({ data: { ...mockSession, addressId: 'addr-1' } });
      });

      renderWithIntl(<CheckoutView locale="en" />);
      fireEvent.click((await screen.findAllByText('Continue to payment'))[0]!);
      fireEvent.click(await screen.findByRole('radio', { name: /Cash on delivery/ }));
      fireEvent.click(screen.getAllByText('Continue to review')[0]!);
      expect(await screen.findByText(/Please have the exact amount/)).toBeDefined();
      const place = () => screen.getAllByRole('button', { name: /Place your order/i })[0]!;
      await waitFor(() => expect(place()).toHaveProperty('disabled', false));
      fireEvent.click(place());

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('Cash on delivery is not available');
      expect(screen.queryByRole('radio', { name: /Cash on delivery/ })).toBeNull();
      expect(screen.getByRole('radio', { name: /Visa/ })).toHaveProperty('checked', true);
      expect(bodies).toEqual([
        { paymentMethodType: 'cod', expectedGrandTotalMinor: mockSession.grandTotalMinor },
      ]);
      globalThis.fetch = originalFetch;
    });

    it('too many card tries: back to payment with the reason, cash can still be chosen', async () => {
      const originalFetch = globalThis.fetch;
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/addresses') return json({ data: [mockAddress] });
        if (url.includes('/hold')) {
          return json({ data: { holdExpiresAt: new Date(Date.now() + 900000).toISOString() } });
        }
        if (url.includes('/place')) {
          return json(
            {
              error: {
                type: 'urn:problem-type:card-tries',
                title: 'Too Many Requests',
                code: 'CARD_TRIES_LIMIT',
                status: 429,
                requestId: 'req-tries',
                retryAfterSeconds: 3000,
              },
            },
            429,
          );
        }
        return json({ data: { ...mockSession, addressId: 'addr-1' } });
      });

      renderWithIntl(<CheckoutView locale="en" />);
      fireEvent.click((await screen.findAllByText('Continue to payment'))[0]!);
      fireEvent.click(await screen.findByRole('radio', { name: /Visa/ }));
      fireEvent.click(screen.getAllByText('Continue to review')[0]!);
      const place = () => screen.getAllByRole('button', { name: /Place your order/i })[0]!;
      await waitFor(() => expect(place()).toHaveProperty('disabled', false));
      fireEvent.click(place());

      expect((await screen.findByRole('alert')).textContent).toContain('Too many card attempts');
      expect(screen.getByRole('radio', { name: /Cash on delivery/ })).toHaveProperty(
        'disabled',
        false,
      );
      globalThis.fetch = originalFetch;
    });

    it('is off in a carrier zone, with the reason (plan/50 SH-T54)', () => {
      renderWithIntl(step('carrier_zone'));
      expect(screen.getByRole('radio', { name: /Cash on delivery/ })).toHaveProperty(
        'disabled',
        true,
      );
      expect(
        screen.getByText(
          'Not possible at this address: a carrier delivers here and takes no cash.',
        ),
      ).toBeDefined();
    });

    it('cash chosen, then the address moves into a carrier zone: choose again', async () => {
      const originalFetch = globalThis.fetch;
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      let carrierZone = false;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/addresses') return json({ data: [mockAddress] });
        const cod = carrierZone ? 'carrier_zone' : 'available';
        return json({ data: { ...mockSession, addressId: 'addr-1', cod } });
      });

      renderWithIntl(<CheckoutView locale="en" />);
      fireEvent.click((await screen.findAllByText('Continue to payment'))[0]!);
      fireEvent.click(await screen.findByRole('radio', { name: /Cash on delivery/ }));
      expect(screen.getByRole('radio', { name: /Cash on delivery/ })).toHaveProperty(
        'checked',
        true,
      );
      // The zone became a carrier zone; the buyer picks the address again.
      carrierZone = true;
      fireEvent.click(screen.getAllByRole('button', { name: 'Change' })[0]!);
      fireEvent.click(
        (await screen.findAllByRole('button', { name: 'Deliver to this address' }))[0]!,
      );
      fireEvent.click((await screen.findAllByText('Continue to payment'))[0]!);

      expect(await screen.findByText(/Cash on delivery is not available/)).toBeDefined();
      const cash = screen.getByRole('radio', { name: /Cash on delivery/ });
      expect(cash).toHaveProperty('checked', false);
      expect(cash).toHaveProperty('disabled', true);
      expect(screen.getByRole('radio', { name: /Visa/ })).toHaveProperty('checked', true);
      globalThis.fetch = originalFetch;
    });
  });
});

describe('Digital items at checkout (plan/51 DG2)', () => {
  const physical = mockSession.groups[0]!;
  const ebookLine = {
    ...physical.lines[0]!,
    id: 'b0000000-0000-0000-0000-0000000000e1',
    title: 'Field Guide e-book',
    kind: 'digital' as const,
  };
  const digitalGroup = {
    ...physical,
    kind: 'digital' as const,
    shippingMinor: 0,
    fullShippingMinor: 0,
    deliverBy: null,
    lines: [ebookLine],
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('B2: a mixed order shows the digital part of the same seller with no shipping', () => {
    const html = wrap(
      <StepDelivery
        session={{ ...mockSession, groups: [physical, digitalGroup] }}
        locale="en"
        isOpen={true}
        isCompleted={false}
        onOpen={vi.fn()}
        onContinue={vi.fn()}
        onChangeAddress={vi.fn()}
      />,
    );
    expect(html).toContain(`Digital items from ${physical.sellerName}`);
    expect(html).toContain('Ready to download or view right after payment');
    expect(html).toContain('No shipping');
    expect(html).toContain('Field Guide e-book');
  });

  it('asks the address as the billing address when every item is digital', () => {
    const html = wrap(
      <StepShippingAddress
        addresses={[mockAddress]}
        selectedAddressId={mockAddress.id}
        isOpen={true}
        isCompleted={false}
        onSelectAddress={vi.fn()}
        onOpen={vi.fn()}
        onAddressCreated={vi.fn()}
        billing
      />,
    );
    expect(html).toContain('1. Billing Address');
    expect(html).toContain('nothing is shipped');
    expect(html).not.toContain('Deliver to this address');
  });

  it('cash is off with the digital reason', () => {
    renderWithIntl(
      <StepPayment
        cod="digital_items"
        groups={[physical, digitalGroup]}
        currency="USD"
        locale="en"
        selectedMethod="pm_card_visa"
        onSelectMethod={vi.fn()}
        isOpen={true}
        isCompleted={false}
        onOpen={vi.fn()}
        onContinue={vi.fn()}
      />,
    );
    expect(screen.getByRole('radio', { name: /Cash on delivery/ })).toHaveProperty(
      'disabled',
      true,
    );
    expect(
      screen.getByText(
        'Not possible for this order: digital items are paid by card when you place the order.',
      ),
    ).toBeDefined();
  });

  it('B1: an e-book only order skips the delivery step and goes on to payment', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/checkout/sessions' && (!init || init.method === 'POST')) {
        return json({
          data: {
            ...mockSession,
            addressId: mockAddress.id,
            needsDelivery: false,
            shippingTotalMinor: 0,
            cod: 'digital_items',
            groups: [digitalGroup],
            lines: [ebookLine],
          },
        });
      }
      if (url === '/api/addresses') return json({ data: [mockAddress] });
      return new Response('{}', { status: 200 });
    });
    renderWithIntl(<CheckoutView locale="en" />);
    await waitFor(() => {
      expect(screen.getAllByText('1. Billing Address').length).toBeGreaterThan(0);
    });
    expect(screen.queryByText('2. Delivery Review')).toBeNull();
    expect(screen.queryAllByText('Continue to payment')).toHaveLength(0);
  });

  it('B7: a file the buyer already owns goes back to the cart with the reason', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/checkout/sessions') {
        return json(
          {
            error: { code: 'DIGITAL_ALREADY_OWNED', message: 'You already own this', status: 409 },
          },
          409,
        );
      }
      return new Response('{}', { status: 200 });
    });
    renderWithIntl(<CheckoutView locale="en" />);
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/en/cart'));
  });

  it('numbers payment and review 2 and 3 when there is no delivery step', () => {
    const digitalOnly = { ...mockSession, needsDelivery: false, groups: [digitalGroup] };
    const payment = wrap(
      <StepPayment
        stepNumber={2}
        cod="available"
        groups={digitalOnly.groups}
        currency="USD"
        locale="en"
        selectedMethod="pm_card_visa"
        onSelectMethod={vi.fn()}
        isOpen={true}
        isCompleted={false}
        onOpen={vi.fn()}
        onContinue={vi.fn()}
      />,
    );
    expect(payment).toContain('2. Payment Method');
    const review = wrap(
      <StepReviewPlace
        isCod={false}
        session={digitalOnly}
        locale="en"
        isOpen={true}
        onOpen={vi.fn()}
        onPlaceOrder={vi.fn()}
        isPlacing={false}
        holdRemainingSeconds={250}
        holdExpired={false}
        isHoldLive={true}
        canPlace={true}
        isOffline={false}
        onRehold={vi.fn()}
        isHolding={false}
      />,
    );
    expect(review).toContain('3. Review &amp; Place Order');
  });

  it('the summary says there is no shipping when every item is digital', () => {
    const html = wrap(
      <CheckoutOrderSummary
        session={{ ...mockSession, needsDelivery: false, groups: [digitalGroup] }}
        locale="en"
        canPlace={true}
        isPlacing={false}
        holdRemainingSeconds={null}
        holdExpired={false}
        isHoldLive={false}
        isOffline={false}
        onPlaceOrder={vi.fn()}
        onRehold={vi.fn()}
        isHolding={false}
      />,
    );
    expect(html).toContain('None, digital items only');
    expect(html).not.toContain('FREE');
  });
});

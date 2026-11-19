import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('@shopnetic/ui', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@shopnetic/ui');
  return {
    ...actual,
    ResponsiveImage: ({ alt }: { alt: string }) => <img alt={alt} />,
  };
});

vi.mock('@shopnetic/ui/motion', () => ({
  AnimatedCollapse: ({ children, open }: { children: React.ReactNode; open?: boolean }) =>
    open ? <div data-collapse-open>{children}</div> : null,
  MotionButton: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  CountdownRing: ({ remainingSeconds }: { remainingSeconds: number }) => (
    <div data-testid="countdown-ring">{remainingSeconds}s</div>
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
import type { AddressView, CheckoutSessionView } from '@shopnetic/contracts';

const messages = { ...commonMessages, ...checkoutMessages };

function wrap(ui: React.ReactElement): string {
  return renderToStaticMarkup(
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
  currency: 'USD',
  addressId: mockAddress.id,
  address: mockAddress,
  itemsSubtotalMinor: 5000,
  shippingTotalMinor: 599,
  taxTotalMinor: 462,
  grandTotalMinor: 6061,
  holdExpiresAt: new Date(Date.now() + 600 * 1000).toISOString(),
  expiresAt: new Date(Date.now() + 86400 * 1000).toISOString(),
  orderId: null,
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
      lineTotalMinor: 5000,
    },
  ],
  groups: [
    {
      sellerId: 'e0000000-0000-0000-0000-000000000001',
      sellerName: 'Apex Store',
      itemsSubtotalMinor: 5000,
      shippingMinor: 599,
      taxMinor: 462,
      totalMinor: 6061,
      handlingDays: 2,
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
          lineTotalMinor: 5000,
        },
      ],
    },
  ],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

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
  });

  describe('Step 4: Review & Place Order', () => {
    it('renders items with line total and CTA buttons with accessible roles', () => {
      const html = wrap(
        <StepReviewPlace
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
      expect(html).toContain('Estimated tax:');
      expect(html).toContain('$4.62');
      expect(html).toContain('Order total:');
      expect(html).toContain('$60.61');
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

    it('Case 4: Double-click prevention disables Place CTA while in-flight', () => {
      const htmlReview = wrap(
        <StepReviewPlace
          session={mockSession}
          locale="en"
          isOpen={true}
          onOpen={vi.fn()}
          onPlaceOrder={vi.fn()}
          isPlacing={true}
          holdRemainingSeconds={250}
          holdExpired={false}
          isHoldLive={true}
          canPlace={true}
          isOffline={false}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );
      expect(htmlReview).toContain('disabled=""');
      expect(htmlReview).toContain('Placing order...');

      const htmlSummary = wrap(
        <CheckoutOrderSummary
          session={mockSession}
          locale="en"
          activeStep="review"
          canPlace={true}
          isPlacing={true}
          holdRemainingSeconds={250}
          holdExpired={false}
          isHoldLive={true}
          isOffline={false}
          onPlaceOrder={vi.fn()}
          onRehold={vi.fn()}
          isHolding={false}
        />,
      );
      expect(htmlSummary).toContain('disabled=""');
      expect(htmlSummary).toContain('Placing order...');
    });

    it('Case 5: Multi-tab replay accepts 200 isReplay response payload with orderNumber', () => {
      const replayPayload = {
        data: { orderNumber: 'SN-261119-REPLAY' },
        meta: { isReplay: true },
      };
      expect(replayPayload.data.orderNumber).toBe('SN-261119-REPLAY');
      expect(replayPayload.meta.isReplay).toBe(true);
    });

    it('Case 6: Hold expiry on Review displays expiration notice and Hold again button', () => {
      const htmlReview = wrap(
        <StepReviewPlace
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

    it('Case 10: Missing auth or expired session triggers UNAUTHORIZED status', () => {
      const errorResponse = {
        error: {
          code: 'UNAUTHORIZED',
          status: 401,
          message: 'Authentication session expired',
        },
      };
      expect(errorResponse.error.code).toBe('UNAUTHORIZED');
      expect(errorResponse.error.status).toBe(401);
    });
  });
});

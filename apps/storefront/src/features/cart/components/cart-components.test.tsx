import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('@shopnetic/ui', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@shopnetic/ui');
  return {
    ...actual,
    Drawer: ({ children, open }: { children: React.ReactNode; open?: boolean }) =>
      open ? <div data-drawer>{children}</div> : null,
    DrawerContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DrawerHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DrawerTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
    DrawerBody: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  };
});
import cartMessages from '../../../../messages/en/cart.json';
import commonMessages from '../../../../messages/en/common.json';
import { CartEmptyState } from './cart-empty-state';
import { CartAlertBanner } from './cart-alert-banner';
import { CartSummarySidebar } from './cart-summary-sidebar';
import { SellerCartGroup } from './seller-cart-group';
import { UnavailableItemsSection } from './unavailable-items-section';
import { CartDrawer } from './cart-drawer';
import { SavedForLaterSection } from './saved-for-later-section';
import { CartLineItem as CartLineItemView } from './cart-line-item';
import { savedItemsEnvelopeSchema, type CartLineItem, type SavedItem } from '@shopnetic/contracts';

const messages = { ...commonMessages, ...cartMessages };

function wrap(ui: React.ReactElement): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );
}

const mockLineItem: CartLineItem = {
  id: 'item-1',
  offerId: 'offer-1',
  variantId: 'var-1',
  sellerId: 'seller-1',
  qty: 2,
  unitPriceMinor: 2500,
  addedPriceMinor: 2500,
  currency: 'USD',
  lineTotalMinor: 5000,
  snapshot: {
    productTitle: { en: 'Wireless Headphones' },
    variantTitle: 'Matte Black',
    sku: 'WH-BLK',
    mediaStorageKey: null,
    sellerName: 'Audio Direct',
    condition: 'new',
  },
  isAvailable: true,
  availableStock: 10,
  minQty: 1,
  maxQty: 10,
  alerts: [],
  updatedAt: new Date().toISOString(),
};

describe('Cart UI Components', () => {
  it('CartEmptyState renders empty message and link to search', () => {
    const html = wrap(<CartEmptyState locale="en" />);
    expect(html).toContain('Your cart is empty');
    expect(html).toContain('Continue shopping');
    expect(html).toContain('href="/en/search"');
  });

  it('CartAlertBanner renders review button for unacknowledged alerts', () => {
    const html = wrap(
      <CartAlertBanner
        alerts={[
          {
            id: 'alert-1',
            cartItemId: 'item-1',
            changeType: 'price_increased',
            severity: 'action_required',
            oldValue: { oldPriceMinor: 2000 },
            newValue: { newPriceMinor: 2500 },
            acknowledgedAt: null,
            createdAt: new Date().toISOString(),
          },
        ]}
        onReview={vi.fn()}
      />,
    );
    expect(html).toContain('Some items in your cart need attention');
    expect(html).toContain('Review');
    // Ensure "Dismiss All" is NOT present per owner decision 1
    expect(html).not.toContain('Dismiss All');
  });

  it('CartSummarySidebar displays subtotal, shipping notice, and checkout CTA without unbacked buyer protection claim', () => {
    const html = wrap(
      <CartSummarySidebar
        itemCount={2}
        subtotalMinor={5000}
        currency="USD"
        locale="en"
        canCheckout={true}
      />,
    );
    expect(html).toContain('Order Summary');
    expect(html).toContain('$50.00');
    expect(html).toContain('Calculated at checkout');
    expect(html).toContain('Sign in to check out');
    expect(html).toContain('/en/login?next=/en/checkout');
    // Ensure "Shopnetic Buyer Protection" is NOT present (P7)
    expect(html).not.toContain('Shopnetic Buyer Protection');
  });

  it('SellerCartGroup renders seller header and per-seller subtotal', () => {
    const html = wrap(
      <SellerCartGroup
        sellerId="seller-1"
        sellerName="Audio Direct"
        subtotalMinor={5000}
        currency="USD"
        items={[mockLineItem]}
        locale="en"
        onUpdateQty={vi.fn()}
        onRemove={vi.fn()}
        onSaveForLater={vi.fn()}
        onAcknowledgeAlert={vi.fn()}
      />,
    );
    expect(html).toContain('Sold by:');
    expect(html).toContain('Audio Direct');
    expect(html).toContain('Seller subtotal:');
    expect(html).toContain('$50.00');
    expect(html).toContain('Wireless Headphones');
  });

  it('UnavailableItemsSection displays out-of-stock items and reason', () => {
    const unavailableItem: CartLineItem = {
      ...mockLineItem,
      id: 'item-unavailable',
      isAvailable: false,
      alerts: [
        {
          id: 'alert-2',
          cartItemId: 'item-unavailable',
          changeType: 'out_of_stock',
          severity: 'blocking',
          oldValue: {},
          newValue: {},
          acknowledgedAt: null,
          createdAt: new Date().toISOString(),
        },
      ],
    };

    const html = wrap(
      <UnavailableItemsSection
        items={[unavailableItem]}
        locale="en"
        onRemove={vi.fn()}
        onSaveForLater={vi.fn()}
      />,
    );
    expect(html).toContain('Unavailable Items');
    expect(html).toContain('out of stock');
    expect(html).toContain('Save for later');
  });

  it('CartDrawer displays added item title and subtotal', () => {
    const html = wrap(
      <CartDrawer
        open={true}
        onOpenChange={vi.fn()}
        addedItem={{
          productTitle: 'Wireless Headphones',
          variantTitle: 'Matte Black',
          mediaUrl: null,
          priceMinor: 2500,
          qty: 1,
          currency: 'USD',
          wasClamped: true,
          clampedLimit: 1,
        }}
        cart={null}
        locale="en"
      />,
    );
    expect(html).toContain('Added to Cart');
    expect(html).toContain('Wireless Headphones');
    expect(html).toContain('View Cart');
    expect(html).toContain('Only 1 available in stock');
    expect(html).toContain('href="/en/login?next=/en/checkout"');
  });

  it('SavedForLaterSection renders items parsed from real API envelope schema (P1)', () => {
    // Real API envelope format: { data: SavedItem[] }
    const rawApiEnvelope = {
      data: [
        {
          id: '019340f1-0000-7000-8000-000000000001',
          offerId: '019340f1-0000-7000-8000-000000000002',
          variantId: '019340f1-0000-7000-8000-000000000003',
          sellerId: '019340f1-0000-7000-8000-000000000004',
          savedPriceMinor: 2500,
          currency: 'USD',
          snapshot: {
            productTitle: { en: 'Saved Wireless Earbuds' },
            variantTitle: 'White',
            sku: 'EAR-WHT',
            mediaStorageKey: null,
            sellerName: 'Sound Pros',
            condition: 'new',
          },
          createdAt: new Date().toISOString(),
          alerts: [],
        },
      ],
    };

    const parsed = savedItemsEnvelopeSchema.safeParse(rawApiEnvelope);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const savedItems: SavedItem[] = parsed.data.data;
    const html = wrap(
      <SavedForLaterSection
        savedItems={savedItems}
        locale="en"
        onMoveToCart={vi.fn()}
        onRemoveSaved={vi.fn()}
      />,
    );
    expect(html).toContain('Saved for Later (1)');
    expect(html).toContain('Saved Wireless Earbuds');
    expect(html).toContain('Move to Cart');
    expect(html).toContain('$25.00');
  });

  it('CartLineItem renders stepper and quick action buttons with >= 44px tap targets (P5)', () => {
    const html = wrap(
      <SellerCartGroup
        sellerId="seller-1"
        sellerName="Audio Direct"
        subtotalMinor={5000}
        currency="USD"
        items={[mockLineItem]}
        locale="en"
        onUpdateQty={vi.fn()}
        onRemove={vi.fn()}
        onSaveForLater={vi.fn()}
        onAcknowledgeAlert={vi.fn()}
      />,
    );
    // Check for min-h-[44px] and min-w-[44px] on stepper buttons
    expect(html).toContain('min-w-[44px]');
    expect(html).toContain('min-h-[44px]');
    expect(html).toContain('Save for later');
    expect(html).toContain('Remove');
  });
  it('CartLineItem shows a per-line spinner instead of the qty while that line is saving (12c)', () => {
    const props = {
      sellerId: 'seller-1',
      sellerName: 'Audio Direct',
      subtotalMinor: 5000,
      currency: 'USD' as const,
      items: [mockLineItem],
      locale: 'en',
      onUpdateQty: vi.fn(),
      onRemove: vi.fn(),
      onSaveForLater: vi.fn(),
      onAcknowledgeAlert: vi.fn(),
    };
    const idle = wrap(<SellerCartGroup {...props} />);
    expect(idle).toContain('aria-busy="false"');
    expect(idle).not.toContain('Updating quantity');

    const saving = wrap(<SellerCartGroup {...props} busyItemIds={new Set([mockLineItem.id])} />);
    expect(saving).toContain('aria-busy="true"');
    expect(saving).toContain('Updating quantity');
  });

  it('SavedForLaterSection trash button has an action label, not a past-tense status (12c)', () => {
    const saved = savedItemsEnvelopeSchema.parse({
      data: [
        {
          id: '01a1ee00-0000-7000-8000-000000000101',
          offerId: '01a1ee00-0000-7000-8000-000000000102',
          variantId: '01a1ee00-0000-7000-8000-000000000103',
          sellerId: '01a1ee00-0000-7000-8000-000000000104',
          savedPriceMinor: 2500,
          currency: 'USD',
          snapshot: {
            productTitle: { en: 'Saved Earbuds' },
            variantTitle: 'Black',
            sku: 'SKU-1',
            mediaStorageKey: null,
            sellerName: 'Audio Direct',
            condition: 'new',
          },
          createdAt: '2026-11-18T10:00:00.000Z',
          alerts: [],
        },
      ],
    }).data;
    const html = wrap(
      <SavedForLaterSection
        savedItems={saved}
        locale="en"
        onMoveToCart={vi.fn()}
        onRemoveSaved={vi.fn()}
      />,
    );
    expect(html).toContain('aria-label="Remove from saved items"');
    expect(html).not.toContain('aria-label="Removed from saved items"');
  });

  it('CartLineItem is optimistic: qty and line total change on click, one debounced request (plan/40 6.2)', () => {
    vi.useFakeTimers();
    const onPreviewQty = vi.fn();
    const onUpdateQty = vi.fn(() => Promise.resolve());
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <CartLineItemView
          item={mockLineItem}
          locale="en"
          onUpdateQty={onUpdateQty}
          onPreviewQty={onPreviewQty}
          onRemove={vi.fn()}
          onSaveForLater={vi.fn(() => Promise.resolve())}
          onAcknowledgeAlert={vi.fn(() => Promise.resolve())}
        />
      </NextIntlClientProvider>,
    );
    const plus = screen.getByRole('button', { name: 'Increase quantity' });
    fireEvent.click(plus);
    fireEvent.click(plus);
    // Instant: preview per click, new qty shown, line total 4 × $25.00.
    expect(onPreviewQty).toHaveBeenNthCalledWith(1, 'item-1', 3);
    expect(onPreviewQty).toHaveBeenNthCalledWith(2, 'item-1', 4);
    expect(screen.getByLabelText('Quantity: 4')).toBeDefined();
    expect(document.body.textContent).toContain('$100.00');
    expect(onUpdateQty).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(400);
    });
    // One request for the final value.
    expect(onUpdateQty).toHaveBeenCalledTimes(1);
    expect(onUpdateQty).toHaveBeenCalledWith('item-1', 4, mockLineItem.updatedAt);
    vi.useRealTimers();
  });
});

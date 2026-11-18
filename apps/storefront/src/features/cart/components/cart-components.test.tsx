import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
import type { CartLineItem } from '@shopnetic/contracts';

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

  it('CartSummarySidebar displays subtotal, shipping notice, and checkout CTA', () => {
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
    expect(html).toContain('/en/login?next=/en/cart');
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
          availableStock: 1,
        }}
        cart={null}
        locale="en"
      />,
    );
    expect(html).toContain('Added to Cart');
    expect(html).toContain('Wireless Headphones');
    expect(html).toContain('View Cart');
    expect(html).toContain('Only 1 available in stock');
  });
});

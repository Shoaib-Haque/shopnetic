import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { render as rtlRender, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
import type { StorefrontProductDetail, StorefrontVariant } from '@shopnetic/contracts';
import catalogMessages from '../../../../messages/en/catalog.json';
import cartMessages from '../../../../messages/en/cart.json';
import { PdpBuyBox, SaleEndsLine, formatSaleEndDate } from './pdp-buy-box';
import { PdpSelectionProvider } from './pdp-selection';

const baseProduct: StorefrontProductDetail = {
  id: 'prod-1',
  slug: 'test-tee',
  titleI18n: { en: 'Test Tee' },
  descriptionI18n: { en: { type: 'doc', content: [] } },
  brandId: 'brand-1',
  brandName: 'Nike',
  brandSlug: 'nike',
  categoryId: 'cat-1',
  categoryName: { en: 'T-Shirts' },
  categorySlug: 't-shirts',
  categoryPath: ['fashion', 't-shirts'],
  basePriceMinor: 2000,
  currency: 'USD',
  ratingAvg: 0,
  ratingCount: 0,
  options: [],
  selectedVariantId: 'var-1',
  variants: [],
  media: [],
};

function render(variant: StorefrontVariant): string {
  const product: StorefrontProductDetail = {
    ...baseProduct,
    variants: [variant],
    selectedVariantId: variant.id,
  };

  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale="en"
      timeZone="UTC"
      messages={{ ...catalogMessages, ...cartMessages }}
    >
      <PdpSelectionProvider product={product} locale="en" initialVariantId={variant.id}>
        <PdpBuyBox />
      </PdpSelectionProvider>
    </NextIntlClientProvider>,
  );
}

describe('PdpBuyBox', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  afterEach(() => {
    cleanup();
  });
  const activeSaleVariant: StorefrontVariant = {
    id: 'var-1',
    sku: 'TEE-BLK-M',
    comboSignature: 'var-1',
    status: 'active',
    optionValues: [],
    buyBoxOfferId: 'off-1',
    buyBoxPriceMinor: 1400,
    inStock: true,
    offers: [
      {
        id: 'off-1',
        variantId: 'var-1',
        sellerId: 'sel-1',
        sellerName: 'Apex Sellers',
        sellerSlug: 'apex-sellers',
        isSellerVerified: true,
        priceMinor: 2000,
        salePriceMinor: 1400,
        saleEndsAt: '2026-11-25T12:00:00.000Z',
        currency: 'USD',
        condition: 'new',
        conditionNotes: null,
        handlingDays: 1,
        inStock: true,
        availableQuantity: 5,
      },
    ],
  };

  const regularPriceVariant: StorefrontVariant = {
    id: 'var-2',
    sku: 'TEE-BLK-L',
    comboSignature: 'var-2',
    status: 'active',
    optionValues: [],
    buyBoxOfferId: 'off-2',
    buyBoxPriceMinor: 2000,
    inStock: true,
    offers: [
      {
        id: 'off-2',
        variantId: 'var-2',
        sellerId: 'sel-1',
        sellerName: 'Apex Sellers',
        sellerSlug: 'apex-sellers',
        isSellerVerified: false,
        priceMinor: 2000,
        salePriceMinor: null,
        saleEndsAt: null,
        currency: 'USD',
        condition: 'new',
        conditionNotes: null,
        handlingDays: 1,
        inStock: true,
        availableQuantity: 10,
      },
    ],
  };

  it('renders sale ends date when saleEndsAt is provided', () => {
    const html = render(activeSaleVariant);
    expect(html).toContain('Sale ends');
    expect(html).toContain('Nov 25, 2026');
    expect(html).toContain('Apex Sellers');
  });

  it('does not render sale ends line when saleEndsAt is null', () => {
    const html = render(regularPriceVariant);
    expect(html).not.toContain('Sale ends');
    expect(html).toContain('Apex Sellers');
  });

  it('restores focus to Add to Cart button when mini-cart drawer closes via Esc (WCAG 2.4.3)', async () => {
    const uuidVariant: StorefrontVariant = {
      id: '019340f1-0000-7000-8000-000000000005',
      sku: 'TEE-BLK-M',
      comboSignature: '019340f1-0000-7000-8000-000000000005',
      status: 'active',
      optionValues: [],
      buyBoxOfferId: '019340f1-0000-7000-8000-000000000004',
      buyBoxPriceMinor: 1400,
      inStock: true,
      offers: [
        {
          id: '019340f1-0000-7000-8000-000000000004',
          variantId: '019340f1-0000-7000-8000-000000000005',
          sellerId: '019340f1-0000-7000-8000-000000000002',
          sellerName: 'Apex Sellers',
          sellerSlug: 'apex-sellers',
          isSellerVerified: true,
          priceMinor: 2000,
          salePriceMinor: 1400,
          saleEndsAt: '2026-11-25T12:00:00.000Z',
          currency: 'USD',
          condition: 'new',
          conditionNotes: null,
          handlingDays: 1,
          inStock: true,
          availableQuantity: 5,
        },
      ],
    };

    const validCart = {
      id: '019340f1-0000-7000-8000-000000000001',
      currency: 'USD',
      itemCount: 1,
      sellerCount: 1,
      subtotalMinor: 1400,
      updatedAt: '2026-11-20T10:00:00.000Z',
      canCheckout: true,
      groups: [
        {
          sellerId: '019340f1-0000-7000-8000-000000000002',
          sellerName: 'Apex Sellers',
          subtotalMinor: 1400,
          itemCount: 1,
          items: [
            {
              id: '019340f1-0000-7000-8000-000000000003',
              offerId: '019340f1-0000-7000-8000-000000000004',
              variantId: '019340f1-0000-7000-8000-000000000005',
              sellerId: '019340f1-0000-7000-8000-000000000002',
              qty: 1,
              unitPriceMinor: 1400,
              addedPriceMinor: 1400,
              currency: 'USD',
              lineTotalMinor: 1400,
              snapshot: {
                productTitle: { en: 'Test Tee' },
                variantTitle: 'Medium',
                sku: 'TEE-BLK-M',
                mediaStorageKey: null,
                sellerName: 'Apex Sellers',
                condition: 'new',
              },
              isAvailable: true,
              availableStock: 5,
              minQty: 1,
              maxQty: 10,
              alerts: [],
              updatedAt: '2026-11-20T10:00:00.000Z',
            },
          ],
        },
      ],
      unavailableItems: [],
      unacknowledgedAlerts: [],
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(JSON.stringify({ data: validCart }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const product: StorefrontProductDetail = {
      ...baseProduct,
      variants: [uuidVariant],
      selectedVariantId: uuidVariant.id,
    };

    rtlRender(
      <NextIntlClientProvider
        locale="en"
        timeZone="UTC"
        messages={{ ...catalogMessages, ...cartMessages }}
      >
        <PdpSelectionProvider product={product} locale="en" initialVariantId={uuidVariant.id}>
          <PdpBuyBox />
        </PdpSelectionProvider>
      </NextIntlClientProvider>,
    );

    // Find the Add to Cart button
    const addToCartBtn = screen.getByRole('button', { name: /Add to cart/i });
    addToCartBtn.focus();
    expect(document.activeElement).toBe(addToCartBtn);

    // Open by keyboard: click or enter
    fireEvent.click(addToCartBtn);

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeTruthy();
    });

    // Close with Escape key
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape' });

    // Wait for drawer to close and assert focus returned to Add to Cart button
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(addToCartBtn);
    });

    fetchSpy.mockRestore();
  });
});

describe('formatSaleEndDate', () => {
  it('formats dates identically in UTC regardless of local timezone boundaries (23:30 vs 00:30 UTC)', () => {
    // 23:30 UTC on Nov 20 -> must format as Nov 20, 2026 even in UTC+X timezones
    expect(formatSaleEndDate('2026-11-20T23:30:00.000Z', 'en')).toBe('Nov 20, 2026');

    // 00:30 UTC on Nov 21 -> must format as Nov 21, 2026 even in UTC-X timezones
    expect(formatSaleEndDate('2026-11-21T00:30:00.000Z', 'en')).toBe('Nov 21, 2026');
  });

  it('falls back to YYYY-MM-DD on invalid ISO string', () => {
    expect(formatSaleEndDate('invalid-date-string', 'en')).toBe('invalid-da');
  });
});

describe('SaleEndsLine', () => {
  const baseNow = Date.parse('2026-11-18T10:00:00.000Z');

  function renderLine(props: {
    saleEndsAt: string;
    now?: number;
    initialMounted?: boolean;
  }): string {
    return renderToStaticMarkup(
      <NextIntlClientProvider
        locale="en"
        timeZone="UTC"
        messages={{ ...catalogMessages, ...cartMessages }}
      >
        <SaleEndsLine locale="en" {...props} />
      </NextIntlClientProvider>,
    );
  }

  it('SSR first paint renders stable UTC date even when <48h away to prevent hydration mismatch', () => {
    // 10 hours away: on SSR (initialMounted: false), renders date
    const saleEndsAt = new Date(baseNow + 10 * 3600 * 1000).toISOString();
    const html = renderLine({ saleEndsAt, now: baseNow, initialMounted: false });
    expect(html).toContain('Sale ends');
    expect(html).not.toContain('Ends in');
  });

  it('client mounted: 47h away renders relative countdown with ICU plural', () => {
    // Exactly 47 hours away
    const saleEndsAt = new Date(baseNow + 47 * 3600 * 1000).toISOString();
    const html = renderLine({ saleEndsAt, now: baseNow, initialMounted: true });
    expect(html).toContain('Ends in 47h 0m');
    expect(html).not.toContain('Sale ends');
  });

  it('client mounted: 49h away renders formatted UTC date', () => {
    // 49 hours away (>= 48h): renders formatted date
    const saleEndsAt = new Date(baseNow + 49 * 3600 * 1000).toISOString();
    const html = renderLine({ saleEndsAt, now: baseNow, initialMounted: true });
    expect(html).toContain('Sale ends Nov 20, 2026');
    expect(html).not.toContain('Ends in');
  });

  it('client mounted: countdown hits 0 (or negative) -> line is hidden', () => {
    // Expired by 1 second
    const saleEndsAt = new Date(baseNow - 1000).toISOString();
    const html = renderLine({ saleEndsAt, now: baseNow, initialMounted: true });
    expect(html).toBe('');
  });

  it('client mounted: sub-hour countdown renders only minutes', () => {
    // 45 minutes away
    const saleEndsAt = new Date(baseNow + 45 * 60 * 1000).toISOString();
    const html = renderLine({ saleEndsAt, now: baseNow, initialMounted: true });
    expect(html).toContain('Ends in 45m');
    expect(html).not.toContain('0h');
  });
});

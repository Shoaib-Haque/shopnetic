import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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

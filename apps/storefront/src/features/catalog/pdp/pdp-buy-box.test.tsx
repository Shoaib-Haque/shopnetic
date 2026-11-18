import { describe, it, expect } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { StorefrontProductDetail, StorefrontVariant } from '@shopnetic/contracts';
import catalogMessages from '../../../../messages/en/catalog.json';
import { PdpBuyBox } from './pdp-buy-box';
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
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={catalogMessages}>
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

import { describe, it, expect } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SearchDocument } from '@shopnetic/contracts';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../../../messages/en/catalog.json';
import { ProductCard } from './product-card';

function render(product: SearchDocument, shopSlug?: string): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <ProductCard product={product} locale="en" {...(shopSlug ? { shopSlug } : {})} />
    </NextIntlClientProvider>,
  );
}

describe('ProductCard', () => {
  const dummyProduct: SearchDocument = {
    id: 'v1',
    variantId: '018f0000-0000-7000-8000-000000000001',
    productId: '018f0000-0000-7000-8000-000000000002',
    sku: 'TEE-BLK-M',
    slug: 'crew-neck-tshirt',
    titleI18n: { en: 'Crew Neck T-Shirt' },
    title: 'Crew Neck T-Shirt',
    description: '100% organic cotton tee',
    brandId: '018f0000-0000-7000-8000-000000000003',
    brandName: 'Nike',
    brandSlug: 'nike',
    categoryId: '018f0000-0000-7000-8000-000000000004',
    categoryPath: ['apparel', 'tops'],
    categoryName: 'Tops',
    attributes: { color: 'black', size: 'M' },
    priceRangeMinor: { min: 2500, max: 3000 },
    primaryImageUrl: 'http://localhost:4000/uploads/tee.jpg',
    secondaryImageUrl: null,
    swatchHexes: [],
    variantCount: 1,
    categoryColorToken: null,
    sellerCount: 3,
    buyBoxWinnerOfferId: '018f0000-0000-7000-8000-000000000005',
    buyBoxPriceMinor: 2500,
    buyBoxCampaignName: null,
    buyBoxCampaignSlug: null,
    buyBoxCampaignType: null,
    buyBoxCampaignEndsAt: null,
    buyBoxCampaignSoldOut: false,
    buyBoxListPriceMinor: null,
    buyBoxCurrency: 'USD',
    buyBoxWinningSellerName: 'Apex Sellers',
    buyBoxSellerRatingAvg: null,
    buyBoxVolumeMaxBps: null,
    sellerSlugs: ['apex-sellers', 'beta-shop'],
    inStockSellerSlugs: ['apex-sellers'],
    sellerOffers: [
      {
        sellerSlug: 'apex-sellers',
        priceMinor: 2500,
        listPriceMinor: null,
        campaignName: null,
        campaignSlug: null,
        campaignType: null,
        campaignEndsAt: null,
        campaignSoldOut: false,
        currency: 'USD',
        inStock: true,
        volumeMaxBps: null,
      },
      {
        sellerSlug: 'beta-shop',
        priceMinor: 2900,
        listPriceMinor: 3100,
        campaignName: null,
        campaignSlug: null,
        campaignType: null,
        campaignEndsAt: null,
        campaignSoldOut: false,
        currency: 'USD',
        inStock: false,
        volumeMaxBps: null,
      },
    ],
    ratingAvg: 0,
    ratingCount: 0,
    weightedRating: 0,
    inStock: true,
    isActive: true,
    productKind: 'physical',
    isDigital: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  it('renders product title, brand, price and seller count', () => {
    const html = render(dummyProduct);

    expect(html).toContain('Crew Neck T-Shirt');
    expect(html).toContain('Nike');
    // Full price is exposed once for assistive tech; the visual split is aria-hidden.
    expect(html).toContain('$25.00');
    // Offers span a price range, so the line names the lowest offer.
    expect(html).toContain('3 offers from $25.00');
  });

  it('plan/51 DG-T58: a digital product says how it arrives; a physical one has no badge', () => {
    expect(render(dummyProduct)).not.toContain('Instant download');
    expect(render({ ...dummyProduct, productKind: 'digital_file', isDigital: true })).toContain(
      'Instant download',
    );
    expect(render({ ...dummyProduct, productKind: 'digital_key', isDigital: true })).toContain(
      'Licence key',
    );
  });

  it('links to PDP with locale and slug', () => {
    const html = render(dummyProduct);

    expect(html).toContain('href="/en/p/crew-neck-tshirt"');
  });

  it('names the single seller when there is only one offer', () => {
    const html = render({ ...dummyProduct, sellerCount: 1 });

    expect(html).toContain('Sold by Apex Sellers');
  });

  it('shows rating stars only when the product has ratings', () => {
    expect(render(dummyProduct)).not.toContain('out of 5 stars');
    expect(render({ ...dummyProduct, ratingAvg: 4.5, ratingCount: 12 })).toContain(
      '4.5 out of 5 stars',
    );
  });

  it('shows "Currently unavailable" instead of a price when no offer is priced', () => {
    const html = render({
      ...dummyProduct,
      buyBoxPriceMinor: null,
      priceRangeMinor: { min: 0, max: 0 },
      sellerCount: 0,
      buyBoxWinningSellerName: null,
      buyBoxVolumeMaxBps: null,
    });

    expect(html).toContain('Currently unavailable');
    expect(html).not.toContain('$');
  });

  it('shows out of stock badge when product is not in stock', () => {
    const oosProduct = { ...dummyProduct, inStock: false };
    const html = render(oosProduct);

    expect(html).toContain('Out of stock');
  });

  it('on a shop page shows that shop’s own price, list price and stock — not the buy box', () => {
    const html = render(dummyProduct, 'beta-shop');
    expect(html).toContain('$29.00');
    expect(html).toContain('$31.00');
    expect(html).not.toContain('$25.00');
    expect(html).toContain('Out of stock');
    expect(html).not.toContain('Sold by');
    expect(html).not.toContain('offers from');
  });

  it('CM2b: campaign badge with the struck own price, then the sold-out text', () => {
    const on = render({
      ...dummyProduct,
      buyBoxCampaignName: '12.12 Sale',
      buyBoxListPriceMinor: 3300,
    });
    expect(on).toContain('12.12 Sale');
    expect(on).toContain('$33.00');
    expect(on).not.toContain('Sold out at deal price');
    const gone = render({
      ...dummyProduct,
      buyBoxCampaignName: '12.12 Sale',
      buyBoxCampaignSoldOut: true,
    });
    expect(gone).toContain('Sold out at deal price');
    expect(gone).not.toContain('12.12 Sale');
    // A shop page names only that shop's campaign.
    expect(
      render({ ...dummyProduct, buyBoxCampaignName: '12.12 Sale' }, 'beta-shop'),
    ).not.toContain('12.12 Sale');
  });

  it('C5: "Volume discount" follows the buy-box seller, and on a shop page that shop (VP10)', () => {
    expect(render(dummyProduct)).not.toContain('Volume discount');
    expect(render({ ...dummyProduct, buyBoxVolumeMaxBps: 1000 })).toContain('Volume discount');
    const shopOnly = {
      ...dummyProduct,
      sellerOffers: dummyProduct.sellerOffers.map((o) =>
        o.sellerSlug === 'beta-shop' ? { ...o, volumeMaxBps: 500 } : o,
      ),
    };
    expect(render(shopOnly, 'beta-shop')).toContain('Volume discount');
    expect(render(shopOnly, 'apex-sellers')).not.toContain('Volume discount');
  });

  it('renders overlay link at z-[1] and brand link with self-start, w-fit and truncation (B1, B2, N1)', () => {
    const html = render(dummyProduct);

    // B1: Card overlay link sits at z-[1] (above the relative image container at stack level 0)
    expect(html).toContain('z-[1]');

    // N1: Brand link uses self-start and w-fit so it does not stretch across the card
    expect(html).toContain('self-start');
    expect(html).toContain('w-fit');

    // B2: Brand link constrains width and truncates
    expect(html).toContain('max-w-full');
    expect(html).toContain('truncate');
    expect(html).toContain('href="/en/brands/nike"');
  });
});

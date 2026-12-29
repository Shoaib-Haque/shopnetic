import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render as renderPlain, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import type { SearchDocument } from '@shopnetic/contracts';
import catalogMessages from '../../../../messages/en/catalog.json';
import { AisleProductTile } from './aisle-product-tile';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/features/auth/session-store', () => ({
  useSession: () => ({ status: 'anon' }),
}));

afterEach(cleanup);

const render = (ui: ReactElement) =>
  renderPlain(
    <NextIntlClientProvider locale="en" messages={catalogMessages}>
      {ui}
    </NextIntlClientProvider>,
  );

const baseProduct: SearchDocument = {
  id: 'v1',
  variantId: '018f0000-0000-7000-8000-000000000001',
  productId: '018f0000-0000-7000-8000-000000000002',
  sku: 'SHOE-1',
  slug: 'cloud-runner',
  titleI18n: { en: 'Cloud Runner Shoe' },
  title: 'Cloud Runner Shoe',
  description: 'Lightweight running shoe',
  brandId: null,
  brandName: 'Stride',
  brandSlug: 'stride',
  categoryId: '018f0000-0000-7000-8000-000000000004',
  categoryPath: ['fashion', 'shoes'],
  categoryName: 'Shoes',
  attributes: {},
  priceRangeMinor: { min: 12900, max: 12900 },
  primaryImageUrl: 'http://localhost:4000/uploads/shoe-1.webp',
  secondaryImageUrl: 'http://localhost:4000/uploads/shoe-2.webp',
  swatchHexes: [
    '#111111',
    '#ffffff',
    '#ff0000',
    '#00ff00',
    '#0000ff',
    '#ffff00',
    '#ff00ff',
    '#00ffff',
  ],
  variantCount: 8,
  categoryColorToken: 'style',
  sellerCount: 2,
  buyBoxWinnerOfferId: '018f0000-0000-7000-8000-000000000005',
  buyBoxPriceMinor: 12900,
  buyBoxCampaignName: null,
  buyBoxCampaignSlug: null,
  buyBoxCampaignType: null,
  buyBoxCampaignEndsAt: null,
  buyBoxCampaignSoldOut: false,
  buyBoxListPriceMinor: 15900,
  buyBoxCurrency: 'USD',
  buyBoxWinningSellerName: 'Field House',
  buyBoxSellerRatingAvg: null,
  buyBoxVolumeMaxBps: null,
  sellerSlugs: ['field-house'],
  inStockSellerSlugs: ['field-house'],
  sellerOffers: [],
  ratingAvg: 4.8,
  ratingCount: 42,
  weightedRating: 4.648,
  inStock: true,
  productKind: 'physical',
  isDigital: false,
  isActive: true,
  createdAt: 1000,
  updatedAt: 1000,
};

describe('AisleProductTile (plan/54 SR-T3, SR-T4, SR-T20, SR-P19)', () => {
  it('renders discount pill, 5 swatch dots with +3 overflow, and secondary hover image', () => {
    const { container } = render(<AisleProductTile product={baseProduct} locale="en" />);
    expect(screen.getByText('−19%')).toBeTruthy();
    expect(screen.getByText('+3')).toBeTruthy();
    expect(container.querySelector('img.alt-img')?.getAttribute('src')).toBe(
      'http://localhost:4000/uploads/shoe-2.webp',
    );
    expect(container.querySelector('article')?.className).toContain('a-style');
  });

  it('writes the real department name and shows a photo with a background edge to edge', () => {
    const { container, rerender } = render(
      <AisleProductTile
        locale="en"
        product={{
          ...baseProduct,
          primaryImageIsCutout: false,
          department: { slug: 'fashion', name: { en: 'Fashion' }, colorToken: 'style' },
        }}
      />,
    );
    expect(screen.queryByText('Fashion')).not.toBeNull();
    expect(container.querySelector('.aisle-tile.photo-style')).not.toBeNull();

    // Not looked at yet: the product stays on the colour, with the colour's own label.
    rerender(
      <NextIntlClientProvider locale="en" messages={catalogMessages}>
        <AisleProductTile locale="en" product={baseProduct} />
      </NextIntlClientProvider>,
    );
    expect(screen.queryByText('Style')).not.toBeNull();
    expect(container.querySelector('.photo-style')).toBeNull();
  });

  it('applies ticket-edge styling and badge for digital products', () => {
    const { container } = render(
      <AisleProductTile
        product={{
          ...baseProduct,
          isDigital: true,
          productKind: 'digital_file',
          buyBoxListPriceMinor: null,
        }}
        locale="en"
      />,
    );
    expect(container.querySelector('article')?.className).toContain('is-digital');
    expect(screen.getByText('Instant download')).toBeTruthy();
  });

  it('says "unavailable", never $0.00, when nobody sells the product (L3)', () => {
    const { container } = render(
      <AisleProductTile
        locale="en"
        product={{
          ...baseProduct,
          buyBoxPriceMinor: null,
          buyBoxListPriceMinor: null,
          priceRangeMinor: { min: 0, max: 0 },
          sellerCount: 0,
          buyBoxWinningSellerName: null,
        }}
      />,
    );
    expect(screen.getByText('Currently unavailable')).toBeTruthy();
    expect(container.textContent).not.toContain('$');
  });

  it('shows the rating and the offers with their lowest price together (L4, L8)', () => {
    render(
      <AisleProductTile
        locale="en"
        product={{ ...baseProduct, priceRangeMinor: { min: 11900, max: 15900 } }}
      />,
    );
    expect(screen.getByRole('img', { name: '4.8 out of 5 stars' })).toBeTruthy();
    expect(screen.getByText('2 offers from $119.00')).toBeTruthy();
  });

  it('names the only seller, and links the brand to its page (L4, L5)', () => {
    render(<AisleProductTile locale="en" product={{ ...baseProduct, sellerCount: 1 }} />);
    expect(screen.getByText('Sold by Field House')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Stride' }).getAttribute('href')).toBe(
      '/en/brands/stride',
    );
  });

  it('says when the deal is sold out, and keeps the digital badge next to another one (L6, L7)', () => {
    render(
      <AisleProductTile
        locale="en"
        product={{
          ...baseProduct,
          buyBoxCampaignName: 'Winter',
          buyBoxCampaignSoldOut: true,
          isDigital: true,
          productKind: 'digital_key',
          inStock: false,
        }}
      />,
    );
    expect(screen.getByText('Sold out at deal price')).toBeTruthy();
    expect(screen.queryByText('Winter')).toBeNull();
    expect(screen.getByText('Out of stock')).toBeTruthy();
    expect(screen.getByText('Licence key')).toBeTruthy();
  });

  it('strikes the regular price of a seller sale, and says how few are left (SR-D20, M4)', () => {
    const show = (over: Partial<SearchDocument>) => {
      const { container, unmount } = render(
        <AisleProductTile
          locale="en"
          product={{ ...baseProduct, buyBoxListPriceMinor: null, buyBoxLowStock: 3, ...over }}
        />,
      );
      const text = container.textContent ?? '';
      unmount();
      return text;
    };
    const sale = show({ buyBoxPriceMinor: 7000, buyBoxRegularPriceMinor: 10000 });
    expect(sale).toContain('$100.00');
    expect(sale).toContain('−30%');
    expect(sale).toContain('Only 3 left');
    expect(show({ buyBoxLowStock: null })).not.toContain('left');
    expect(show({ inStock: false })).not.toContain('left');
    expect(show({ isDigital: true })).not.toContain('left');
  });

  describe('on a shop page', () => {
    const offer: SearchDocument['sellerOffers'][number] = {
      sellerSlug: 'second-shop',
      priceMinor: 13500,
      listPriceMinor: null,
      campaignName: null,
      campaignSlug: null,
      campaignType: null,
      campaignEndsAt: null,
      campaignSoldOut: false,
      currency: 'USD',
      inStock: true,
      volumeMaxBps: null,
    };

    it('shows that shop’s price and no plus button when another shop has the best offer', () => {
      const { container } = render(
        <AisleProductTile
          product={{
            ...baseProduct,
            sellerSlugs: ['field-house', 'second-shop'],
            sellerOffers: [offer],
          }}
          locale="en"
          shopSlug="second-shop"
        />,
      );
      expect(container.textContent).toContain('135');
      expect(container.textContent).not.toContain('129');
      expect(screen.queryByText('−19%')).toBeNull();
      expect(container.querySelector('.aisle-add')).toBeNull();
    });

    it('keeps the plus button when this shop is the only seller', () => {
      const { container } = render(
        <AisleProductTile
          product={{ ...baseProduct, sellerSlugs: ['second-shop'], sellerOffers: [offer] }}
          locale="en"
          shopSlug="second-shop"
        />,
      );
      expect(container.querySelector('.aisle-add')).toBeTruthy();
    });
  });
});

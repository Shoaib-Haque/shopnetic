import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { PublicCampaignProduct } from '@shopnetic/contracts';
import catalogMessages from '../../../../messages/en/catalog.json';
import { AisleCampaignTile } from './aisle-campaign-tile';

vi.mock('@/features/auth/session-store', () => ({ useSession: () => ({ status: 'anon' }) }));

afterEach(cleanup);

const product: PublicCampaignProduct = {
  productId: '018f0000-0000-7000-8000-000000000001',
  slug: 'cloud-runner',
  variantId: '018f0000-0000-7000-8000-000000000002',
  titleI18n: { en: 'Cloud Runner' },
  brandName: null,
  brandSlug: null,
  primaryImageUrl: null,
  department: { slug: 'fashion', name: { en: 'Fashion' }, colorToken: null },
  priceMinor: 7500,
  listPriceMinor: 10000,
  currency: 'USD',
  inStock: true,
  ratingAvg: 0,
  ratingCount: 0,
  campaignName: 'Winter',
  campaignSlug: 'winter',
  campaignType: 'flash',
  campaignEndsAt: '2026-12-31T00:00:00.000Z',
  campaignSoldOut: false,
  dealClaimedPct: 40,
};

function show(over: Partial<PublicCampaignProduct> = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={catalogMessages}>
      <AisleCampaignTile product={{ ...product, ...over }} locale="en" showClaimed />
    </NextIntlClientProvider>,
  ).container;
}

describe('AisleCampaignTile (plan/54 SR-P3, plan/49)', () => {
  it('wears the colour and the name of its department, with discount and claimed share', () => {
    const container = show();
    expect(container.querySelector('article')?.className).toContain('a-style');
    expect(screen.getByText('Fashion')).toBeTruthy();
    expect(screen.getByText('−25%')).toBeTruthy();
    expect(screen.getByText('40% claimed')).toBeTruthy();
  });

  it('says when the deal is sold out, and out of stock before that', () => {
    show({ campaignSoldOut: true });
    expect(screen.getByText('Sold out at deal price')).toBeTruthy();
    expect(screen.queryByText('40% claimed')).toBeNull();
    cleanup();
    show({ campaignSoldOut: true, inStock: false });
    expect(screen.getByText('Out of stock')).toBeTruthy();
  });

  it('links the brand to its page (L5)', () => {
    show({ brandName: 'Stride', brandSlug: 'stride' });
    expect(screen.getByRole('link', { name: 'Stride' }).getAttribute('href')).toBe(
      '/en/brands/stride',
    );
  });
});

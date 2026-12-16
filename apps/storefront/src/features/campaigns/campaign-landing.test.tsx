// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PublicCampaignDetail, PublicCampaignProductsResponse } from '@shopnetic/contracts';
import catalogMessages from '../../../messages/en/catalog.json';
import { CampaignLandingView, CampaignProducts } from './campaign-landing';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const messages = { catalog: catalogMessages.catalog };

const baseCampaign: PublicCampaignDetail = {
  id: '01a22c12-0000-7000-8000-000000000001',
  slug: 'winter-flash',
  type: 'flash',
  status: 'live',
  name: { en: 'Winter Flash' },
  description: { en: 'Limited-time deals' },
  bannerUrl: 'http://localhost:4000/uploads/campaign/b1/desktop.jpg',
  bannerMobileUrl: 'http://localhost:4000/uploads/campaign/b1/mobile.jpg',
  startsAt: '2026-12-12T00:00:00.000Z',
  endsAt: '2026-12-12T12:00:00.000Z',
  runningCampaigns: [],
};

function renderView(
  campaign: PublicCampaignDetail,
  productsResponse: PublicCampaignProductsResponse | null = null,
) {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <CampaignLandingView campaign={campaign} locale="en">
        {productsResponse && (
          <CampaignProducts
            campaign={campaign}
            productsResponse={productsResponse}
            locale="en"
            activeCategory=""
            activeSort="discount_desc"
          />
        )}
      </CampaignLandingView>
    </NextIntlClientProvider>,
  );
}

describe('CampaignLandingView (CM-T29, CM-T30, CM-T33)', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders scheduled state with banner and notice, and no products', () => {
    renderView({ ...baseCampaign, status: 'scheduled' }, null);
    expect(screen.getByText('Winter Flash')).toBeDefined();
    expect(screen.getByText(/has not started yet/i)).toBeDefined();
    expect(screen.queryByText(/claimed/i)).toBeNull();
  });

  it('renders ended state with links to home and running campaigns', () => {
    renderView(
      {
        ...baseCampaign,
        status: 'ended',
        runningCampaigns: [
          {
            id: '01a22c12-0000-7000-8000-000000000002',
            slug: 'other-sale',
            type: 'event',
            status: 'live',
            name: { en: 'Other Live Sale' },
            description: null,
            bannerUrl: null,
            bannerMobileUrl: null,
            startsAt: '2026-12-12T00:00:00.000Z',
            endsAt: '2026-12-20T00:00:00.000Z',
            updatedAt: '2026-12-12T00:00:00.000Z',
          },
        ],
      },
      null,
    );
    expect(screen.getByText('This sale has ended')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to home' }).getAttribute('href')).toBe('/en');
    expect(screen.getByRole('link', { name: 'Other Live Sale' }).getAttribute('href')).toBe(
      '/en/campaigns/other-sale',
    );
  });

  it('renders empty state when live campaign has 0 matching products', () => {
    renderView(baseCampaign, {
      products: [],
      categories: [],
      page: 1,
      totalPages: 0,
      totalCount: 0,
    });
    expect(screen.getByText('No campaign offers are available right now.')).toBeDefined();
  });

  it('renders live cards with x % claimed on landing page', () => {
    renderView(baseCampaign, {
      products: [
        {
          productId: '01a22c12-0000-7000-8000-000000000010',
          slug: 'mug',
          variantId: '01a22c12-0000-7000-8000-000000000011',
          titleI18n: { en: 'Ceramic Mug' },
          brandName: 'Sol',
          brandSlug: 'sol',
          primaryImageUrl: null,
          priceMinor: 600,
          listPriceMinor: 1000,
          currency: 'USD',
          inStock: true,
          ratingAvg: 4.5,
          ratingCount: 3,
          campaignName: 'Winter Flash',
          campaignSlug: 'winter-flash',
          campaignType: 'flash',
          campaignEndsAt: '2026-12-12T12:00:00.000Z',
          campaignSoldOut: false,
          dealClaimedPct: 20,
        },
      ],
      categories: [],
      page: 1,
      totalPages: 1,
      totalCount: 1,
    });
    expect(screen.getByText('Ceramic Mug')).toBeDefined();
    expect(screen.getByText('20% claimed')).toBeDefined();
  });
});

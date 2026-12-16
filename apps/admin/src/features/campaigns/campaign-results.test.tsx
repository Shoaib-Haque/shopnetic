// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { AdminCampaign, AdminCampaignResultsResponse } from '@shopnetic/contracts';
import { AdminApiError } from '@/features/admin-api/client';
import { renderAdmin } from '@/test/render';
import { exportCampaignResultsCsv, getCampaignResults } from './api';
import { CampaignResults } from './campaign-results';

vi.mock('./api', () => ({
  getCampaignResults: vi.fn(),
  exportCampaignResultsCsv: vi.fn(),
}));

const CAMPAIGN: AdminCampaign = {
  id: '01a22c12-0000-7000-8000-0000000000c1',
  type: 'event',
  slug: 'winter-sale',
  name: { en: 'Winter Sale' },
  description: null,
  status: 'live',
  minDiscountBps: 2000,
  platformShareBps: 2500,
  budgetMinor: 100000,
  spentMinor: 1000,
  allowSellerContinue: false,
  termsLocked: true,
  applicationsCloseAt: '2026-12-05T00:00:00.000Z',
  startsAt: '2026-12-06T00:00:00.000Z',
  endsAt: '2026-12-10T00:00:00.000Z',
  bannerKey: null,
  bannerMobileKey: null,
  bannerUrl: null,
  bannerMobileUrl: null,
  categoryIds: [],
  categories: [],
  counts: { pending: 0, invited: 0, approved: 1 },
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const ENTRIES_RES: AdminCampaignResultsResponse = {
  view: 'entries',
  page: 1,
  totalPages: 2,
  totalCount: 51,
  asOf: '2026-12-07T12:00:00.000Z',
  budgetMinor: 100000,
  spentMinor: 1000,
  totals: {
    orders: 1,
    units: 2,
    salesMinor: 12000,
    discountMinor: 4000,
    platformPaidMinor: 1000,
    sellerPaidMinor: 3000,
    cancelledUnits: 1,
  },
  entries: [
    {
      entryId: '01a22c12-0000-7000-8000-0000000000e1',
      offerId: '01a22c12-0000-7000-8000-0000000000f1',
      sellerId: '01a22c12-0000-7000-8000-0000000000s1',
      shopName: 'Nordic Gear',
      productTitle: 'Wool Jacket',
      variantLabel: '',
      sku: 'SKU-WJ-1',
      entryStatus: 'approved',
      campaignPriceMinor: 6000,
      currency: 'USD',
      orders: 1,
      units: 2,
      salesMinor: 12000,
      discountMinor: 4000,
      platformPaidMinor: 1000,
      sellerPaidMinor: 3000,
      cancelledUnits: 1,
    },
  ],
  sellers: [],
};

const SELLERS_RES: AdminCampaignResultsResponse = {
  ...ENTRIES_RES,
  view: 'sellers',
  totalPages: 1,
  totalCount: 1,
  entries: [],
  sellers: [
    {
      sellerId: '01a22c12-0000-7000-8000-0000000000s1',
      shopName: 'Nordic Gear',
      entryCount: 3,
      currency: 'USD',
      orders: 1,
      units: 2,
      salesMinor: 12000,
      discountMinor: 4000,
      platformPaidMinor: 1000,
      sellerPaidMinor: 3000,
      cancelledUnits: 1,
    },
  ],
};

describe('CampaignResults (CM-T40 / CM-T41)', () => {
  beforeEach(() => {
    vi.mocked(getCampaignResults).mockReset();
    vi.mocked(exportCampaignResultsCsv).mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows skeleton while loading, renders totals & offers, switches to seller view, and blocks double CSV export', async () => {
    let resolveExport: (() => void) | undefined;
    vi.mocked(getCampaignResults)
      .mockResolvedValueOnce(ENTRIES_RES)
      .mockResolvedValueOnce(SELLERS_RES);
    vi.mocked(exportCampaignResultsCsv).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveExport = resolve;
        }),
    );

    renderAdmin(<CampaignResults campaign={CAMPAIGN} locale="en" />);
    expect(screen.getByTestId('campaign-results-loading')).toBeTruthy();

    expect(await screen.findByText('Wool Jacket')).toBeTruthy();
    expect(screen.getByText('SKU-WJ-1')).toBeTruthy();
    expect(screen.getByText('$10.00 of $1,000.00 used')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'By seller' }));
    await waitFor(() =>
      expect(getCampaignResults).toHaveBeenCalledWith(CAMPAIGN.id, { view: 'sellers', page: 1 }),
    );
    expect(await screen.findByText('Nordic Gear')).toBeTruthy();

    const csvBtn = screen.getByRole('button', { name: 'Download CSV' });
    fireEvent.click(csvBtn);
    fireEvent.click(csvBtn);
    expect(exportCampaignResultsCsv).toHaveBeenCalledTimes(1);
    expect(csvBtn.hasAttribute('disabled')).toBe(true);

    await act(async () => {
      resolveExport?.();
    });
    await waitFor(() => expect(csvBtn.hasAttribute('disabled')).toBe(false));
  });

  it('shows empty state, error + retry, offline state, and hides on 409 not ready', async () => {
    vi.mocked(getCampaignResults).mockRejectedValueOnce(new AdminApiError('OFFLINE', 0));
    renderAdmin(<CampaignResults campaign={CAMPAIGN} locale="en" />);
    expect((await screen.findByRole('alert')).textContent).toContain('offline');

    vi.mocked(getCampaignResults).mockResolvedValueOnce({
      ...ENTRIES_RES,
      totalPages: 0,
      totalCount: 0,
      entries: [],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No live offers in this campaign yet.')).toBeTruthy();

    cleanup();
    vi.mocked(getCampaignResults).mockRejectedValueOnce(
      new AdminApiError('CAMPAIGN_RESULTS_NOT_READY', 409),
    );
    renderAdmin(<CampaignResults campaign={CAMPAIGN} locale="en" />);
    await waitFor(() => expect(getCampaignResults).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole('heading', { name: 'Results' })).toBeNull();
  });
});

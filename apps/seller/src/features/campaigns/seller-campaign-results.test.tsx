// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { SellerCampaign, SellerCampaignResultsResponse } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import {
  exportSellerCampaignResultsCsv,
  getSellerCampaignResults,
  SellerCampaignError,
} from './api';
import { SellerCampaignResults } from './seller-campaign-results';

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    getSellerCampaignResults: vi.fn(),
    exportSellerCampaignResultsCsv: vi.fn(),
  };
});

const CAMPAIGN: SellerCampaign = {
  id: '01a22c12-0000-7000-8000-0000000000c1',
  type: 'event',
  status: 'live',
  name: { en: 'Winter Sale' },
  description: null,
  startsAt: '2026-12-06T00:00:00.000Z',
  endsAt: '2026-12-10T00:00:00.000Z',
  applicationsCloseAt: '2026-12-05T00:00:00.000Z',
  minDiscountBps: 2000,
  platformShareBps: 2500,
  allowSellerContinue: false,
  categories: [],
  counts: { pending: 0, invited: 0, approved: 1 },
};

const RESULTS_RES: SellerCampaignResultsResponse = {
  page: 1,
  totalPages: 2,
  totalCount: 51,
  asOf: '2026-12-07T12:00:00.000Z',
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
};

describe('SellerCampaignResults (CM-T40 / CM-T41)', () => {
  beforeEach(() => {
    vi.mocked(getSellerCampaignResults).mockReset();
    vi.mocked(exportSellerCampaignResultsCsv).mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows skeleton while loading, renders shop totals & offers without platform budget, and blocks double CSV clicks', async () => {
    let resolveExport: (() => void) | undefined;
    vi.mocked(getSellerCampaignResults).mockResolvedValueOnce(RESULTS_RES);
    vi.mocked(exportSellerCampaignResultsCsv).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveExport = resolve;
        }),
    );

    renderSeller(<SellerCampaignResults campaign={CAMPAIGN} locale="en" />);
    expect(screen.getByTestId('seller-campaign-results-loading')).toBeTruthy();

    expect(await screen.findByText('Wool Jacket')).toBeTruthy();
    expect(screen.getAllByText('Your cost').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/of .* used/)).toBeNull();

    const csvBtn = screen.getByRole('button', { name: 'Download CSV' });
    fireEvent.click(csvBtn);
    fireEvent.click(csvBtn);
    expect(exportSellerCampaignResultsCsv).toHaveBeenCalledTimes(1);
    expect(csvBtn.hasAttribute('disabled')).toBe(true);

    await act(async () => {
      resolveExport?.();
    });
    await waitFor(() => expect(csvBtn.hasAttribute('disabled')).toBe(false));
  });

  it('shows empty, offline, error + retry, and hides on 409', async () => {
    vi.mocked(getSellerCampaignResults).mockRejectedValueOnce(new SellerCampaignError('OFFLINE'));
    renderSeller(<SellerCampaignResults campaign={CAMPAIGN} locale="en" />);
    expect((await screen.findByRole('alert')).textContent).toContain('offline');

    vi.mocked(getSellerCampaignResults).mockResolvedValueOnce({
      ...RESULTS_RES,
      totalPages: 0,
      totalCount: 0,
      entries: [],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByText('None of your offers have gone live in this campaign yet.'),
    ).toBeTruthy();

    cleanup();
    vi.mocked(getSellerCampaignResults).mockRejectedValueOnce(
      new SellerCampaignError('CAMPAIGN_RESULTS_NOT_READY'),
    );
    renderSeller(<SellerCampaignResults campaign={CAMPAIGN} locale="en" />);
    await waitFor(() => expect(getSellerCampaignResults).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole('heading', { name: 'Results' })).toBeNull();
  });
});

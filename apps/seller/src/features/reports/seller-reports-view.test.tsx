import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SellerMoneyReport, SellerSalesReport, SellerWithShop } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { DashboardView } from '@/features/shop/dashboard-view';
import { SellerReportsView } from './seller-reports-view';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/en/reports',
}));

const sampleSales: SellerSalesReport = {
  tiles: [
    {
      key: 'grossSales',
      unit: 'money',
      value: '7000',
      previous: '5600',
      lastYear: null,
      deltaPreviousBps: 2500,
      deltaLastYearBps: null,
    },
    {
      key: 'netSales',
      unit: 'money',
      value: '2500',
      previous: '2500',
      lastYear: null,
      deltaPreviousBps: 0,
      deltaLastYearBps: null,
    },
    {
      key: 'paidParcels',
      unit: 'count',
      value: 2,
      previous: 1,
      lastYear: null,
      deltaPreviousBps: 10000,
      deltaLastYearBps: null,
    },
    {
      key: 'units',
      unit: 'count',
      value: 3,
      previous: 3,
      lastYear: null,
      deltaPreviousBps: 0,
      deltaLastYearBps: null,
    },
    {
      key: 'refunds',
      unit: 'money',
      value: '4428',
      previous: '0',
      lastYear: null,
      deltaPreviousBps: null,
      deltaLastYearBps: null,
    },
    {
      key: 'avgOrder',
      unit: 'money',
      value: '3500',
      previous: '5600',
      lastYear: null,
      deltaPreviousBps: -3750,
      deltaLastYearBps: null,
    },
  ],
  series: [
    {
      bucket: '2026-12-02',
      paidParcels: 2,
      units: 3,
      placedParcels: 1,
      itemSalesMinor: '6000',
      shippingChargedMinor: '1000',
      grossSalesMinor: '7000',
      sellerDiscountMinor: '400',
      platformDiscountMinor: '0',
      taxCollectedMinor: '508',
      buyerPaidMinor: '7108',
      commissionMinor: '600',
      refundsCount: 1,
      refundsMinor: '4428',
      refundedWithoutTaxMinor: '4100',
      refundedTaxMinor: '328',
      refundedUnits: 2,
      netSalesMinor: '2500',
      avgOrderMinor: '3500',
      cancelledBuyer: 0,
      cancelledSeller: 0,
      cancelledAdmin: 0,
      cancelledSystem: 0,
    },
  ],
  meta: {
    range: { from: '2026-12-01', to: '2026-12-04' },
    granularity: 'day',
    currency: 'USD',
    daysInUtc: true,
    provisional: true,
  },
};

const emptySales: SellerSalesReport = {
  ...sampleSales,
  series: sampleSales.series.map((s) => ({
    ...s,
    paidParcels: 0,
    units: 0,
    grossSalesMinor: '0',
    netSalesMinor: '0',
    refundsMinor: '0',
  })),
  meta: { ...sampleSales.meta, provisional: false },
};

const sampleMoney: SellerMoneyReport = {
  tiles: [
    {
      key: 'commission',
      unit: 'money',
      value: '600',
      previous: null,
      lastYear: null,
      deltaPreviousBps: null,
      deltaLastYearBps: null,
    },
    {
      key: 'commissionReversal',
      unit: 'money',
      value: '400',
      previous: null,
      lastYear: null,
      deltaPreviousBps: null,
      deltaLastYearBps: null,
    },
    {
      key: 'chargebackLost',
      unit: 'money',
      value: '0',
      previous: null,
      lastYear: null,
      deltaPreviousBps: null,
      deltaLastYearBps: null,
    },
  ],
  series: [
    {
      bucket: '2026-12-02',
      commissionMinor: '600',
      refundMinor: '4428',
      reserveHoldMinor: '0',
      reserveReleaseMinor: '0',
      owedOffsetMinor: '0',
      payoutTransferMinor: '0',
      payoutTransferReversalMinor: '0',
      payoutOutsideMinor: '0',
      releaseMinor: '4100',
      commissionReversalMinor: '400',
      chargebackLostMinor: '0',
    },
  ],
  closingBalances: {
    pendingMinor: '1200',
    availableMinor: '3400',
    reserveMinor: '500',
  },
  meta: sampleSales.meta,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SellerReportsView & Dashboard tiles (plan/30 RP2)', () => {
  it('renders tiles with deltas and "—", Days in UTC note, and provisional badge', () => {
    renderSeller(
      <SellerReportsView
        locale="en"
        initialTab="sales"
        initialFrom="2026-12-01"
        initialTo="2026-12-04"
        initialGranularity="day"
        initialSales={sampleSales}
        initialProducts={null}
        initialMoney={null}
      />,
    );

    expect(screen.getByTestId('reports-utc-note').textContent).toContain('Days in UTC');
    expect(screen.getByTestId('reports-provisional-badge')).toBeTruthy();
    const grossTile = screen.getByTestId('report-tile-grossSales');
    expect(grossTile.textContent).toContain('$70.00');
    expect(grossTile.textContent).toContain('+25.0%');
    expect(grossTile.textContent).toContain('— vs last year');
  });

  it('renders empty state when all period values are zero and hides provisional badge when final', () => {
    renderSeller(
      <SellerReportsView
        locale="en"
        initialTab="sales"
        initialFrom="2026-12-01"
        initialTo="2026-12-04"
        initialGranularity="day"
        initialSales={emptySales}
        initialProducts={null}
        initialMoney={null}
      />,
    );

    expect(screen.queryByTestId('reports-provisional-badge')).toBeNull();
    expect(screen.getByTestId('reports-empty').textContent).toContain('No sales in this period');
  });

  it('shows CSV spinner and blocks double click while export is in flight', async () => {
    let resolveCsv!: () => void;
    const downloadCsv = vi.fn(
      () =>
        new Promise<void>((r) => {
          resolveCsv = r;
        }),
    );

    renderSeller(
      <SellerReportsView
        locale="en"
        initialTab="sales"
        initialFrom="2026-12-01"
        initialTo="2026-12-04"
        initialGranularity="day"
        initialSales={sampleSales}
        initialProducts={null}
        initialMoney={null}
        downloadCsv={downloadCsv}
      />,
    );

    const btn = screen.getByTestId('report-csv-button') as HTMLButtonElement;
    fireEvent.click(btn);
    fireEvent.click(btn);

    expect(downloadCsv).toHaveBeenCalledTimes(1);
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toContain('Downloading');

    resolveCsv();
    await waitFor(() => expect(btn.disabled).toBe(false));
  });

  it('downloads Excel with the same range, and says when there are too many rows', async () => {
    const downloadCsv = vi.fn().mockRejectedValue(new Error('EXPORT_TOO_LARGE'));
    renderSeller(
      <SellerReportsView
        locale="en"
        initialTab="sales"
        initialFrom="2026-12-01"
        initialTo="2026-12-04"
        initialGranularity="day"
        initialSales={sampleSales}
        initialProducts={null}
        initialMoney={null}
        downloadCsv={downloadCsv}
      />,
    );
    fireEvent.click(screen.getByTestId('report-xlsx-button'));
    expect(downloadCsv).toHaveBeenCalledWith({
      tab: 'sales',
      from: '2026-12-01',
      to: '2026-12-04',
      granularity: 'day',
      format: 'xlsx',
    });
    expect((await screen.findByTestId('report-csv-error')).textContent).toBe(
      'Too many rows for Excel. Download the CSV or pick a shorter period.',
    );
  });

  it('validates custom range inline without sending a request', () => {
    const fetchSales = vi.fn();
    renderSeller(
      <SellerReportsView
        locale="en"
        initialTab="sales"
        initialFrom="2026-12-01"
        initialTo="2026-12-04"
        initialGranularity="day"
        initialSales={sampleSales}
        initialProducts={null}
        initialMoney={null}
        fetchSales={fetchSales}
      />,
    );

    fireEvent.click(screen.getByTestId('preset-custom'));
    fireEvent.change(screen.getByTestId('custom-from'), { target: { value: '2026-12-10' } });
    fireEvent.change(screen.getByTestId('custom-to'), { target: { value: '2026-12-01' } });
    fireEvent.click(screen.getByTestId('custom-apply'));

    expect(screen.getByTestId('range-validation-error').textContent).toContain(
      'End date must be on or after start date.',
    );
    expect(fetchSales).not.toHaveBeenCalled();

    // > 366 days
    fireEvent.change(screen.getByTestId('custom-from'), { target: { value: '2025-01-01' } });
    fireEvent.change(screen.getByTestId('custom-to'), { target: { value: '2026-01-02' } });
    fireEvent.click(screen.getByTestId('custom-apply'));
    expect(screen.getByTestId('range-validation-error').textContent).toContain('366');
    expect(fetchSales).not.toHaveBeenCalled();
  });

  it('shows skeleton on range change, localized error + retry, and distinct offline message', async () => {
    let rejectNext!: (e: unknown) => void;
    const fetchSales = vi.fn(
      () =>
        new Promise<SellerSalesReport>((_res, rej) => {
          rejectNext = rej;
        }),
    );

    renderSeller(
      <SellerReportsView
        locale="en"
        initialTab="sales"
        initialFrom="2026-12-01"
        initialTo="2026-12-04"
        initialGranularity="day"
        initialSales={sampleSales}
        initialProducts={null}
        initialMoney={null}
        fetchSales={fetchSales}
      />,
    );

    fireEvent.click(screen.getByTestId('preset-last7'));
    expect(screen.getByTestId('reports-skeleton')).toBeTruthy();

    rejectNext(new Error('HTTP 500'));
    await waitFor(() => expect(screen.getByTestId('reports-error')).toBeTruthy());
    expect(screen.getByTestId('reports-error').textContent).toContain('Could not load report data');

    // Offline error
    fireEvent.click(screen.getByTestId('reports-retry'));
    rejectNext(new TypeError('Failed to fetch'));
    await waitFor(() =>
      expect(screen.getByTestId('reports-error').textContent).toContain('offline'),
    );
  });

  it('shows closing balances and non-zero commission reversal column on Money tab (hiding zero chargebackLost)', () => {
    renderSeller(
      <SellerReportsView
        locale="en"
        initialTab="money"
        initialFrom="2026-12-01"
        initialTo="2026-12-04"
        initialGranularity="day"
        initialSales={null}
        initialProducts={null}
        initialMoney={sampleMoney}
      />,
    );

    expect(screen.getByTestId('money-balance-pending').textContent).toContain('$12.00');
    expect(screen.getByTestId('money-balance-available').textContent).toContain('$34.00');
    expect(screen.getByTestId('money-balance-reserve').textContent).toContain('$5.00');
    expect(screen.getByTestId('col-comm-reversal')).toBeTruthy();
    expect(screen.queryByTestId('col-chargeback-lost')).toBeNull();
  });

  it('renders 4 dashboard report tiles linking to Reports', () => {
    const seller: SellerWithShop = {
      id: '00000000-0000-4000-8000-000000000001',
      accountId: '00000000-0000-4000-8000-000000000002',
      legalName: 'Apex Legal',
      type: 'business',
      country: 'US',
      status: 'approved',
      kycStatus: 'verified',
      lastReviewNote: null,
      commissionOverrideBps: null,
      reserveBps: null,
      accountEmail: 'seller@shopnetic.test',
      businessAddress: {
        country: 'US',
        line1: '1 Main St',
        city: 'NYC',
        postalCode: '10001',
      },
      shop: {
        id: '00000000-0000-4000-8000-000000000003',
        sellerId: '00000000-0000-4000-8000-000000000001',
        displayName: 'Apex Shop',
        slug: 'apex-shop',
        description: null,
        logoUrl: null,
        bannerUrl: null,
        vacationUntil: null,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        deletedAt: null,
      },
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      deletedAt: null,
    };

    renderSeller(
      <DashboardView
        seller={seller}
        locale="en"
        reportTiles={sampleSales.tiles.filter((tile) =>
          ['grossSales', 'paidParcels', 'units', 'refunds'].includes(tile.key),
        )}
      />,
    );

    const section = screen.getByTestId('dashboard-reports-section');
    expect(section).toBeTruthy();
    const link = screen.getByTestId('dashboard-reports-link') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/en/reports');
    for (const key of ['grossSales', 'paidParcels', 'units', 'refunds']) {
      const tileLink = screen.getByTestId(`report-tile-link-${key}`) as HTMLAnchorElement;
      expect(tileLink.getAttribute('href')).toBe('/en/reports');
    }
    expect(screen.getByTestId('report-tile-grossSales').textContent).toContain('$70.00');
  });

  it('appends rows on Products Load more without dropping existing rows', async () => {
    const page1 = {
      rows: [
        {
          productId: '00000000-0000-4000-8000-000000000101',
          variantId: '00000000-0000-4000-8000-000000000201',
          categoryId: null,
          title: 'Classic Tee',
          sku: 'TEE-1',
          units: 2,
          itemSalesMinor: '4000',
          refundedUnits: 0,
          refundedItemMinor: '0',
          netItemSalesMinor: '4000',
        },
      ],
      nextCursor: 'cur-2',
      meta: sampleSales.meta,
    };
    const page2 = {
      rows: [
        {
          productId: '00000000-0000-4000-8000-000000000102',
          variantId: '00000000-0000-4000-8000-000000000202',
          categoryId: null,
          title: 'Canvas Tote',
          sku: 'TOTE-1',
          units: 1,
          itemSalesMinor: '2000',
          refundedUnits: 0,
          refundedItemMinor: '0',
          netItemSalesMinor: '2000',
        },
      ],
      nextCursor: null,
      meta: sampleSales.meta,
    };
    const fetchProducts = vi.fn().mockResolvedValueOnce(page2);

    renderSeller(
      <SellerReportsView
        locale="en"
        initialTab="products"
        initialFrom="2026-12-01"
        initialTo="2026-12-04"
        initialGranularity="day"
        initialSales={null}
        initialProducts={page1}
        initialMoney={null}
        fetchProducts={fetchProducts}
      />,
    );

    expect(screen.getByText('Classic Tee')).toBeTruthy();
    fireEvent.click(screen.getByTestId('products-load-more'));
    await waitFor(() => expect(screen.getByText('Canvas Tote')).toBeTruthy());
    expect(screen.getByText('Classic Tee')).toBeTruthy();
    expect(screen.queryByTestId('products-load-more')).toBeNull();
  });

  it('renders "—" for null avgOrder tile and "(no title)" for untitled products', () => {
    const nullAvgSales: SellerSalesReport = {
      ...emptySales,
      tiles: emptySales.tiles.map((tile) =>
        tile.key === 'avgOrder' ? { ...tile, value: null } : tile,
      ),
    };
    renderSeller(
      <SellerReportsView
        locale="en"
        initialTab="sales"
        initialFrom="2026-12-01"
        initialTo="2026-12-04"
        initialGranularity="day"
        initialSales={nullAvgSales}
        initialProducts={null}
        initialMoney={null}
      />,
    );
    expect(screen.getByTestId('report-tile-avgOrder').textContent).toContain('—');

    cleanup();
    renderSeller(
      <SellerReportsView
        locale="en"
        initialTab="products"
        initialFrom="2026-12-01"
        initialTo="2026-12-04"
        initialGranularity="day"
        initialSales={null}
        initialProducts={{
          rows: [
            {
              productId: '00000000-0000-4000-8000-000000000109',
              variantId: '00000000-0000-4000-8000-000000000209',
              categoryId: null,
              title: null,
              sku: null,
              units: 1,
              itemSalesMinor: '1000',
              refundedUnits: 0,
              refundedItemMinor: '0',
              netItemSalesMinor: '1000',
            },
          ],
          nextCursor: null,
          meta: sampleSales.meta,
        }}
        initialMoney={null}
      />,
    );
    expect(screen.getByText('(no title)')).toBeTruthy();
  });
});

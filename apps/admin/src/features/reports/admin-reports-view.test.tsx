import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import reportsMessages from '../../../messages/en/reports.json';
import commonMessages from '../../../messages/en/common.json';
import { AdminDashboardView } from './admin-dashboard-view';
import { AdminReportsView } from './admin-reports-view';

vi.mock('next/navigation', () => ({
  usePathname: () => '/en/x7f2k9t3m1qp/reports',
}));

vi.mock('@shopnetic/ui', async () => {
  const actual = await vi.importActual<typeof import('@shopnetic/ui')>('@shopnetic/ui');
  return {
    ...actual,
    AreaChart: ({ ariaLabel }: { ariaLabel?: string }) => (
      <div data-testid="mock-area-chart" aria-label={ariaLabel} />
    ),
    BarChart: ({ ariaLabel }: { ariaLabel?: string }) => (
      <div data-testid="mock-bar-chart" aria-label={ariaLabel} />
    ),
  };
});

const fetchMock = vi.fn<typeof fetch>();

function wrap(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ ...commonMessages, ...reportsMessages }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

const meta = {
  range: { from: '2026-11-11', to: '2026-12-10' },
  granularity: 'day' as const,
  currency: 'USD' as const,
  daysInUtc: true as const,
  provisional: true,
};

const salesPayload = {
  data: {
    tiles: [
      {
        key: 'grossSales',
        unit: 'money',
        value: '12500',
        previous: '10000',
        lastYear: null,
        deltaPreviousBps: 2500,
        deltaLastYearBps: null,
      },
      {
        key: 'orders',
        unit: 'count',
        value: 3,
        previous: 2,
        lastYear: null,
        deltaPreviousBps: 5000,
        deltaLastYearBps: null,
      },
      {
        key: 'netSales',
        unit: 'money',
        value: '11000',
        previous: '9000',
        lastYear: null,
        deltaPreviousBps: 2222,
        deltaLastYearBps: null,
      },
      {
        key: 'refunds',
        unit: 'money',
        value: '1500',
        previous: '1000',
        lastYear: null,
        deltaPreviousBps: 5000,
        deltaLastYearBps: null,
      },
      {
        key: 'commission',
        unit: 'money',
        value: '1250',
        previous: '1000',
        lastYear: null,
        deltaPreviousBps: 2500,
        deltaLastYearBps: null,
      },
      {
        key: 'platformNet',
        unit: 'money',
        value: '950',
        previous: '800',
        lastYear: null,
        deltaPreviousBps: 1875,
        deltaLastYearBps: null,
      },
    ],
    series: [
      {
        bucket: '2026-12-10',
        orders: 3,
        placedOrders: 3,
        paidParcels: 3,
        units: 4,
        placedParcels: 3,
        itemSalesMinor: '12000',
        shippingChargedMinor: '500',
        grossSalesMinor: '12500',
        sellerDiscountMinor: '0',
        platformDiscountMinor: '0',
        taxCollectedMinor: '0',
        buyerPaidMinor: '12500',
        commissionMinor: '1250',
        refundsCount: 1,
        refundsMinor: '1500',
        refundedWithoutTaxMinor: '1500',
        refundedTaxMinor: '0',
        refundedUnits: 1,
        netSalesMinor: '11000',
        avgOrderMinor: '4166',
        cardFeesMinor: '300',
        chargebackOpenedCount: 0,
        chargebackOpenedMinor: '0',
        chargebackFeeMinor: '0',
        chargebackLostCount: 0,
        chargebackLostMinor: '0',
        payoutsSentMinor: '0',
        platformNetMinor: '950',
        cancelledBuyer: 0,
        cancelledSeller: 0,
        cancelledAdmin: 0,
        cancelledSystem: 0,
      },
    ],
    meta,
  },
};

const sellersPayload = {
  data: {
    rows: [
      {
        sellerId: '11111111-1111-4111-8111-111111111111',
        shopName: 'Alpha Shop',
        paidParcels: 2,
        units: 3,
        grossSalesMinor: '9000',
        sellerDiscountMinor: '0',
        refundsMinor: '0',
        netSalesMinor: '9000',
        commissionMinor: '900',
      },
    ],
    nextCursor: null,
    meta,
  },
};

const categoriesTopPayload = {
  data: {
    rows: [
      {
        categoryId: '22222222-2222-4222-8222-222222222222',
        name: 'Electronics',
        hasChildren: true,
        units: 4,
        itemSalesMinor: '12000',
        refundedUnits: 0,
        refundedItemMinor: '0',
        netItemSalesMinor: '12000',
      },
    ],
    nextCursor: null,
    meta,
  },
};

const categoriesChildPayload = {
  data: {
    rows: [
      {
        categoryId: '33333333-3333-4333-8333-333333333333',
        name: 'Phones',
        hasChildren: false,
        units: 2,
        itemSalesMinor: '8000',
        refundedUnits: 0,
        refundedItemMinor: '0',
        netItemSalesMinor: '8000',
      },
    ],
    nextCursor: null,
    meta,
  },
};

const opsPayload = {
  data: {
    tiles: [
      {
        key: 'sellersApplied',
        unit: 'count',
        value: 2,
        previous: 1,
        lastYear: null,
        deltaPreviousBps: 10000,
        deltaLastYearBps: null,
      },
    ],
    series: [],
    rightNow: {
      kycPending: 4,
      proposalsPending: 2,
      fraudReportsOpen: 1,
      disputesOpen: 3,
      parcelsLate: 5,
    },
    meta,
  },
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('AdminReportsView & AdminDashboardView (plan/30 RP3)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/sellers/11111111-1111-4111-8111-111111111111')) {
        return jsonResponse({
          data: {
            id: '11111111-1111-4111-8111-111111111111',
            accountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            legalName: 'Alpha Legal',
            type: 'business',
            country: 'US',
            status: 'approved',
            commissionOverrideBps: null,
            reserveBps: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            deletedAt: null,
            shop: {
              id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
              sellerId: '11111111-1111-4111-8111-111111111111',
              slug: 'alpha-shop',
              displayName: 'Alpha Shop',
              description: null,
              logoUrl: null,
              bannerUrl: null,
              vacationUntil: null,
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
              deletedAt: null,
            },
          },
        });
      }
      if (url.includes('/reports/sellers')) return jsonResponse(sellersPayload);
      if (url.includes('/reports/categories') && url.includes('parentId=')) {
        return jsonResponse(categoriesChildPayload);
      }
      if (url.includes('/reports/categories')) return jsonResponse(categoriesTopPayload);
      if (url.includes('/reports/operations')) return jsonResponse(opsPayload);
      if (url.includes('/reports/sales')) return jsonResponse(salesPayload);
      return jsonResponse({ data: { tiles: [], series: [], meta } });
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('shows Money tab with report:finance:read and hides it without report:finance:read', async () => {
    const first = wrap(
      <AdminReportsView locale="en" basePath="x7f2k9t3m1qp" canReadFinance={true} />,
    );
    await waitFor(() => expect(screen.getByTestId('report-tab-money')).toBeTruthy());
    first.unmount();

    wrap(<AdminReportsView locale="en" basePath="x7f2k9t3m1qp" canReadFinance={false} />);
    await waitFor(() => expect(screen.getByTestId('report-tab-sales')).toBeTruthy());
    expect(screen.queryByTestId('report-tab-money')).toBeNull();
  });

  it('switches from Sellers row click to Sales filtered by that seller and clears chip', async () => {
    wrap(<AdminReportsView locale="en" basePath="x7f2k9t3m1qp" canReadFinance={true} />);
    await waitFor(() => expect(screen.getByTestId('report-tile-grossSales')).toBeTruthy());

    fireEvent.click(screen.getByTestId('report-tab-sellers'));
    await waitFor(() =>
      expect(screen.getByTestId('seller-row-11111111-1111-4111-8111-111111111111')).toBeTruthy(),
    );

    fireEvent.click(screen.getByTestId('seller-row-11111111-1111-4111-8111-111111111111'));
    await waitFor(() => expect(screen.getByTestId('seller-filter-chip')).toBeTruthy());
    expect(screen.getByTestId('seller-filter-chip').textContent).toContain('Alpha Shop');

    const clearBtn = screen.getByTestId('seller-filter-chip').querySelector('button')!;
    fireEvent.click(clearBtn);
    await waitFor(() => expect(screen.queryByTestId('seller-filter-chip')).toBeNull());
  });

  it('drills into child categories via parentId and navigates back via breadcrumb', async () => {
    wrap(<AdminReportsView locale="en" basePath="x7f2k9t3m1qp" canReadFinance={true} />);
    fireEvent.click(screen.getByTestId('report-tab-categories'));
    await waitFor(() => expect(screen.getByText('Electronics')).toBeTruthy());

    fireEvent.click(screen.getByText('Electronics'));
    await waitFor(() => expect(screen.getByText('Phones')).toBeTruthy());

    fireEvent.click(screen.getByText('All categories'));
    await waitFor(() => expect(screen.getByText('Electronics')).toBeTruthy());
  });

  it('shows error state with retry and renders AdminDashboardView finance gating', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code: 'INTERNAL', message: 'boom', status: 500 } }, 500),
    );
    const view = wrap(
      <AdminReportsView locale="en" basePath="x7f2k9t3m1qp" canReadFinance={false} />,
    );
    await waitFor(() => expect(screen.getByTestId('reports-error-generic')).toBeTruthy());
    view.unmount();

    // AdminDashboardView without finance hides commission & platformNet
    const d1 = wrap(
      <AdminDashboardView
        locale="en"
        basePath="x7f2k9t3m1qp"
        email="ops@shopnetic.test"
        canReadReports={true}
        canReadFinance={false}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('report-tile-grossSales')).toBeTruthy());
    expect(screen.queryByTestId('report-tile-commission')).toBeNull();
    expect(screen.queryByTestId('report-tile-platformNet')).toBeNull();
    expect(screen.getByTestId('dashboard-queue-kycPending').textContent).toContain('4');
    d1.unmount();

    // With finance shows commission & platformNet
    wrap(
      <AdminDashboardView
        locale="en"
        basePath="x7f2k9t3m1qp"
        email="super@shopnetic.test"
        canReadReports={true}
        canReadFinance={true}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('report-tile-commission')).toBeTruthy());
    expect(screen.getByTestId('report-tile-platformNet')).toBeTruthy();
  });

  it('resolves initialSellerId to shop name instead of raw UUID and validates custom range', async () => {
    wrap(
      <AdminReportsView
        locale="en"
        basePath="x7f2k9t3m1qp"
        canReadFinance={false}
        initialSellerId="11111111-1111-4111-8111-111111111111"
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId('seller-filter-chip').textContent).toContain('Alpha Shop'),
    );
    expect(screen.getByTestId('seller-filter-chip').textContent).not.toContain(
      '11111111-1111-4111-8111-111111111111',
    );
    // Finance tiles also hidden on Sales tab when canReadFinance is false
    expect(screen.queryByTestId('report-tile-commission')).toBeNull();
    expect(screen.queryByTestId('report-tile-platformNet')).toBeNull();

    // Invalid custom range (from > to) shows inline validation message, cleared on valid preset
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-10' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-01' } });
    fireEvent.click(screen.getByText('Apply'));
    expect(screen.getByTestId('custom-range-error')).toBeTruthy();

    fireEvent.click(screen.getByTestId('preset-last7'));
    await waitFor(() => expect(screen.queryByTestId('custom-range-error')).toBeNull());
  });

  it('shows item-only tiles in category mode, guards CSV double-click, and handles 404 without Retry', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/categories/22222222-2222-4222-8222-222222222222')) {
        return jsonResponse({
          data: {
            id: '22222222-2222-4222-8222-222222222222',
            parentId: null,
            slug: 'electronics',
            name: { en: 'Electronics' },
            path: '22222222-2222-4222-8222-222222222222',
            depth: 1,
            position: 0,
            isActive: true,
            brandRequirement: 'optional',
            taxCode: null,
            archivedAt: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        });
      }
      if (url.includes('/reports/sales') && url.includes('categoryId=')) {
        return jsonResponse({
          data: {
            tiles: [
              {
                key: 'itemSales',
                unit: 'money',
                value: '7000',
                previous: null,
                lastYear: null,
                deltaPreviousBps: null,
                deltaLastYearBps: null,
              },
              {
                key: 'units',
                unit: 'count',
                value: 2,
                previous: null,
                lastYear: null,
                deltaPreviousBps: null,
                deltaLastYearBps: null,
              },
              {
                key: 'refundedItem',
                unit: 'money',
                value: '0',
                previous: null,
                lastYear: null,
                deltaPreviousBps: null,
                deltaLastYearBps: null,
              },
              {
                key: 'netItemSales',
                unit: 'money',
                value: '7000',
                previous: null,
                lastYear: null,
                deltaPreviousBps: null,
                deltaLastYearBps: null,
              },
            ],
            series: [
              {
                bucket: '2026-12-10',
                units: 2,
                itemSalesMinor: '7000',
                refundedUnits: 0,
                refundedItemMinor: '0',
                netItemSalesMinor: '7000',
              },
            ],
            meta,
          },
        });
      }
      if (url.includes('/reports/sales/export')) {
        return new Response('bucket,currency\n', {
          status: 200,
          headers: { 'content-type': 'text/csv' },
        });
      }
      return jsonResponse(salesPayload);
    });

    const catView = wrap(
      <AdminReportsView
        locale="en"
        basePath="x7f2k9t3m1qp"
        canReadFinance={true}
        initialCategoryId="22222222-2222-4222-8222-222222222222"
      />,
    );
    await waitFor(() => expect(screen.getByTestId('report-tile-itemSales')).toBeTruthy());
    await waitFor(() =>
      expect(screen.getByTestId('category-filter-chip').textContent).toContain('Electronics'),
    );
    expect(screen.getByTestId('category-filter-chip').textContent).not.toContain('(not found)');
    expect(screen.getByTestId('report-tile-netItemSales')).toBeTruthy();
    expect(screen.queryByTestId('report-tile-orders')).toBeNull();
    expect(screen.queryByTestId('report-tile-paidParcels')).toBeNull();
    expect(screen.queryByTestId('report-tile-avgOrder')).toBeNull();

    // CSV double-click in same frame -> 1 export request
    const csvBtn = screen.getByTestId('reports-csv-button');
    const exportsBefore = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes('/reports/sales/export'),
    ).length;
    fireEvent.click(csvBtn);
    fireEvent.click(csvBtn);
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([u]) => String(u).includes('/reports/sales/export')).length,
      ).toBe(exportsBefore + 1),
    );
    catView.unmount();

    // 404 unknown sellerId -> localized not-found + Clear filter, NO Retry
    fetchMock.mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/reports/sales')) {
        return jsonResponse(
          { error: { code: 'SELLER_NOT_FOUND', message: 'Not found', status: 404 } },
          404,
        );
      }
      return jsonResponse({ error: { code: 'NOT_FOUND', status: 404 } }, 404);
    });
    wrap(
      <AdminReportsView
        locale="en"
        basePath="x7f2k9t3m1qp"
        canReadFinance={true}
        initialSellerId="99999999-9999-4999-8999-999999999999"
      />,
    );
    await waitFor(() => expect(screen.getByTestId('reports-error-seller_not_found')).toBeTruthy());
    expect(screen.getByTestId('reports-clear-not-found-button')).toBeTruthy();
    expect(screen.queryByTestId('reports-retry-button')).toBeNull();
    expect((screen.getByTestId('reports-csv-button') as HTMLButtonElement).disabled).toBe(true);
  });

  it('syncs tab, sellerId, and categoryId to the URL and clears params on Clear filter', async () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    wrap(<AdminReportsView locale="en" basePath="x7f2k9t3m1qp" canReadFinance={true} />);
    await waitFor(() => expect(screen.getByTestId('report-tile-grossSales')).toBeTruthy());

    fireEvent.click(screen.getByTestId('report-tab-categories'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sales' })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Sales' }));
    await waitFor(() =>
      expect(
        replaceSpy.mock.calls.some(([, , url]) =>
          String(url).includes('tab=sales&categoryId=22222222-2222-4222-8222-222222222222'),
        ),
      ).toBe(true),
    );

    const clearBtn = screen.getByTestId('category-filter-chip').querySelector('button')!;
    fireEvent.click(clearBtn);
    await waitFor(() => expect(screen.queryByTestId('category-filter-chip')).toBeNull());
    const lastUrl = String(replaceSpy.mock.calls.at(-1)?.[2] ?? '');
    expect(lastUrl).not.toContain('categoryId=');
    expect(lastUrl).not.toContain('sellerId=');
    replaceSpy.mockRestore();
  });
});

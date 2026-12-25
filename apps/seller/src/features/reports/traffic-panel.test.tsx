import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SellerTrafficReport } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { SellerReportsView } from './seller-reports-view';

vi.mock('@shopnetic/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@shopnetic/ui')>()),
  AreaChart: ({ data }: { data: { bucket: string }[] }) => (
    <p data-testid="chart-buckets">{data.map((d) => d.bucket).join(' ')}</p>
  ),
}));

const tile = (key: string, unit: 'count' | 'percent', value: number | null) => ({
  key,
  unit,
  value,
  previous: null,
  lastYear: null,
  deltaPreviousBps: null,
  deltaLastYearBps: null,
});
const row = (n: number, sessions: number, units: number) => ({
  productId: `00000000-0000-4000-8000-00000000000${n}`,
  title: `Product ${n}`,
  sessions,
  views: sessions * 2,
  addToCart: 1,
  units,
  unitSessionBps: sessions ? Math.round((units * 10_000) / sessions) : null,
  searchShareBps: sessions ? 5000 : null,
});
const report: SellerTrafficReport = {
  tiles: [
    tile('sessions', 'count', 1200),
    tile('pageViews', 'count', 2400),
    tile('addToCart', 'count', 80),
    tile('units', 'count', 30),
    tile('unitSession', 'percent', 250),
  ],
  series: [
    {
      bucket: '2026-12-01',
      sessions: 1200,
      views: 2400,
      addToCart: 80,
      units: 30,
      unitSessionBps: 250,
    },
  ],
  rows: [row(1, 1200, 30), row(2, 0, 4)],
  nextCursor: null,
  coverage: { from: '2026-07-01', to: '2026-12-01' },
  meta: {
    range: { from: '2026-12-01', to: '2026-12-01' },
    granularity: 'day',
    currency: 'USD',
    daysInUtc: true,
    provisional: false,
  },
};
const terms = { terms: [{ term: 'blue tee', visitors: 5, views: 9 }] };

function view(props: Partial<Parameters<typeof SellerReportsView>[0]> = {}) {
  return renderSeller(
    <SellerReportsView
      locale="en"
      initialTab="traffic"
      initialFrom="2026-12-01"
      initialTo="2026-12-01"
      initialGranularity="day"
      initialSales={null}
      initialProducts={null}
      initialTraffic={report}
      initialMoney={null}
      fetchTraffic={vi.fn(async () => report)}
      fetchTerms={vi.fn(async () => terms)}
      {...props}
    />,
  );
}

afterEach(cleanup);

describe('Traffic tab (plan/53 SD3)', () => {
  it('shows tiles, notes, products and search terms', async () => {
    view();
    expect(screen.getByTestId('report-tile-sessions').textContent).toContain('1,200');
    expect(screen.getByTestId('report-tile-unitSession').textContent).toContain('2.5%');
    expect(screen.getByTestId('traffic-notes').textContent).toContain('allow activity history');
    expect(screen.getByTestId('traffic-notes').textContent).toContain('2026-07-01 to 2026-12-01');
    const rows = screen.getAllByTestId('traffic-row');
    expect(rows[0]?.textContent).toBe('Product 11,2002,4001302.5%50.0%');
    // Sold without tracked views: no made-up percentage.
    expect(rows[1]?.textContent).toBe('Product 20014——');
    expect(await screen.findByText('blue tee')).toBeTruthy();
  });

  it('leaves days that are not counted yet out of the chart', () => {
    const point = (bucket: string) => ({
      bucket,
      sessions: 0,
      views: 0,
      addToCart: 0,
      units: 0,
      unitSessionBps: null,
    });
    view({
      initialTraffic: {
        ...report,
        series: ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'].map(point),
        coverage: { from: '2026-12-01', to: '2026-12-02' },
      },
    });
    expect(screen.getByTestId('chart-buckets').textContent).toBe('2026-12-01 2026-12-02');
  });

  it('keeps the range in the address without a page load', async () => {
    view();
    fireEvent.click(screen.getByTestId('report-tab-traffic'));
    expect(window.location.search).toBe('?tab=traffic&from=2026-12-01&to=2026-12-01&g=day');
    expect(await screen.findByTestId('reports-traffic-panel')).toBeTruthy();
    window.history.replaceState(null, '', '/');
  });

  it('shows the empty states of a new shop', async () => {
    view({
      initialTraffic: { ...report, rows: [], coverage: null },
      fetchTerms: vi.fn(async () => ({ terms: [] })),
    });
    expect(screen.getByTestId('traffic-empty').textContent).toBe(
      'No product views in this period.',
    );
    expect(screen.getByTestId('traffic-notes').textContent).toContain('next nightly update');
    expect(await screen.findByText('Not enough searches yet.')).toBeTruthy();
  });

  it('keeps the report when the terms fail, and retries them', async () => {
    const fetchTerms = vi
      .fn()
      .mockRejectedValueOnce(new Error('HTTP 500'))
      .mockResolvedValue(terms);
    view({ fetchTerms });
    fireEvent.click(await screen.findByTestId('traffic-terms-retry'));
    expect(await screen.findByText('blue tee')).toBeTruthy();
    expect(screen.getByTestId('report-tiles')).toBeTruthy();
  });

  it('resets to skeletons on a range change, then shows its own error with Try again', async () => {
    const fetchTraffic = vi
      .fn()
      .mockRejectedValueOnce(new Error('HTTP 500'))
      .mockResolvedValue(report);
    view({ fetchTraffic });
    fireEvent.click(screen.getByTestId('preset-last7'));
    expect(screen.getByTestId('reports-skeleton')).toBeTruthy();
    expect(screen.queryByTestId('reports-traffic-panel')).toBeNull();
    await waitFor(() =>
      expect(screen.getByTestId('reports-error').textContent).toContain(
        "We couldn't load your traffic report.",
      ),
    );
    fireEvent.click(screen.getByTestId('reports-retry'));
    expect(await screen.findByTestId('reports-traffic-panel')).toBeTruthy();
  });

  it('loads more products once per click', async () => {
    const fetchTraffic = vi.fn(async () => ({ ...report, rows: [row(3, 1, 0)], nextCursor: null }));
    view({ initialTraffic: { ...report, nextCursor: 'abc' }, fetchTraffic });
    const more = screen.getByTestId('traffic-load-more');
    fireEvent.click(more);
    fireEvent.click(more);
    await waitFor(() => expect(screen.getAllByTestId('traffic-row')).toHaveLength(3));
    expect(fetchTraffic).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('traffic-load-more')).toBeNull();
  });
});

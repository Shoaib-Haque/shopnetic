import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SellerHealth } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { HealthView } from './health-view';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const metric = (
  key: 'odr' | 'lsr' | 'cr' | 'vtr',
  level: SellerHealth['level'],
  num: number,
  den: number,
  ratePct: number | null,
): SellerHealth['metrics'][number] => ({
  key,
  level,
  num,
  den,
  ratePct,
  limitPct: { odr: 1, lsr: 4, cr: 2.5, vtr: 95 }[key],
  kind: key === 'vtr' ? 'min' : 'max',
  windowDays: { odr: 60, lsr: 30, cr: 7, vtr: 30 }[key],
});

const HEALTH: SellerHealth = {
  asOf: '2026-12-23',
  level: 'poor',
  minOrders: 10,
  metrics: [
    metric('odr', 'poor', 2, 100, 2),
    metric('lsr', 'good', 1, 50, 2),
    metric('cr', 'not_enough', 0, 5, 0),
    metric('vtr', 'not_enough', 0, 0, null),
  ],
  returnRate: { num: 2, den: 40, ratePct: 5, windowDays: 30 },
  rating: { avg: 4.25, count: 8 },
  replyBucket: 'within_day',
  history: [{ day: '2026-12-23', level: 'poor', odr: 2, lsr: 2, cr: 0, vtr: null }],
};

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('HealthView (plan/53 SD0)', () => {
  it('shows the overall level, each metric with counts and limits, and the info row', () => {
    renderSeller(<HealthView locale="en" initial={HEALTH} />);
    expect(screen.getByRole('heading', { name: 'Account health' })).toBeInTheDocument();
    const odr = screen.getByTestId('metric-odr');
    expect(within(odr).getByText('Poor')).toBeInTheDocument();
    expect(within(odr).getByText('2%')).toBeInTheDocument();
    expect(within(odr).getByText('2 of 100 parcels had a problem')).toBeInTheDocument();
    expect(within(odr).getByText('Limit: at most 1% · last 60 days')).toBeInTheDocument();
    expect(within(screen.getByTestId('metric-vtr')).getByText('—')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('metric-cr')).getByText('Not enough orders yet'),
    ).toBeInTheDocument();
    expect(screen.getByText('Limit: at least 95% · last 30 days')).toBeInTheDocument();
    expect(screen.getByText('8 verified reviews')).toBeInTheDocument();
    expect(screen.getByText('Within a day')).toBeInTheDocument();
  });

  it('first load failed: error with Try again, which reloads once on a double click', async () => {
    let release!: () => void;
    fetchMock.mockImplementation(async () => {
      await new Promise<void>((r) => (release = r));
      return json({ data: { ...HEALTH, asOf: null, level: 'not_enough' } });
    });
    renderSeller(<HealthView locale="en" initial={null} />);
    expect(screen.getByRole('alert')).toHaveTextContent("We couldn't load your account health");
    const btn = screen.getByRole('button', { name: 'Try again' });
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    release();
    expect(await screen.findByText('Your first check runs tonight.')).toBeInTheDocument();
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/seller/health');
  });

  it('refresh failing offline keeps the data and shows the offline message', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    renderSeller(<HealthView locale="en" initial={HEALTH} />);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("You're offline");
    expect(screen.getByTestId('metric-odr')).toBeInTheDocument();
  });

  it('autoLoad fetches via BFF on mount without flashing an error alert (RV-130)', async () => {
    let release!: () => void;
    fetchMock.mockImplementation(async () => {
      await new Promise<void>((r) => (release = r));
      return json({ data: HEALTH });
    });
    renderSeller(<HealthView locale="en" initial={null} autoLoad />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/seller/health', { cache: 'no-store' }),
    );
    release();
    expect(await screen.findByTestId('metric-odr')).toBeInTheDocument();
  });

  it('autoLoad shows offline guidance if the BFF refresh fails offline (RV-130)', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    renderSeller(<HealthView locale="en" initial={null} autoLoad />);
    expect(await screen.findByRole('alert')).toHaveTextContent("You're offline");
  });
});

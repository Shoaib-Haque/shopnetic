import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ShippingCostsReport } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { ShippingCostsView } from './shipping-costs-view';

vi.mock('@/features/admin-api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/admin-api/client')>()),
  adminApi: vi.fn(),
}));

import { adminApi, AdminApiError } from '@/features/admin-api/client';
const api = vi.mocked(adminApi);

const uuid = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const report = (patch: Partial<ShippingCostsReport> = {}): ShippingCostsReport => ({
  from: '2026-12-01',
  to: '2026-12-04',
  rows: [
    {
      zoneId: uuid(1),
      zoneName: 'West',
      way: 'carrier',
      outboundFeesMinor: '100000',
      returnFeesMinor: '499',
      labelCostMinor: '120000',
      labels: 14,
      marginMinor: '-19501',
    },
    {
      zoneId: uuid(2),
      zoneName: 'Texas',
      way: 'own_staff',
      outboundFeesMinor: '499',
      returnFeesMinor: '0',
      labelCostMinor: null,
      labels: null,
      marginMinor: null,
    },
    {
      zoneId: null,
      zoneName: null,
      way: null,
      outboundFeesMinor: '998',
      returnFeesMinor: '0',
      labelCostMinor: null,
      labels: null,
      marginMinor: null,
    },
  ],
  total: {
    outboundFeesMinor: '101497',
    returnFeesMinor: '499',
    labelCostMinor: '120000',
    labels: 14,
    marginMinor: '-18004',
  },
  ...patch,
});
const cells = (name: RegExp) =>
  within(screen.getByRole('row', { name }))
    .getAllByRole('cell')
    .map((c) => c.textContent);
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  api.mockReset();
  api.mockResolvedValue(report());
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ShippingCostsView (plan/50 SH-T83)', () => {
  it('shows fees, label costs and the difference per zone; own staff has fees only', async () => {
    renderAdmin(<ShippingCostsView />);
    expect(await screen.findByRole('row', { name: /West/ })).toBeTruthy();
    expect(cells(/West/)).toEqual(['$1,000.00', '$4.99', '$1,200.00', '14', '-$195.01']);
    expect(cells(/Texas/)).toEqual(['$4.99', '$0.00', '—', '—', '—']);
    expect(screen.getByRole('row', { name: /Texas/ }).textContent).toContain('fees only');
    expect(cells(/No zone/)[0]).toBe('$9.98');
    expect(cells(/Total/)).toEqual(['$1,014.97', '$4.99', '$1,200.00', '14', '-$180.04']);
  });

  it('other days hide the old numbers while loading; a late answer is dropped', async () => {
    renderAdmin(<ShippingCostsView />);
    await screen.findByRole('row', { name: /West/ });
    let late: (v: unknown) => void = () => undefined;
    api.mockReturnValueOnce(new Promise((r) => (late = r)));
    api.mockResolvedValueOnce(report({ rows: [] }));
    fireEvent.click(screen.getByRole('button', { name: 'Last month' }));
    expect(screen.queryByRole('row', { name: /West/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    expect(await screen.findByText('No shipping fees or labels on these days.')).toBeTruthy();
    await act(async () => {
      late(report());
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByRole('row', { name: /West/ })).toBeNull();
  });

  it('checks own days before asking', async () => {
    renderAdmin(<ShippingCostsView />);
    await screen.findByRole('row', { name: /West/ });
    const apply = (from: string, to: string) => {
      fireEvent.change(screen.getByLabelText('From'), { target: { value: from } });
      fireEvent.change(screen.getByLabelText('To'), { target: { value: to } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    };
    apply('2026-12-04', '2026-12-01');
    expect(screen.getByRole('alert').textContent).toContain('on or before');
    apply('2025-01-01', '2026-12-01');
    expect(screen.getByRole('alert').textContent).toContain('at most 366 days');
    apply('', '2026-12-01');
    expect(screen.getByRole('alert').textContent).toBe('Choose both days.');
    expect(api).toHaveBeenCalledTimes(1);
    apply('2026-12-01', '2026-12-04');
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    expect(api.mock.calls[1]![0]).toBe('/shipping/costs?from=2026-12-01&to=2026-12-04');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('tells offline from a server error, and tries again', async () => {
    api.mockRejectedValueOnce(new AdminApiError('OFFLINE', 0));
    renderAdmin(<ShippingCostsView />);
    expect(await screen.findByText(/You are offline/)).toBeTruthy();
    api.mockRejectedValueOnce(new AdminApiError('INTERNAL', 500));
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText(/Could not load the shipping costs/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByRole('row', { name: /West/ })).toBeTruthy();
  });

  it('downloads the CSV of the shown days once, and says when there are too many', async () => {
    renderAdmin(<ShippingCostsView />);
    await screen.findByRole('row', { name: /West/ });
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'RATE_LIMITED' } }), { status: 429 }),
    );
    const csv = screen.getByRole('button', { name: 'Download CSV' });
    act(() => {
      csv.click();
      csv.click();
    });
    expect((await screen.findAllByText(/Too many exports/)).length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toMatch(
      /^\/api\/admin\/shipping\/costs\/export\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}&format=csv$/,
    );
  });
});

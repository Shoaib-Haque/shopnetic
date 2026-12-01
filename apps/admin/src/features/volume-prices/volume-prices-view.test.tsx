import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import type { VolumePriceView } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { listAdminVolumePrices, pauseAdminVolumePrice } from './api';
import { VolumePricesView } from './volume-prices-view';

vi.mock('./api', () => ({
  listAdminVolumePrices: vi.fn(),
  pauseAdminVolumePrice: vi.fn(),
  resumeAdminVolumePrice: vi.fn(),
}));

const RULE: VolumePriceView = {
  id: '01a22c12-0000-7000-8000-0000000000e1',
  sellerId: '01a22c12-0000-7000-8000-0000000000aa',
  sellerName: 'Apex Sellers',
  productId: '01a22c12-0000-7000-8000-0000000000b1',
  productTitle: 'Mega Tee',
  productSlug: 'mega-tee',
  status: 'active',
  scheduled: false,
  pausedBy: null,
  startsAt: null,
  endsAt: null,
  steps: [
    { minQty: 3, percentBps: 500 },
    { minQty: 5, percentBps: 1250 },
  ],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T01:00:00.000Z',
};

describe('VolumePricesView (admin, C5 CP-D39)', () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    vi.mocked(listAdminVolumePrices).mockResolvedValue({
      data: [RULE],
      meta: { nextCursor: null, count: 1 },
    });
    vi.mocked(pauseAdminVolumePrice).mockResolvedValue({
      ...RULE,
      status: 'paused',
      pausedBy: 'admin',
    });
  });

  it('lists the seller and breaks; pausing moves the row out of Active without a reload', async () => {
    renderAdmin(<VolumePricesView locale="en" />);
    expect(await screen.findByText('Mega Tee')).toBeInTheDocument();
    expect(screen.getByText('Apex Sellers')).toBeInTheDocument();
    expect(screen.getByText('3+ 5% off · 5+ 12.5% off')).toBeInTheDocument();
    expect(screen.getByText('Always on')).toBeInTheDocument();
    const calls = vi.mocked(listAdminVolumePrices).mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    fireEvent.change(await screen.findByLabelText(/note/i), { target: { value: 'check' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(screen.queryByText('Mega Tee')).not.toBeInTheDocument());
    expect(vi.mocked(pauseAdminVolumePrice)).toHaveBeenCalledWith(RULE.id, { note: 'check' });
    expect(vi.mocked(listAdminVolumePrices).mock.calls.length).toBe(calls);
  });
});

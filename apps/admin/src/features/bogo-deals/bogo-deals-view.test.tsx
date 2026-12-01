import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import type { BogoDealView } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { listAdminBogoDeals } from './api';
import { BogoDealsView } from './bogo-deals-view';

vi.mock('./api', () => ({
  listAdminBogoDeals: vi.fn(),
  pauseAdminBogoDeal: vi.fn(),
  resumeAdminBogoDeal: vi.fn(),
}));

const ENDED: BogoDealView = {
  id: '01a22c12-0000-7000-8000-0000000000d1',
  ownerType: 'platform',
  sellerId: '01a22c12-0000-7000-8000-0000000000aa',
  sellerName: 'Apex Sellers',
  name: 'Tee + volume pack',
  buyQty: 1,
  getQty: 1,
  rewardKind: 'percent',
  percentBps: 5000,
  amountMinor: null,
  maxSetsPerOrder: null,
  appliesToSaleItems: false,
  status: 'ended',
  pausedBy: null,
  budgetMinor: 1500,
  spentMinor: 1098,
  hasUses: true,
  startsAt: '2026-11-01T00:00:00.000Z',
  endsAt: '2027-11-01T00:00:00.000Z',
  buyProducts: [{ productId: '01a22c12-0000-7000-8000-0000000000b1', title: 'Tee', slug: 'tee' }],
  getProducts: [{ productId: '01a22c12-0000-7000-8000-0000000000b2', title: 'Pack', slug: 'pack' }],
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-02T00:00:00.000Z',
};

// The edit form is replaced by one button that "saves" the deal reopened by a budget raise.
vi.mock('./bogo-deal-form-modal', () => ({
  BogoDealFormModal: ({ open, onSaved }: { open: boolean; onSaved: (d: BogoDealView) => void }) =>
    open ? (
      <button
        type="button"
        onClick={() => onSaved({ ...ENDED, status: 'active', budgetMinor: 3000 })}
      >
        fake save
      </button>
    ) : null,
}));

describe('BogoDealsView (admin): a save that changes the status', () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    vi.mocked(listAdminBogoDeals).mockImplementation(async (q = {}) => ({
      data: q.status === 'ended' ? [ENDED] : [],
      meta: { nextCursor: null, count: q.status === 'ended' ? 1 : 0 },
    }));
  });

  it('a deal reopened by a budget raise leaves the Ended tab without a reload', async () => {
    renderAdmin(<BogoDealsView locale="en" />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Ended' }));
    expect(await screen.findByText('Tee + volume pack')).toBeInTheDocument();
    const calls = vi.mocked(listAdminBogoDeals).mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'fake save' }));

    await waitFor(() => expect(screen.queryByText('Tee + volume pack')).not.toBeInTheDocument());
    // Patched locally: no list reload.
    expect(vi.mocked(listAdminBogoDeals).mock.calls.length).toBe(calls);
  });
});

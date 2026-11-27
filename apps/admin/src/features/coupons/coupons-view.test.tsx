import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { CouponView } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { AdminApiError } from '@/features/admin-api/client';
import { CouponsView } from './coupons-view';
import * as api from './api';
import * as sellersApi from '@/features/sellers/api';

vi.mock('./api', () => ({
  listAdminCoupons: vi.fn(),
  getAdminCoupon: vi.fn(),
  createAdminCoupon: vi.fn(),
  updateAdminCoupon: vi.fn(),
  pauseAdminCoupon: vi.fn(),
  resumeAdminCoupon: vi.fn(),
}));

vi.mock('@/features/sellers/api', () => ({
  listSellersPage: vi.fn(),
}));

function makeCoupon(over: Partial<CouponView> = {}): CouponView {
  return {
    id: '0193a000-0000-7000-8000-000000000001',
    code: 'WELCOME10',
    name: 'Welcome 10%',
    ownerType: 'platform',
    sellerId: null,
    sellerName: null,
    platformSharePct: 0,
    kind: 'percent',
    percentBps: 1000,
    maxDiscountMinor: 2000,
    amountMinor: null,
    minSpendMinor: 0,
    appliesToSaleItems: false,
    startsAt: '2026-11-01T00:00:00.000Z',
    endsAt: '2026-12-31T23:59:59.000Z',
    maxRedemptions: 100,
    maxPerBuyer: 1,
    budgetMinor: null,
    redemptionCount: 0,
    spentMinor: 0,
    status: 'active',
    pausedBy: null,
    codeNormalized: 'WELCOME10',
    isPublic: true,
    sellerAcceptedAt: null,
    sellerStoppedAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...over,
  };
}

describe('Admin CouponsView', () => {
  beforeEach(() => {
    vi.mocked(sellersApi.listSellersPage).mockResolvedValue({
      sellers: [],
      nextCursor: undefined,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('pauses a coupon with note and updates the row in place without reloading', async () => {
    const initial = makeCoupon();
    const paused = makeCoupon({ status: 'paused', pausedBy: 'admin' });
    vi.mocked(api.listAdminCoupons).mockResolvedValue({
      data: [initial],
      meta: { nextCursor: null, count: 1 },
    });
    vi.mocked(api.pauseAdminCoupon).mockResolvedValue(paused);

    renderAdmin(<CouponsView locale="en" />);
    await screen.findByText('WELCOME10');

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    const noteInput = await screen.findByLabelText('Note (optional)');
    fireEvent.change(noteInput, { target: { value: 'Maintenance' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(api.pauseAdminCoupon).toHaveBeenCalledWith(initial.id, { note: 'Maintenance' });
      expect(screen.getByText('Resume')).toBeInTheDocument();
    });
    // Row updated in place — listAdminCoupons was only called once on mount.
    expect(api.listAdminCoupons).toHaveBeenCalledTimes(1);
  });

  it('locks core fields when editing a used coupon and maps 422 field errors on create', async () => {
    const used = makeCoupon({ redemptionCount: 3 });
    vi.mocked(api.listAdminCoupons).mockResolvedValue({
      data: [used],
      meta: { nextCursor: null, count: 1 },
    });
    vi.mocked(api.createAdminCoupon).mockRejectedValue(
      new AdminApiError('VALIDATION_ERROR', 422, {
        field: 'code',
        detail: 'Code format invalid',
      }),
    );

    renderAdmin(<CouponsView locale="en" />);
    await screen.findByText('WELCOME10');

    // Edit used coupon -> code input is disabled + hint shown
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(await screen.findByText(/already been used/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Code')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Create -> 422 field error mapped to code input
    fireEvent.click(screen.getByRole('button', { name: 'Create coupon' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Bad' } });
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'BAD1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create coupon' }));

    await waitFor(() => {
      expect(screen.getByText('Code format invalid')).toBeInTheDocument();
    });
  });

  it('shows real owner type Seller and seller name when editing a seller coupon (M2)', async () => {
    const sellerCoupon = makeCoupon({
      code: 'APEX5',
      ownerType: 'seller',
      sellerId: '0193a000-0000-7000-8000-000000000099',
      sellerName: 'Apex Sellers',
      kind: 'fixed',
      percentBps: null,
      amountMinor: 500,
    });
    vi.mocked(api.listAdminCoupons).mockResolvedValue({
      data: [sellerCoupon],
      meta: { nextCursor: null, count: 1 },
    });

    renderAdmin(<CouponsView locale="en" />);
    await screen.findByText('APEX5');

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const ownerTrigger = await screen.findByLabelText('Owner type');
    expect(ownerTrigger).toHaveTextContent('Seller');
    expect(ownerTrigger).toBeDisabled();
    expect(screen.getByLabelText('Seller')).toHaveValue('Apex Sellers');
  });
});

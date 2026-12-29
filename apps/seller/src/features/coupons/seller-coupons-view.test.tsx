import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { CouponView } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { SellerCouponsView } from './seller-coupons-view';
import * as api from './api';

vi.mock('./api', async (original) => ({
  SellerCouponError: (await original<typeof import('./api')>()).SellerCouponError,
  listSellerCoupons: vi.fn(),
  listSellerCoFundedCoupons: vi.fn(),
  createSellerCoupon: vi.fn(),
  updateSellerCoupon: vi.fn(),
  pauseSellerCoupon: vi.fn(),
  resumeSellerCoupon: vi.fn(),
  acceptCoFundedCoupon: vi.fn(),
  stopCoFundedCoupon: vi.fn(),
}));

function makeCoupon(over: Partial<CouponView> = {}): CouponView {
  return {
    id: '0193a000-0000-7000-8000-000000000001',
    code: 'APEX5',
    name: 'Apex $5 Off',
    ownerType: 'seller',
    sellerId: '0193a000-0000-7000-8000-000000000099',
    sellerName: 'Apex Sellers',
    platformSharePct: 0,
    kind: 'fixed',
    percentBps: null,
    maxDiscountMinor: null,
    amountMinor: 500,
    minSpendMinor: 0,
    appliesToSaleItems: false,
    startsAt: '2026-11-01T00:00:00.000Z',
    endsAt: '2026-12-31T23:59:59.000Z',
    maxRedemptions: null,
    maxPerBuyer: 1,
    budgetMinor: null,
    redemptionCount: 0,
    spentMinor: 0,
    status: 'active',
    pausedBy: null,
    codeNormalized: 'APEX5',
    isPublic: false,
    sellerAcceptedAt: null,
    sellerStoppedAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...over,
  };
}

describe('SellerCouponsView', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows Paused by Shopnetic without Resume button, and supports Accept + Stop confirm on co-funded offers', async () => {
    const adminPaused = makeCoupon({ status: 'paused', pausedBy: 'admin' });
    const coFundedPending = makeCoupon({
      id: '0193a000-0000-7000-8000-000000000002',
      code: 'APEXCO15',
      name: 'Co-funded 15%',
      ownerType: 'co_funded',
      platformSharePct: 60,
      kind: 'percent',
      percentBps: 1500,
      amountMinor: null,
      sellerAcceptedAt: null,
    });
    const coFundedAccepted = {
      ...coFundedPending,
      sellerAcceptedAt: '2026-11-27T10:00:00.000Z',
    };
    const coFundedStopped = {
      ...coFundedAccepted,
      sellerStoppedAt: '2026-11-27T11:00:00.000Z',
    };

    vi.mocked(api.listSellerCoupons).mockResolvedValue({
      data: [adminPaused],
      meta: { nextCursor: null, count: 1 },
    });
    vi.mocked(api.listSellerCoFundedCoupons).mockResolvedValue({
      data: [coFundedPending],
      meta: { nextCursor: null, count: 1 },
    });
    vi.mocked(api.acceptCoFundedCoupon).mockResolvedValue(coFundedAccepted);
    vi.mocked(api.stopCoFundedCoupon).mockResolvedValue(coFundedStopped);

    renderSeller(<SellerCouponsView locale="en" />);

    expect(await screen.findByText('Paused by Shopnetic')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument();

    expect(screen.getByText('Shopnetic pays 60%, you pay 40%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Accept offer' }));

    await waitFor(() => {
      expect(screen.getByText('Active — you accepted')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Stop my part' }));
    expect(await screen.findByText(/ends this coupon immediately/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, stop coupon' }));

    await waitFor(() => {
      expect(screen.getByText('Stopped')).toBeInTheDocument();
    });
  });

  it('a changed offer shows its new terms and asks again instead of accepting (RV-29)', async () => {
    const page = (data: CouponView[]) => ({ data, meta: { nextCursor: null, count: data.length } });
    const read = makeCoupon({ ownerType: 'co_funded', platformSharePct: 60, code: 'CHANGED' });
    const now = {
      ...read,
      platformSharePct: 10,
      minSpendMinor: 2500,
      updatedAt: '2026-11-02T00:00:00.000Z',
    };
    vi.mocked(api.listSellerCoupons).mockResolvedValue(page([]));
    vi.mocked(api.listSellerCoFundedCoupons)
      .mockResolvedValueOnce(page([read]))
      .mockResolvedValue(page([now]));
    vi.mocked(api.acceptCoFundedCoupon)
      .mockRejectedValueOnce(new api.SellerCouponError('CONFLICT', 409))
      .mockResolvedValueOnce({ ...now, sellerAcceptedAt: '2026-11-03T00:00:00.000Z' });

    renderSeller(<SellerCouponsView locale="en" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Accept offer' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Shopnetic changed this offer');
    expect(screen.getByText('Shopnetic pays 10%, you pay 90%')).toBeInTheDocument();
    expect(screen.getByText(/Minimum spend \$25\.00/)).toBeInTheDocument();
    expect(api.acceptCoFundedCoupon).toHaveBeenLastCalledWith(read.id, {
      expectedUpdatedAt: read.updatedAt,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Accept offer' }));
    expect(await screen.findByText('Active — you accepted')).toBeInTheDocument();
    expect(api.acceptCoFundedCoupon).toHaveBeenLastCalledWith(read.id, {
      expectedUpdatedAt: now.updatedAt,
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a failed accept says so and keeps the offer (RV-29)', async () => {
    const offer = makeCoupon({ ownerType: 'co_funded', platformSharePct: 60 });
    vi.mocked(api.listSellerCoupons).mockResolvedValue({
      data: [],
      meta: { nextCursor: null, count: 0 },
    });
    vi.mocked(api.listSellerCoFundedCoupons).mockResolvedValue({
      data: [offer],
      meta: { nextCursor: null, count: 1 },
    });
    vi.mocked(api.acceptCoFundedCoupon).mockRejectedValue(
      new api.SellerCouponError('INTERNAL', 500),
    );
    renderSeller(<SellerCouponsView locale="en" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Accept offer' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The offer was not accepted');
    expect(screen.getByRole('button', { name: 'Accept offer' })).toBeEnabled();
  });

  it('shows No active coupons on Active tab when empty (L4)', async () => {
    vi.mocked(api.listSellerCoupons).mockResolvedValue({
      data: [],
      meta: { nextCursor: null, count: 0 },
    });
    vi.mocked(api.listSellerCoFundedCoupons).mockResolvedValue({
      data: [],
      meta: { nextCursor: null, count: 0 },
    });

    renderSeller(<SellerCouponsView locale="en" />);
    expect(await screen.findByText('No active coupons')).toBeInTheDocument();
  });
});

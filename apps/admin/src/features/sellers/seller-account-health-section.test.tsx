import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminSellerHealthDetail } from '@shopnetic/contracts';
import { AdminApiError } from '@/features/admin-api/client';
import { renderAdmin } from '@/test/render';
import { getSellerAccountHealth } from './api';
import { SellerAccountHealthSection } from './seller-account-health-section';

vi.mock('./api', () => ({ getSellerAccountHealth: vi.fn() }));
const mocked = vi.mocked(getSellerAccountHealth);

const HEALTH: AdminSellerHealthDetail = {
  asOf: '2026-12-23',
  level: 'at_risk',
  minOrders: 10,
  metrics: [
    {
      key: 'odr',
      level: 'at_risk',
      num: 9,
      den: 1000,
      ratePct: 0.9,
      limitPct: 1,
      kind: 'max',
      windowDays: 60,
    },
    {
      key: 'lsr',
      level: 'good',
      num: 0,
      den: 40,
      ratePct: 0,
      limitPct: 4,
      kind: 'max',
      windowDays: 30,
    },
    {
      key: 'cr',
      level: 'not_enough',
      num: 0,
      den: 3,
      ratePct: 0,
      limitPct: 2.5,
      kind: 'max',
      windowDays: 7,
    },
    {
      key: 'vtr',
      level: 'good',
      num: 50,
      den: 50,
      ratePct: 100,
      limitPct: 95,
      kind: 'min',
      windowDays: 30,
    },
  ],
  returnRate: { num: 1, den: 20, ratePct: 5, windowDays: 30 },
  rating: { avg: 4.5, count: 2 },
  replyBucket: null,
  history: [],
  case: null,
  canManage: false,
};

afterEach(() => {
  cleanup();
  mocked.mockReset();
});

describe('SellerAccountHealthSection (plan/53 SD0)', () => {
  it('shows the overall level and each metric with counts and limit', async () => {
    mocked.mockResolvedValue(HEALTH);
    renderAdmin(<SellerAccountHealthSection sellerId="s1" locale="en" />);
    const odr = await screen.findByTestId('admin-metric-odr');
    expect(within(odr).getByText('0.9%')).toBeInTheDocument();
    expect(within(odr).getByText('9 of 1000 · at most 1% · 60 days')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('admin-metric-vtr')).getByText('50 of 50 · at least 95% · 30 days'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('At risk').length).toBeGreaterThan(0);
    expect(mocked).toHaveBeenCalledWith('s1');
  });

  it('a failed load shows an error and Try again reloads', async () => {
    mocked.mockRejectedValueOnce(new AdminApiError('INTERNAL', 500)).mockResolvedValue(HEALTH);
    renderAdmin(<SellerAccountHealthSection sellerId="s1" locale="en" />);
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load account health.");
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('admin-metric-odr')).toBeInTheDocument();
  });

  it('403 shows no access and no retry', async () => {
    mocked.mockRejectedValue(new AdminApiError('FORBIDDEN', 403));
    renderAdmin(<SellerAccountHealthSection sellerId="s1" locale="en" />);
    expect(await screen.findByRole('alert')).toHaveTextContent("You don't have access");
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('SD1: an open case shows its step and links to Seller health', async () => {
    mocked.mockResolvedValue({
      ...HEALTH,
      case: {
        id: '11111111-1111-4111-8111-111111111111',
        status: 'offers_hidden',
        metrics: ['odr'],
        openedAt: '2026-11-20T04:20:00.000Z',
        hiddenAt: '2026-12-04T04:20:00.000Z',
        suggestedAt: null,
        suspendedAt: null,
        goodSince: null,
        hiddenOfferCount: 4,
        updatedAt: '2026-12-04T04:20:00.000Z',
      },
    });
    renderAdmin(<SellerAccountHealthSection sellerId="s1" locale="en" basePath="adm" />);
    const box = await screen.findByTestId('account-health-case');
    expect(box).toHaveTextContent('Step: Offers hidden · 4 offers hidden');
    expect(within(box).getByRole('link', { name: 'Open in Seller health' })).toHaveAttribute(
      'href',
      '/en/adm/seller-health?tab=offers_hidden',
    );
  });
});

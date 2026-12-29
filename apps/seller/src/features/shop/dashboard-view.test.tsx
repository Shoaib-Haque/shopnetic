import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SellerWithShop } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { DashboardView } from './dashboard-view';

const seller: SellerWithShop = {
  id: '00000000-0000-4000-8000-000000000010',
  accountId: '00000000-0000-4000-8000-000000000001',
  legalName: 'Test Shop',
  type: 'business',
  country: 'US',
  status: 'approved',
  kycStatus: 'verified',
  lastReviewNote: null,
  commissionOverrideBps: null,
  reserveBps: null,
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:00:00.000Z',
  deletedAt: null,
  shop: null,
};

afterEach(cleanup);

// RV-153: the tile said "Good" and "$0.00" for every shop.
describe('DashboardView account standing', () => {
  it('shows the level of the Account health page and links to it', () => {
    renderSeller(<DashboardView seller={seller} locale="en" healthLevel="poor" />);
    const tile = screen.getByTestId('dashboard-standing');
    expect(tile).toHaveTextContent('Poor');
    expect(tile).toHaveAttribute('href', '/en/health');
    expect(screen.queryByText('$0.00')).toBeNull();
  });

  it('claims nothing when the level could not be read', () => {
    renderSeller(<DashboardView seller={seller} locale="en" />);
    const tile = screen.getByTestId('dashboard-standing');
    expect(tile).toHaveTextContent('—');
    expect(tile).not.toHaveTextContent('Good');
  });
});

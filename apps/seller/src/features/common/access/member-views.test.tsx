import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { SELLER_MEMBER_ROLE_PRESETS, type SellerMemberRole } from '@shopnetic/contracts';
import { BalanceView } from '@/features/balance/balance-view';
import { SellerReviewsView } from '@/features/reviews/seller-reviews-view';
import { renderSeller } from '@/test/render';
import { SellerAccessProvider } from './seller-access-provider';
import { canOpenArea, sellerCan } from './seller-areas';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const fetchMock = vi.fn(
  async (_url: string) => new Response('{"error":{"code":"X"}}', { status: 500 }),
);
beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const asMember = (role: SellerMemberRole, ui: React.ReactElement) =>
  renderSeller(
    <SellerAccessProvider access={{ role, permissions: [...SELLER_MEMBER_ROLE_PRESETS[role]] }}>
      {ui}
    </SellerAccessProvider>,
  );
const urls = () => fetchMock.mock.calls.map(([url]) => url);

describe('seller access (plan/53 SD-T46)', () => {
  it('no access data means the owner; owner-only stays closed for every member', () => {
    expect(sellerCan(undefined, 'owner')).toBe(true);
    const manager = {
      role: 'manager' as const,
      permissions: [...SELLER_MEMBER_ROLE_PRESETS.manager],
    };
    expect(canOpenArea(manager, 'team')).toBe(false);
    expect(canOpenArea(manager, 'kyc')).toBe(false);
    expect(canOpenArea(manager, 'balance')).toBe(true);
  });

  it('balance: a finance member asks for no Stripe data and gets no Stripe card', async () => {
    asMember('finance', <BalanceView locale="en" sellerCountry="US" openTerms />);
    await waitFor(() => expect(urls()).toContain('/api/seller/payouts/overview'));
    expect(urls().filter((u) => u.includes('stripe') || u.includes('terms'))).toEqual([]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('reviews: the orders role sees and loads only disputes', async () => {
    asMember('orders', <SellerReviewsView locale="en" />);
    await waitFor(() => expect(urls()).toEqual(['/api/seller/disputes']));
    expect(screen.getByRole('button', { name: 'Disputes' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reviews' })).not.toBeInTheDocument();
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import {
  SELLER_MEMBER_ROLE_PRESETS,
  memberPermissionsNow,
  type SellerMemberRole,
  type SellerWithShop,
  type SessionUser,
} from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { SELLER_NAV_SECTIONS, activeNavPath, visibleSellerNav } from './nav-config';
import { SellerShell } from './seller-shell';

const pathnameMock = vi.fn(() => '/en/settings/shop');
vi.mock('next/navigation', () => ({
  usePathname: () => pathnameMock(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/features/notifications/seller-notification-bell', () => ({
  SellerNotificationBell: () => null,
}));

const actor: SessionUser = { id: 'acc-1', email: 'seller@shopnetic.test', emailVerified: true };

function seller(status: SellerWithShop['status']): SellerWithShop {
  return {
    id: 'sel-1',
    accountId: 'acc-1',
    legalName: 'Apex Sellers LLC',
    type: 'business',
    country: 'US',
    status,
    kycStatus: 'verified',
    lastReviewNote: null,
    commissionOverrideBps: null,
    reserveBps: null,
    accountEmail: 'seller@shopnetic.test',
    createdAt: '2026-10-01T10:00:00.000Z',
    updatedAt: '2026-10-02T10:00:00.000Z',
    deletedAt: null,
    shop: {
      id: 'shop-1',
      sellerId: 'sel-1',
      slug: 'apex-sellers',
      displayName: 'Apex Sellers',
      description: null,
      logoUrl: null,
      bannerUrl: null,
      vacationUntil: null,
      createdAt: '2026-10-01T10:00:00.000Z',
      updatedAt: '2026-10-01T10:00:00.000Z',
      deletedAt: null,
    },
  };
}

describe('seller nav rules', () => {
  it('approved sellers see every section, others only orders when allowed', () => {
    const all = visibleSellerNav({ isApproved: true, showOrders: true });
    expect(all.map((s) => s.key)).toEqual([
      'overview',
      'sales',
      'catalog',
      'promotions',
      'settings',
    ]);

    const ordersOnly = visibleSellerNav({ isApproved: false, showOrders: true });
    // plan/53 SD0: Account health stays for suspended and offboarding sellers.
    expect(ordersOnly.flatMap((s) => s.items.map((i) => i.key))).toEqual([
      'health',
      'orders',
      'messages',
      'returns',
      // plan/53 SD6: a suspended owner can still remove people.
      'team',
      'security',
    ]);

    expect(visibleSellerNav({ isApproved: false, showOrders: false })).toEqual([]);
  });

  it('a member sees only the pages of their permissions, never identity papers or the team', () => {
    const keys = (role: SellerMemberRole, isApproved = true) =>
      visibleSellerNav({
        isApproved,
        showOrders: true,
        member: {
          role,
          permissions: memberPermissionsNow(
            isApproved ? 'approved' : 'suspended',
            SELLER_MEMBER_ROLE_PRESETS[role],
          ),
        },
      }).flatMap((s) => s.items.map((i) => i.key));
    const everybody = ['dashboard', 'notifications', 'security'];
    const only = (role: SellerMemberRole) => keys(role).filter((k) => !everybody.includes(k));
    expect(only('orders')).toEqual(['orders', 'returns', 'reviews']);
    expect(only('support')).toEqual(['messages', 'returns', 'reviews', 'shop']);
    expect(only('finance')).toEqual(['health', 'reports', 'balance']);
    expect(only('catalog')).toEqual(['offers', 'proposals', 'warehouses', 'volumePrices']);
    const all = SELLER_NAV_SECTIONS.flatMap((s) => s.items.map((i) => i.key));
    expect(keys('manager')).toEqual(all.filter((k) => k !== 'kyc' && k !== 'team'));
    expect(keys('support', false)).toEqual(['security']);
    expect(keys('orders', false)).toEqual(['orders', 'security']);
  });

  it('marks the longest matching path active', () => {
    expect(activeNavPath('/en/settings/shop', 'en')).toBe('/settings/shop');
    expect(activeNavPath('/en/orders/abc', 'en')).toBe('/orders');
    expect(activeNavPath('/en/offers-other', 'en')).toBeNull();
  });
});

describe('SellerShell', () => {
  beforeEach(() => {
    pathnameMock.mockReturnValue('/en/proposals');
  });

  it('renders grouped sidebar links with the current page marked', () => {
    renderSeller(
      <SellerShell actor={actor} seller={seller('approved')} locale="en">
        <p>page body</p>
      </SellerShell>,
    );

    expect(screen.getByText('page body')).toBeInTheDocument();
    // Desktop rail and mobile drawer both render the nav.
    const proposals = screen.getAllByRole('link', { name: 'Proposals' });
    expect(proposals[0]).toHaveAttribute('href', '/en/proposals');
    expect(proposals[0]).toHaveAttribute('aria-current', 'page');
    expect(screen.getAllByRole('link', { name: 'My Offers' })[0]).not.toHaveAttribute(
      'aria-current',
    );
    expect(screen.getAllByText('Catalog').length).toBeGreaterThan(0);
  });

  it('collapses the desktop rail to icons and remembers it', () => {
    renderSeller(
      <SellerShell actor={actor} seller={seller('approved')} locale="en">
        <p>body</p>
      </SellerShell>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
    expect(window.localStorage.getItem('sn_sel_sidebar_collapsed')).toBe('1');
  });

  it('shows no sidebar for a seller still in onboarding', () => {
    renderSeller(
      <SellerShell actor={actor} seller={seller('draft')} locale="en">
        <p>body</p>
      </SellerShell>,
    );
    expect(screen.queryByRole('link', { name: 'My Offers' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Collapse sidebar' })).not.toBeInTheDocument();
  });
});

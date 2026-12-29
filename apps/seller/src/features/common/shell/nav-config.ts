import {
  Activity,
  BarChart3,
  Building2,
  ClipboardList,
  FileText,
  Gift,
  KeyRound,
  Layers,
  LayoutDashboard,
  Mail,
  Megaphone,
  MessageSquare,
  Package,
  Percent,
  RotateCcw,
  Settings,
  ShieldCheck,
  BellRing,
  Ticket,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { SellerAccess } from '@shopnetic/contracts';
import { canOpenArea, type SellerArea } from '../access/seller-areas';

/** Who sees an item: `approved` = approved sellers only, `orders` = anyone who may see orders. */
export type NavAudience = 'approved' | 'orders';

export interface SellerNavItem {
  /** Message key under `common.nav`; also names what a member needs to open it. */
  key: SellerArea;
  /** Path after `/<locale>`. */
  path: string;
  icon: LucideIcon;
  audience: NavAudience;
}

export interface SellerNavSection {
  /** Message key under `common.nav.sections`. */
  key: string;
  items: SellerNavItem[];
}

export const SELLER_NAV_SECTIONS: SellerNavSection[] = [
  {
    key: 'overview',
    items: [
      { key: 'dashboard', path: '/dashboard', icon: LayoutDashboard, audience: 'approved' },
      // plan/53 SD0: suspended sellers keep it (they need it to appeal).
      { key: 'health', path: '/health', icon: Activity, audience: 'orders' },
    ],
  },
  {
    key: 'sales',
    items: [
      { key: 'orders', path: '/orders', icon: ClipboardList, audience: 'orders' },
      { key: 'messages', path: '/messages', icon: Mail, audience: 'orders' },
      { key: 'returns', path: '/returns', icon: RotateCcw, audience: 'orders' },
      { key: 'reports', path: '/reports', icon: BarChart3, audience: 'approved' },
      { key: 'balance', path: '/balance', icon: Wallet, audience: 'approved' },
      { key: 'reviews', path: '/reviews', icon: MessageSquare, audience: 'approved' },
    ],
  },
  {
    key: 'catalog',
    items: [
      { key: 'offers', path: '/offers', icon: Package, audience: 'approved' },
      { key: 'proposals', path: '/proposals', icon: FileText, audience: 'approved' },
      { key: 'warehouses', path: '/warehouses', icon: Building2, audience: 'approved' },
    ],
  },
  {
    key: 'promotions',
    items: [
      { key: 'coupons', path: '/coupons', icon: Ticket, audience: 'approved' },
      { key: 'spendTiers', path: '/spend-tiers', icon: Percent, audience: 'approved' },
      { key: 'bogoDeals', path: '/bogo-deals', icon: Gift, audience: 'approved' },
      { key: 'volumePrices', path: '/volume-prices', icon: Layers, audience: 'approved' },
      { key: 'campaigns', path: '/campaigns', icon: Megaphone, audience: 'approved' },
    ],
  },
  {
    key: 'settings',
    items: [
      { key: 'shop', path: '/settings/shop', icon: Settings, audience: 'approved' },
      { key: 'kyc', path: '/settings/kyc', icon: ShieldCheck, audience: 'approved' },
      // plan/53 SD6: a suspended owner can still see the team and remove people.
      { key: 'team', path: '/settings/team', icon: Users, audience: 'orders' },
      {
        key: 'notifications',
        path: '/settings/notifications',
        icon: BellRing,
        audience: 'approved',
      },
      { key: 'security', path: '/settings/security', icon: KeyRound, audience: 'orders' },
    ],
  },
];

/** Sections with only the items this seller may open; empty sections are dropped. */
export function visibleSellerNav(access: {
  isApproved: boolean;
  showOrders: boolean;
  /** Missing = the owner. */
  member?: SellerAccess | undefined;
}): SellerNavSection[] {
  return SELLER_NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) =>
        (item.audience === 'approved' ? access.isApproved : access.showOrders) &&
        canOpenArea(access.member, item.key),
    ),
  })).filter((section) => section.items.length > 0);
}

/** Longest matching nav path wins, so "/settings/shop" is not lit up by "/settings". */
export function activeNavPath(pathname: string, locale: string): string | null {
  let best: string | null = null;
  for (const section of SELLER_NAV_SECTIONS) {
    for (const item of section.items) {
      const href = `/${locale}${item.path}`;
      if (pathname === href || pathname.startsWith(`${href}/`)) {
        if (!best || item.path.length > best.length) best = item.path;
      }
    }
  }
  return best;
}

import {
  Banknote,
  BarChart3,
  BellRing,
  BookOpen,
  Boxes,
  Gavel,
  HeartPulse,
  FileDown,
  KeyRound,
  Calculator,
  ClipboardCheck,
  ClipboardList,
  Coins,
  FolderTree,
  Gift,
  Layers,
  History,
  Image,
  LayoutDashboard,
  LayoutTemplate,
  ListChecks,
  Megaphone,
  MessageSquareWarning,
  PackageCheck,
  RotateCcw,
  Ruler,
  Scale,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sticker,
  Store,
  Tags,
  Ticket,
  Truck,
  UserPlus,
  Users,
  Send,
  Wallet,
  type LucideIcon,
  ShieldAlert,
} from 'lucide-react';

/**
 * Left-sidebar navigation. `key` maps to `admin.nav.<key>` in the message
 * catalog. `path` is appended to the app root (`/<locale>/<basePath>`); items
 * with `soon: true` render disabled until their page lands. `superAdminOnly`
 * hides the item for anyone else — the API is still the real enforcement
 * (`@RequirePermission`), this only stops a normal Admin from seeing (and
 * clicking into) a control that would just reject them. `children` makes the
 * item an expand/collapse group instead of a link — one level only, a child
 * is always a plain link (no nested groups, no `soon`/`superAdminOnly` of its
 * own; gating lives on the parent since every child shares one permission
 * today). Collapsed sidebar: a group's icon links straight to its first
 * child instead of trying to show a flyout submenu.
 */
export interface NavChildItem {
  key: string;
  path: string;
}

export interface NavItem {
  key: string;
  path?: string;
  icon: LucideIcon;
  soon?: boolean;
  superAdminOnly?: boolean;
  allowedRoles?: readonly string[];
  requiredPermission?: string;
  children?: NavChildItem[];
}

export interface NavSection {
  key: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    key: 'overview',
    items: [
      { key: 'dashboard', path: '', icon: LayoutDashboard },
      {
        key: 'reports',
        path: '/reports',
        icon: BarChart3,
        requiredPermission: 'report:read',
      },
    ],
  },
  {
    key: 'operations',
    items: [
      {
        key: 'orders',
        path: '/orders',
        icon: ClipboardList,
        allowedRoles: ['ADMIN', 'SUPER_ADMIN'],
      },
      {
        key: 'orderChecks',
        path: '/order-checks',
        icon: ShieldAlert,
        requiredPermission: 'fraud:review',
      },
      {
        key: 'returns',
        path: '/returns',
        icon: RotateCcw,
        requiredPermission: 'return:read',
      },
      {
        key: 'digitalSales',
        path: '/digital-sales',
        icon: KeyRound,
        requiredPermission: 'digital:manage',
      },
      {
        key: 'deliveries',
        path: '/deliveries',
        icon: PackageCheck,
        allowedRoles: ['DELIVERY_STAFF', 'ADMIN', 'SUPER_ADMIN'],
      },
      { key: 'cash', path: '/cash', icon: Banknote, allowedRoles: ['ADMIN', 'SUPER_ADMIN'] },
      { key: 'ledger', path: '/ledger', icon: BookOpen, allowedRoles: ['ADMIN', 'SUPER_ADMIN'] },
      {
        key: 'buyers',
        path: '/buyers',
        icon: Users,
        allowedRoles: ['SERVICE_ADMIN', 'ADMIN', 'SUPER_ADMIN'],
      },
      { key: 'sellers', path: '/sellers', icon: Store },
      { key: 'kycQueue', path: '/sellers/kyc', icon: ShieldCheck },
      {
        key: 'sellerHealth',
        path: '/seller-health',
        icon: HeartPulse,
        requiredPermission: 'seller:health:read',
      },
      {
        key: 'sellerAppeals',
        path: '/seller-appeals',
        icon: Gavel,
        requiredPermission: 'seller:health:read',
      },
      {
        key: 'shippingPrice',
        path: '/settings/shipping',
        icon: Truck,
        allowedRoles: ['ADMIN', 'SUPER_ADMIN'],
      },
      {
        key: 'carrierLabels',
        path: '/shipping/labels',
        icon: Sticker,
        requiredPermission: 'shipping:labels:read',
      },
      {
        key: 'shippingCosts',
        path: '/shipping/costs',
        icon: Calculator,
        requiredPermission: 'shipping:labels:read',
      },
      {
        key: 'coupons',
        path: '/coupons',
        icon: Ticket,
        allowedRoles: ['ADMIN', 'SUPER_ADMIN'],
      },
      {
        key: 'spendTiers',
        path: '/spend-tiers',
        icon: Tags,
        allowedRoles: ['ADMIN', 'SUPER_ADMIN'],
      },
      {
        key: 'bogoDeals',
        path: '/bogo-deals',
        icon: Gift,
        allowedRoles: ['ADMIN', 'SUPER_ADMIN'],
      },
      {
        key: 'volumePrices',
        path: '/volume-prices',
        icon: Layers,
        allowedRoles: ['ADMIN', 'SUPER_ADMIN'],
      },
      {
        key: 'campaigns',
        path: '/campaigns',
        icon: Megaphone,
        requiredPermission: 'campaign:manage',
      },
      {
        key: 'slots',
        path: '/slots',
        icon: LayoutTemplate,
        requiredPermission: 'campaign:manage',
      },
      {
        key: 'suggestions',
        path: '/suggestions',
        icon: Sparkles,
        requiredPermission: 'reco:read',
      },
      {
        key: 'buyerPoints',
        path: '/points',
        icon: Coins,
        allowedRoles: ['ADMIN', 'SUPER_ADMIN'],
      },
    ],
  },
  {
    key: 'payments',
    items: [
      {
        key: 'reconciliation',
        path: '/payments/reconciliation',
        icon: Scale,
        allowedRoles: ['ADMIN', 'SUPER_ADMIN'],
      },
      {
        key: 'payouts',
        path: '/payments/payouts',
        icon: Send,
        allowedRoles: ['ADMIN', 'SUPER_ADMIN'],
      },
      {
        key: 'walletCashouts',
        path: '/payments/wallet-cashouts',
        icon: Wallet,
        requiredPermission: 'wallet:manage',
      },
    ],
  },
  {
    key: 'catalog',
    items: [
      { key: 'categories', path: '/catalog/categories', icon: FolderTree },
      { key: 'brands', path: '/catalog/brands', icon: Tags },
      { key: 'optionTypes', path: '/catalog/option-types', icon: SlidersHorizontal },
      { key: 'valueSets', path: '/catalog/value-sets', icon: ListChecks },
      { key: 'sizeCharts', path: '/catalog/size-tables', icon: Ruler },
      { key: 'products', path: '/catalog/products', icon: Boxes },
      { key: 'reviewQueue', path: '/catalog/review-queue', icon: ClipboardCheck },
      {
        key: 'digitalReview',
        path: '/catalog/digital-review',
        icon: FileDown,
        requiredPermission: 'digital:manage',
      },
      {
        key: 'customerReviews',
        path: '/reviews',
        icon: MessageSquareWarning,
        allowedRoles: ['SERVICE_ADMIN', 'ADMIN', 'SUPER_ADMIN'],
      },
      {
        key: 'disputes',
        path: '/disputes',
        icon: ShieldCheck,
        allowedRoles: ['SERVICE_ADMIN', 'ADMIN', 'SUPER_ADMIN'],
      },
      {
        key: 'messaging',
        path: '/messaging',
        icon: MessageSquareWarning,
        allowedRoles: ['ADMIN', 'SUPER_ADMIN'],
      },
      { key: 'media', icon: Image, soon: true },
    ],
  },
  {
    key: 'administration',
    items: [
      {
        key: 'staff',
        icon: UserPlus,
        superAdminOnly: true,
        children: [
          { key: 'staffList', path: '/staff' },
          { key: 'staffInvite', path: '/staff/invite' },
          { key: 'staffSessions', path: '/staff/sessions' },
        ],
      },
      // not superAdminOnly: Service Admin and Admin both hold `auditlog:read`
      // too (plan/03 section 4), just "partial" vs Super Admin's "full" — the
      // API scopes rows down for partial (hides staff:manage-gated events),
      // so this nav link is the same for everyone even though the feed
      // itself isn't.
      { key: 'auditLog', path: '/audit-log', icon: History },
      {
        key: 'notificationTemplates',
        path: '/notifications/templates',
        icon: BellRing,
        allowedRoles: ['ADMIN', 'SUPER_ADMIN'],
      },
    ],
  },
];

/** Delivery staff can use the delivery screen only (plan/42 section 5). */
export function isDeliveryOnly(roles: readonly string[]): boolean {
  return roles.length > 0 && roles.every((r) => r === 'DELIVERY_STAFF');
}

/**
 * `NAV_SECTIONS` filtered to what `roles` may see — drops `superAdminOnly`
 * items for anyone without `SUPER_ADMIN`, and drops a section entirely once
 * it has no visible items left (rather than showing an empty heading).
 */
export function visibleNavSections(
  roles: readonly string[],
  permissions: readonly string[] = [],
): NavSection[] {
  const deliveryOnly = isDeliveryOnly(roles);
  const isSuperAdmin = roles.includes('SUPER_ADMIN');
  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => {
      if (deliveryOnly) return item.key === 'deliveries';
      if (item.superAdminOnly && !isSuperAdmin) return false;
      if (item.requiredPermission && !permissions.includes(item.requiredPermission)) return false;
      if (item.allowedRoles && !roles.some((r) => item.allowedRoles!.includes(r))) {
        return false;
      }
      return true;
    }),
  })).filter((section) => section.items.length > 0);
}

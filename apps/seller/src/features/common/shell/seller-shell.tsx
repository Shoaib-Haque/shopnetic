'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronDown, LogOut, Menu, PanelLeft, Store, X } from 'lucide-react';
import type { SessionUser, SellerWithShop } from '@shopnetic/contracts';
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Spinner,
  notify,
} from '@shopnetic/ui';
import { signOutOfPortal } from '@/features/auth/sign-out';
import { canSeeOrders } from '@/features/orders/access';
import { SellerNotificationBell } from '@/features/notifications/seller-notification-bell';
import { listSellerThreads } from '@/features/messaging/messaging-api';
import { canOpenArea } from '../access/seller-areas';
import { activeNavPath, visibleSellerNav, type SellerNavSection } from './nav-config';
import { useSidebar } from './use-sidebar';

interface SellerShellProps {
  actor: SessionUser;
  seller: SellerWithShop | null;
  locale: string;
  children: ReactNode;
}

/**
 * Signed-in seller frame, same layout as admin: top bar + collapsible left sidebar
 * (icon rail on desktop, drawer on mobile). The page scrolls with the window, so the
 * sidebar is sticky under the top bar.
 */
export function SellerShell({ actor, seller, locale, children }: SellerShellProps) {
  const t = useTranslations('common');
  const router = useRouter();
  const pathname = usePathname();
  const { collapsed, toggleCollapsed, mobileOpen, setMobileOpen } = useSidebar();
  const [signingOut, setSigningOut] = useState(false);
  const [unreadMessages, setUnreadMessages] = useState(0);

  const isApproved = seller?.status === 'approved';
  // A closed account (also a refused application) has no menu entry.
  const showOrders = seller !== null && canSeeOrders(seller.status) && seller.status !== 'closed';
  const sections = visibleSellerNav({ isApproved, showOrders, member: seller?.access });
  const hasNav = sections.length > 0;
  const showsMessages = sections.some((s) => s.items.some((i) => i.key === 'messages'));

  // Close the mobile drawer after navigating.
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname, setMobileOpen]);

  useEffect(() => {
    if (!showsMessages) {
      setUnreadMessages(0);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const res = await listSellerThreads({ limit: 1 });
        if (!cancelled) setUnreadMessages(res.totalUnread);
      } catch {
        // Ignore transient badge poll errors
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 60_000);
    const onMessagesUpdated = () => void poll();
    window.addEventListener('shopnetic:messages-updated', onMessagesUpdated);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('shopnetic:messages-updated', onMessagesUpdated);
    };
  }, [showsMessages]);

  async function signOut(): Promise<void> {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOutOfPortal();
      router.push(`/${locale}/login`);
      router.refresh();
    } catch {
      setSigningOut(false);
      notify.error(t('shell.signOutFailed'));
    }
  }

  const initials = actor.email.slice(0, 2).toUpperCase();
  const active = activeNavPath(pathname, locale);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background px-3 print:hidden md:px-4">
        {hasNav && (
          <>
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label={t('shell.openMenu')}
              title={t('shell.openMenu')}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground md:hidden"
            >
              <Menu className="size-5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={t(collapsed ? 'shell.expandSidebar' : 'shell.collapseSidebar')}
              title={t(collapsed ? 'shell.expandSidebar' : 'shell.collapseSidebar')}
              aria-pressed={collapsed}
              className="hidden rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground md:inline-flex"
            >
              <PanelLeft className="size-5" aria-hidden />
            </button>
          </>
        )}

        <Link
          href={`/${locale}`}
          className="flex items-center gap-2 font-semibold tracking-tight text-foreground"
        >
          <Store className="size-5 text-primary" aria-hidden />
          <span>{t('appName')}</span>
        </Link>
        {seller?.shop?.displayName && (
          <span className="hidden truncate text-sm text-muted-foreground sm:inline">
            · {seller.shop.displayName}
          </span>
        )}

        <div className="ml-auto flex items-center gap-1">
          <SellerNotificationBell locale={locale} />
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t('shell.account')}
              className={cn(
                'group flex items-center gap-2 rounded-md px-1.5 py-1 outline-none',
                'hover:bg-muted focus-visible:ring-1 focus-visible:ring-ring',
              )}
            >
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-[11px] font-medium text-primary-foreground">
                {initials}
              </span>
              <span className="hidden max-w-40 truncate text-sm sm:inline">{actor.email}</span>
              <ChevronDown
                className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 ease-out group-data-[state=open]:rotate-180"
                aria-hidden
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel className="truncate">{actor.email}</DropdownMenuLabel>
              {isApproved && (
                <>
                  <DropdownMenuSeparator />
                  {canOpenArea(seller?.access, 'shop') ? (
                    <DropdownMenuItem asChild>
                      <Link href={`/${locale}/settings/shop`}>{t('nav.shop')}</Link>
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem asChild>
                    <Link href={`/${locale}/settings/notifications`}>{t('nav.notifications')}</Link>
                  </DropdownMenuItem>
                </>
              )}
              {isApproved ? null : <DropdownMenuSeparator />}
              <DropdownMenuItem asChild>
                <Link href={`/${locale}/settings/security`}>{t('nav.security')}</Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                data-testid="btn-logout"
                onSelect={(e) => {
                  e.preventDefault();
                  void signOut();
                }}
                data-disabled={signingOut ? '' : undefined}
              >
                {signingOut ? t('shell.signingOut') : t('logout')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div className="flex flex-1">
        {hasNav && (
          <>
            {/* desktop rail */}
            <aside
              className={cn(
                'sticky top-14 hidden h-[calc(100dvh-3.5rem)] shrink-0 flex-col border-r border-border bg-background transition-[width] duration-300 ease-out print:hidden md:flex',
                collapsed ? 'w-14' : 'w-60',
              )}
            >
              <SidebarBody
                sections={sections}
                locale={locale}
                active={active}
                collapsed={collapsed}
                unreadMessages={unreadMessages}
                onSignOut={signOut}
                signingOut={signingOut}
              />
            </aside>

            {/* mobile drawer */}
            <div
              className={cn(
                'fixed inset-0 z-50 print:hidden md:hidden',
                mobileOpen ? 'pointer-events-auto' : 'pointer-events-none',
              )}
              aria-hidden={!mobileOpen}
            >
              <div
                className={cn(
                  'absolute inset-0 bg-foreground/30 dark:bg-black/60 transition-opacity duration-300 ease-out',
                  mobileOpen ? 'opacity-100' : 'opacity-0',
                )}
                onClick={() => setMobileOpen(false)}
              />
              <aside
                className={cn(
                  'absolute inset-y-0 left-0 flex w-64 flex-col border-r border-border bg-background shadow-xl transition-transform duration-300 ease-out',
                  mobileOpen ? 'translate-x-0' : '-translate-x-full',
                )}
                inert={!mobileOpen}
              >
                <SidebarBody
                  sections={sections}
                  locale={locale}
                  active={active}
                  collapsed={false}
                  unreadMessages={unreadMessages}
                  onClose={() => setMobileOpen(false)}
                  onSignOut={signOut}
                  signingOut={signingOut}
                />
              </aside>
            </div>
          </>
        )}

        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}

function SidebarBody({
  sections,
  locale,
  active,
  collapsed,
  unreadMessages = 0,
  onClose,
  onSignOut,
  signingOut,
}: {
  sections: SellerNavSection[];
  locale: string;
  active: string | null;
  collapsed: boolean;
  unreadMessages?: number;
  /** Mobile drawer only: an explicit close button. */
  onClose?: () => void;
  onSignOut: () => void;
  signingOut: boolean;
}) {
  const t = useTranslations('common');
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label={t('shell.closeMenu')}
          className="absolute right-1.5 top-2 z-10 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
      <nav aria-label={t('shell.mainNav')} className="flex-1 overflow-y-auto px-2 py-3">
        {sections.map((section) => (
          <div key={section.key} className="mb-3">
            {!collapsed && (
              <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {t(`nav.sections.${section.key}`)}
              </p>
            )}
            <ul className="flex flex-col gap-0.5">
              {section.items.map((item) => {
                const isActive = item.path === active;
                const label = t(`nav.${item.key}`);
                const Icon = item.icon;
                return (
                  <li key={item.key}>
                    <Link
                      href={`/${locale}${item.path}`}
                      {...(collapsed ? { title: label } : {})}
                      {...(isActive ? { 'aria-current': 'page' as const } : {})}
                      className={cn(
                        'flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm',
                        collapsed && 'justify-center',
                        isActive
                          ? 'bg-muted font-medium text-foreground'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      <Icon className="size-4 shrink-0" aria-hidden />
                      {collapsed ? (
                        <span className="sr-only">{label}</span>
                      ) : (
                        <span className="flex flex-1 items-center justify-between gap-2 truncate">
                          <span className="truncate">{label}</span>
                          {item.key === 'messages' && unreadMessages > 0 ? (
                            <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">
                              {unreadMessages}
                            </span>
                          ) : null}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="flex h-12 shrink-0 items-center border-t border-border px-2">
        <button
          type="button"
          onClick={onSignOut}
          disabled={signingOut}
          title={collapsed ? t('logout') : undefined}
          className={cn(
            'flex h-9 w-full items-center gap-2.5 rounded-md px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50',
            collapsed && 'justify-center',
          )}
        >
          {signingOut ? <Spinner /> : <LogOut className="size-4 shrink-0" aria-hidden />}
          {!collapsed && <span>{signingOut ? t('shell.signingOut') : t('logout')}</span>}
        </button>
      </div>
    </div>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Check, ChevronDown, Laptop, Moon, Sun, UserRound } from 'lucide-react';
import { listBuyerThreads } from '@/features/messaging/messaging-api';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Spinner,
} from '@shopnetic/ui';
import { displayNameOf, useSession } from '@/features/auth/session-store';
import { useTheme } from '@/features/theme/use-theme';
import { useSignOut } from './use-sign-out';

const triggerClass =
  'flex min-h-11 min-w-11 items-center justify-center gap-1 rounded px-1.5 py-1 text-left leading-tight sm:justify-start ring-1 ring-transparent transition hover:ring-[color-mix(in_srgb,currentColor_60%,transparent)] focus-visible:outline-none focus-visible:ring-current';

/**
 * Header account entry (client island; the header itself stays cacheable).
 * Same footprint while loading, signed out and signed in — no layout shift.
 * Below `sm` it collapses to a person icon (44px target) opening the same menu.
 */
export function AccountMenu({ locale }: { locale: string }) {
  const t = useTranslations('common.account');
  const session = useSession();
  const { theme, setTheme } = useTheme();
  // Return URL after sign-in — captured when the menu opens so it includes the query string.
  const [returnTo, setReturnTo] = useState('');
  const [unreadMessages, setUnreadMessages] = useState(0);
  const { signOut, busy } = useSignOut(locale);
  const isSignedIn = session.status === 'user';

  const refreshUnread = useCallback(async () => {
    if (!isSignedIn) return;
    try {
      const res = await listBuyerThreads({ limit: 1 });
      setUnreadMessages(res.totalUnread);
    } catch {
      // Ignore transient badge poll errors
    }
  }, [isSignedIn]);

  useEffect(() => {
    if (!isSignedIn) {
      setUnreadMessages(0);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const res = await listBuyerThreads({ limit: 1 });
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
  }, [isSignedIn]);

  if (session.status === 'loading') {
    return (
      <span className="flex h-11 w-11 items-center sm:w-28" aria-hidden="true">
        <span className="hidden flex-col gap-1.5 sm:flex">
          <span className="h-2.5 w-20 animate-pulse rounded bg-[color-mix(in_srgb,currentColor_20%,transparent)]" />
          <span className="h-3 w-14 animate-pulse rounded bg-[color-mix(in_srgb,currentColor_30%,transparent)]" />
        </span>
        <span className="h-6 w-6 animate-pulse rounded-full bg-[color-mix(in_srgb,currentColor_20%,transparent)] sm:hidden" />
      </span>
    );
  }

  const signedIn = session.status === 'user';
  const greeting = signedIn
    ? t('greetingUser', { name: displayNameOf(session.user) })
    : t('greetingGuest');
  const next = returnTo ? `?next=${encodeURIComponent(returnTo)}` : '';

  const themeSubmenu = (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid="account-theme-trigger" className="min-h-11">
        <span className="flex items-center gap-2">
          <Sun className="h-4 w-4 dark:hidden" aria-hidden="true" />
          <Moon className="hidden h-4 w-4 dark:block" aria-hidden="true" />
          <span>{t('theme')}</span>
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-36">
        <DropdownMenuItem
          className="flex min-h-10 items-center justify-between"
          onClick={() => setTheme('system')}
        >
          <span className="flex items-center gap-2">
            <Laptop className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <span>{t('themeSystem')}</span>
          </span>
          {theme === 'system' && <Check className="h-4 w-4 text-primary" aria-hidden="true" />}
        </DropdownMenuItem>
        <DropdownMenuItem
          className="flex min-h-10 items-center justify-between"
          onClick={() => setTheme('light')}
        >
          <span className="flex items-center gap-2">
            <Sun className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <span>{t('themeLight')}</span>
          </span>
          {theme === 'light' && <Check className="h-4 w-4 text-primary" aria-hidden="true" />}
        </DropdownMenuItem>
        <DropdownMenuItem
          className="flex min-h-10 items-center justify-between"
          onClick={() => setTheme('dark')}
        >
          <span className="flex items-center gap-2">
            <Moon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <span>{t('themeDark')}</span>
          </span>
          {theme === 'dark' && <Check className="h-4 w-4 text-primary" aria-hidden="true" />}
        </DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) {
          setReturnTo(`${window.location.pathname}${window.location.search}`);
          void refreshUnread();
        }
      }}
    >
      <DropdownMenuTrigger data-testid="account-menu-trigger" className={triggerClass}>
        <UserRound className="h-6 w-6 sm:hidden" aria-hidden="true" />
        <span className="sr-only sm:hidden">
          {greeting} — {t('menuLabel')}
        </span>
        <span className="hidden flex-col sm:flex">
          <span className="max-w-40 truncate text-xs opacity-80">{greeting}</span>
          <span className="flex items-center gap-0.5 text-sm font-bold">
            {t('accountLabel')}
            <ChevronDown className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
          </span>
        </span>
      </DropdownMenuTrigger>

      <DropdownMenuContent className="w-60">
        {signedIn ? (
          <>
            <DropdownMenuLabel className="truncate">{session.user.email}</DropdownMenuLabel>
            <DropdownMenuItem asChild className="min-h-11">
              <Link href={`/${locale}/account`}>{t('yourAccount')}</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="min-h-11">
              <Link href={`/${locale}/account/orders`}>{t('orders')}</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="min-h-11">
              <Link
                href={`/${locale}/account/messages`}
                className="flex w-full items-center justify-between gap-2"
              >
                <span>{t('messages')}</span>
                {unreadMessages > 0 ? (
                  <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
                    {unreadMessages}
                  </span>
                ) : null}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="min-h-11">
              <Link href={`/${locale}/account/points`}>{t('points')}</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="min-h-11">
              <Link href={`/${locale}/account/wallet`}>{t('wallet')}</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="min-h-11">
              <Link href={`/${locale}/account/downloads`}>{t('downloads')}</Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {themeSubmenu}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="min-h-11"
              disabled={busy}
              onSelect={(e) => {
                e.preventDefault();
                void signOut();
              }}
            >
              {busy ? <Spinner className="h-4 w-4" /> : null}
              {busy ? t('signingOut') : t('signOut')}
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-2 p-2">
              <DropdownMenuItem
                asChild
                className="min-h-11 justify-center bg-primary font-semibold text-primary-foreground focus:bg-primary/90"
              >
                <Link href={`/${locale}/login${next}`}>{t('signIn')}</Link>
              </DropdownMenuItem>
              <p className="px-1 text-xs text-muted-foreground">{t('newCustomer')} </p>
              <DropdownMenuItem asChild className="min-h-11 justify-center border border-border">
                <Link href={`/${locale}/register`}>{t('createAccount')}</Link>
              </DropdownMenuItem>
            </div>
            <DropdownMenuSeparator />
            {themeSubmenu}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

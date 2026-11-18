'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ChevronDown, UserRound } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Spinner,
} from '@shopnetic/ui';
import { displayNameOf, useSession } from '@/features/auth/session-store';
import { useSignOut } from './use-sign-out';

const triggerClass =
  'flex min-h-11 min-w-11 items-center justify-center gap-1 rounded px-1.5 py-1 text-left leading-tight sm:justify-start ring-1 ring-transparent transition hover:ring-background/60 focus-visible:outline-none focus-visible:ring-background';

/**
 * Header account entry (client island; the header itself stays cacheable).
 * Same footprint while loading, signed out and signed in — no layout shift.
 * Below `sm` it collapses to a person icon (44px target) opening the same menu.
 */
export function AccountMenu({ locale }: { locale: string }) {
  const t = useTranslations('common.account');
  const session = useSession();
  // Return URL after sign-in — captured when the menu opens so it includes the query string.
  const [returnTo, setReturnTo] = useState('');
  const { signOut, busy } = useSignOut(locale);

  if (session.status === 'loading') {
    return (
      <span className="flex h-11 w-11 items-center sm:w-28" aria-hidden="true">
        <span className="hidden flex-col gap-1.5 sm:flex">
          <span className="h-2.5 w-20 animate-pulse rounded bg-background/20" />
          <span className="h-3 w-14 animate-pulse rounded bg-background/30" />
        </span>
        <span className="h-6 w-6 animate-pulse rounded-full bg-background/20 sm:hidden" />
      </span>
    );
  }

  const signedIn = session.status === 'user';
  const greeting = signedIn
    ? t('greetingUser', { name: displayNameOf(session.user) })
    : t('greetingGuest');
  const next = returnTo ? `?next=${encodeURIComponent(returnTo)}` : '';

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) setReturnTo(`${window.location.pathname}${window.location.search}`);
      }}
    >
      <DropdownMenuTrigger className={triggerClass} aria-label={`${greeting} — ${t('menuLabel')}`}>
        <UserRound className="h-6 w-6 sm:hidden" aria-hidden="true" />
        <span className="hidden flex-col sm:flex">
          <span className="max-w-40 truncate text-xs text-background/80">{greeting}</span>
          <span className="flex items-center gap-0.5 text-sm font-bold">
            {t('accountLabel')}
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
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
            <DropdownMenuItem disabled className="min-h-11 justify-between">
              {t('orders')}
              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                {t('soon')}
              </span>
            </DropdownMenuItem>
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
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

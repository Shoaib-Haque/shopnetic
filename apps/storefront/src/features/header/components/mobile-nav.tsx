'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ChevronRight, Laptop, Menu, Moon, Sun, UserRound } from 'lucide-react';
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
  Spinner,
  cn,
} from '@shopnetic/ui';
import { displayNameOf, useSession } from '@/features/auth/session-store';
import { useTheme } from '@/features/theme/use-theme';
import { useSignOut } from './use-sign-out';

export interface MobileNavCategory {
  slug: string;
  name: string;
}

interface MobileNavProps {
  locale: string;
  categories: MobileNavCategory[];
  sellerAppUrl: string;
}

const rowClass =
  'flex min-h-11 w-full items-center justify-between rounded px-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

/**
 * Below `md`: hamburger → left drawer with account, categories and help.
 * Radix Dialog gives focus trap, Esc and focus return to the hamburger.
 * Every link closes the drawer (soft navigation keeps the layout mounted).
 */
export function MobileNav({ locale, categories, sellerAppUrl }: MobileNavProps) {
  const t = useTranslations('common.header');
  const tAccount = useTranslations('common.account');
  const session = useSession();
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const { signOut, busy } = useSignOut(locale);
  const close = () => setOpen(false);

  const heading =
    session.status === 'user'
      ? tAccount('greetingUser', { name: displayNameOf(session.user) })
      : tAccount('greetingGuest');

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger
        aria-label={t('openMenu')}
        className="flex min-h-11 min-w-11 items-center justify-center rounded ring-1 ring-transparent transition hover:ring-white/60 focus-visible:outline-none focus-visible:ring-white md:hidden"
      >
        <Menu className="h-6 w-6" aria-hidden="true" />
      </DrawerTrigger>

      <DrawerContent side="left" closeLabel={t('closeMenu')} className="max-w-[85vw] sm:max-w-sm">
        <DrawerHeader className="border-b border-border bg-muted/60 px-5 py-4 pr-14">
          <DrawerTitle className="flex items-center gap-2 text-base">
            <UserRound className="h-5 w-5" aria-hidden="true" />
            <span className="truncate">
              {session.status === 'loading' ? t('menuTitle') : heading}
            </span>
          </DrawerTitle>
        </DrawerHeader>

        <DrawerBody className="gap-5 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <nav aria-label={tAccount('menuLabel')} className="flex flex-col">
            {session.status === 'user' ? (
              <>
                <Link href={`/${locale}/account`} onClick={close} className={rowClass}>
                  {tAccount('yourAccount')}
                </Link>
                <Link href={`/${locale}/account/orders`} onClick={close} className={rowClass}>
                  {tAccount('orders')}
                </Link>
                <Link href={`/${locale}/account/points`} onClick={close} className={rowClass}>
                  {tAccount('points')}
                </Link>
                <Link href={`/${locale}/account/wallet`} onClick={close} className={rowClass}>
                  {tAccount('wallet')}
                </Link>
                <Link href={`/${locale}/account/downloads`} onClick={close} className={rowClass}>
                  {tAccount('downloads')}
                </Link>
              </>
            ) : session.status === 'anon' ? (
              <>
                <Link
                  href={`/${locale}/login`}
                  onClick={close}
                  className={`${rowClass} font-semibold`}
                >
                  {tAccount('signIn')}
                </Link>
                <Link href={`/${locale}/register`} onClick={close} className={rowClass}>
                  {tAccount('createAccount')}
                </Link>
              </>
            ) : (
              <span className="h-11 animate-pulse rounded bg-muted" aria-hidden="true" />
            )}
          </nav>

          <nav
            aria-label={t('shopByCategory')}
            className="flex flex-col border-t border-border pt-4"
          >
            <h2 className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t('shopByCategory')}
            </h2>
            <Link href={`/${locale}/search`} onClick={close} className={rowClass}>
              {t('allCategories')}
              <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            </Link>
            {categories.map((c) => (
              <Link
                key={c.slug}
                href={`/${locale}/c/${c.slug}`}
                onClick={close}
                className={rowClass}
              >
                <span className="truncate">{c.name}</span>
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </Link>
            ))}
          </nav>

          <nav aria-label={t('help')} className="flex flex-col border-t border-border pt-4">
            <h2 className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t('help')}
            </h2>
            <a href={sellerAppUrl} className={rowClass}>
              {t('sellOnShopnetic')}
            </a>
            {session.status === 'user' && (
              <button
                type="button"
                className={rowClass}
                disabled={busy}
                onClick={async () => {
                  await signOut();
                  close();
                }}
              >
                <span className="flex items-center gap-2">
                  {busy && <Spinner className="h-4 w-4" />}
                  {busy ? tAccount('signingOut') : tAccount('signOut')}
                </span>
              </button>
            )}
          </nav>
          <div className="flex flex-col border-t border-border pt-4">
            <h2 className="mb-2 px-2 text-caption font-semibold uppercase tracking-wide text-muted-foreground">
              {tAccount('theme')}
            </h2>
            <div className="flex rounded-control bg-surface-sunken p-1 border border-border">
              <button
                type="button"
                onClick={() => setTheme('system')}
                className={cn(
                  'flex flex-1 items-center justify-center gap-1.5 rounded-sm py-1.5 text-caption font-medium transition-colors',
                  theme === 'system'
                    ? 'bg-surface text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Laptop className="size-3.5" aria-hidden="true" />
                <span>{tAccount('themeSystem')}</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={cn(
                  'flex flex-1 items-center justify-center gap-1.5 rounded-sm py-1.5 text-caption font-medium transition-colors',
                  theme === 'light'
                    ? 'bg-surface text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Sun className="size-3.5" aria-hidden="true" />
                <span>{tAccount('themeLight')}</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={cn(
                  'flex flex-1 items-center justify-center gap-1.5 rounded-sm py-1.5 text-caption font-medium transition-colors',
                  theme === 'dark'
                    ? 'bg-surface text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Moon className="size-3.5" aria-hidden="true" />
                <span>{tAccount('themeDark')}</span>
              </button>
            </div>
          </div>
        </DrawerBody>
      </DrawerContent>
    </Drawer>
  );
}

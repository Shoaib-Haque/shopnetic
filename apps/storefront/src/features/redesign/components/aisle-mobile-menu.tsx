'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ChevronDown, Menu } from 'lucide-react';
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
  Skeleton,
  Spinner,
} from '@shopnetic/ui';
import { displayNameOf, useSession } from '@/features/auth/session-store';
import { useSignOut } from '@/features/header/components/use-sign-out';
import { ThemePicker } from '@/features/theme/theme-picker';
import { aisleClassName } from '../aisle-palette';
import { useSwipeClose } from '../use-swipe-close';
import type { DepartmentMenu } from '../department-menu';
import { AisleZipPicker } from './aisle-zip-picker';

interface AisleMobileMenuProps {
  locale: string;
  menu: DepartmentMenu;
  flashHref: string | null;
  sellerAppUrl: string;
}

const ACCOUNT_LINKS = [
  ['yourAccount', '/account'],
  ['orders', '/account/orders'],
  ['messages', '/account/messages'],
  ['points', '/account/points'],
  ['wallet', '/account/wallet'],
  ['downloads', '/account/downloads'],
] as const;

/** Phone menu of the new look: account, departments with subcategories, shop links, settings. */
export function AisleMobileMenu({ locale, menu, flashHref, sellerAppUrl }: AisleMobileMenuProps) {
  const t = useTranslations('common.header');
  const tAccount = useTranslations('common.account');
  const session = useSession();
  const { signOut, busy } = useSignOut(locale);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const swipe = useSwipeClose('left', close);

  const title =
    session.status === 'user'
      ? tAccount('greetingUser', { name: displayNameOf(session.user) })
      : t('menuTitle');

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger aria-label={t('openMenu')} className="aisle-ic aisle-burger">
        <Menu className="size-6" aria-hidden="true" />
      </DrawerTrigger>
      <DrawerContent
        {...swipe}
        side="left"
        closeLabel={t('closeMenu')}
        className="aisle-mm max-w-[88vw] touch-pan-y"
      >
        <DrawerHeader className="px-5 py-4 pr-14">
          <DrawerTitle className="aisle-heading truncate text-2xl">{title}</DrawerTitle>
        </DrawerHeader>
        <DrawerBody
          className="gap-0 px-0 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
          onClick={(e) => {
            if (e.target instanceof Element && e.target.closest('a')) close();
          }}
        >
          {session.status === 'anon' ? (
            <div className="flex gap-2.5 px-5 pb-2">
              <Link href={`/${locale}/login`} className="aisle-btn min-w-0 flex-1">
                {tAccount('signIn')}
              </Link>
              <Link
                href={`/${locale}/register`}
                className="aisle-btn aisle-btn-line min-w-0 flex-1"
              >
                {tAccount('createAccount')}
              </Link>
            </div>
          ) : session.status === 'loading' ? (
            // Keeps the place of the two buttons, so the list below does not jump (L19).
            <div className="flex gap-2.5 px-5 pb-2" aria-hidden="true">
              <Skeleton variant="shimmer" className="h-[52px] flex-1 rounded-full" />
              <Skeleton variant="shimmer" className="h-[52px] flex-1 rounded-full" />
            </div>
          ) : null}

          <nav aria-label={t('departments')}>
            <h3>{t('departments')}</h3>
            {menu.featured.map((d) => (
              <details key={d.slug} name="aisle-department" className={aisleClassName(d.token)}>
                <summary>
                  <i aria-hidden="true" />
                  {d.name}
                  <ChevronDown className="size-5" aria-hidden="true" />
                </summary>
                <ul>
                  <li>
                    <Link href={`/${locale}/c/${d.slug}`} className="font-bold">
                      {t('everythingIn', { name: d.name })}
                    </Link>
                  </li>
                  {d.children.map((c) => (
                    <li key={c.slug}>
                      <Link href={`/${locale}/c/${d.slug}/${c.slug}`}>
                        {c.name}
                        {c.count === undefined ? null : (
                          <small>
                            <span aria-hidden="true">{c.count}</span>
                            <span className="sr-only">{t('productCount', { count: c.count })}</span>
                          </small>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
            {menu.more.length > 0 ? (
              <details name="aisle-department">
                <summary>
                  <i aria-hidden="true" />
                  {t('moreDepartments')}
                  <ChevronDown className="size-5" aria-hidden="true" />
                </summary>
                <ul>
                  {menu.more.map((d) => (
                    <li key={d.slug}>
                      <Link href={`/${locale}/c/${d.slug}`} className="truncate">
                        {d.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </nav>

          <nav aria-label={t('shopLinks')} className="aisle-mm-list">
            <h3>{t('shopLinks')}</h3>
            {flashHref ? <Link href={flashHref}>{t('flashSale')}</Link> : null}
            <Link href={`/${locale}/search?sortBy=newest`}>{t('newArrivals')}</Link>
            <Link href={`/${locale}/search?sortBy=price_asc&inStockOnly=true`}>
              {t('topDeals')}
            </Link>
            <Link href={`/${locale}/brands`}>{t('allBrands')}</Link>
            <Link href={`/${locale}/search`}>{t('allProducts')}</Link>
            <Link href={`/${locale}/wishlist`}>{t('wishlist')}</Link>
          </nav>

          {session.status === 'user' ? (
            <nav aria-label={tAccount('menuLabel')} className="aisle-mm-list">
              <h3>{tAccount('accountLabel')}</h3>
              {ACCOUNT_LINKS.map(([key, path]) => (
                <Link key={key} href={`/${locale}${path}`}>
                  {tAccount(key)}
                </Link>
              ))}
            </nav>
          ) : null}

          <section className="aisle-mm-list">
            <h3>{t('help')}</h3>
            <AisleZipPicker inline />
            <a href={sellerAppUrl}>{t('sellOnShopnetic')}</a>
            {session.status === 'user' ? (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  await signOut();
                  close();
                }}
              >
                {busy ? <Spinner className="size-4" /> : null}
                {busy ? tAccount('signingOut') : tAccount('signOut')}
              </button>
            ) : null}
            <div className="px-5 pt-4">
              <p className="mb-2 text-sm font-semibold">{tAccount('theme')}</p>
              <ThemePicker />
            </div>
          </section>
        </DrawerBody>
      </DrawerContent>
    </Drawer>
  );
}

import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ShoppingBag } from 'lucide-react';
import type { CategoryItem } from '../api';
import { SearchBar } from './search-bar';
import { AccountMenu } from '@/features/header/components/account-menu';
import { BuyerNotificationBell } from '@/features/header/components/buyer-notification-bell';
import { CartButton } from '@/features/header/components/cart-button';
import { MobileNav } from '@/features/header/components/mobile-nav';
import { AllCategoriesMenu } from '@/features/header/components/all-categories-menu';
import { curatedRoots } from '@/config/nav';
import { serverEnv } from '@/config/server-env';
import { localized } from '@/lib/localized';

interface StorefrontHeaderProps {
  categories: CategoryItem[];
  locale: string;
}

/**
 * Storefront chrome (server component, plan/40 section 5.1). Two bands: the top
 * bar (`bg-header`, 56px / 64px on lg: menu, logo, scoped search, account, cart)
 * and the department strip (`bg-strip`, 44px) with the curated departments
 * (`config/nav.ts`) and an "All" menu holding every root. Fixed heights keep the
 * header the same size before and after hydration. Only the search form, menus,
 * cart button and mobile drawer are client islands (section C1).
 */
export async function StorefrontHeader({ categories, locale }: StorefrontHeaderProps) {
  const t = await getTranslations('common');
  const roots = categories
    .filter((c) => !c.parentId)
    .sort((a, b) => a.position - b.position)
    .map((c) => ({ slug: c.slug, name: localized(c.nameI18n, locale, c.slug) }));
  const strip = curatedRoots(roots);
  // "All": curated departments first, then every other root (fixtures included).
  const allMenu = [...strip, ...roots.filter((r) => !strip.includes(r))];

  return (
    <header className="relative z-40 w-full">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:inline-flex focus:h-11 focus:min-h-[44px] focus:items-center focus:rounded focus:bg-background focus:px-3 focus:text-sm focus:text-foreground"
      >
        {t('skipToContent')}
      </a>

      <div className="bg-header text-white">
        <div className="mx-auto flex h-14 max-w-screen-2xl items-center gap-1 px-2 sm:gap-4 sm:px-4 lg:h-16">
          <MobileNav locale={locale} categories={roots} sellerAppUrl={serverEnv.SELLER_APP_URL} />

          <Link
            href={`/${locale}`}
            aria-label={t('header.homeLabel')}
            className="flex min-h-11 shrink-0 items-center gap-2 rounded-control px-1 text-lg font-black tracking-tight outline-none ring-1 ring-transparent transition hover:ring-white/60 focus-visible:ring-white"
          >
            <span className="flex size-8 items-center justify-center rounded-control bg-primary text-primary-foreground">
              <ShoppingBag className="size-5" aria-hidden="true" />
            </span>
            <span>{t('appName')}</span>
          </Link>

          <div className="hidden min-w-0 flex-1 sm:block">
            <SearchBar locale={locale} scopes={roots} />
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-2">
            <AccountMenu locale={locale} />
            <BuyerNotificationBell locale={locale} />
            <CartButton locale={locale} />
          </div>
        </div>

        <div className="h-14 px-3 pb-3 sm:hidden">
          <SearchBar locale={locale} scopes={roots} />
        </div>
      </div>

      <nav aria-label={t('header.categoryNav')} className="bg-strip text-white">
        <ul className="mx-auto flex h-11 max-w-screen-2xl items-center gap-1 overflow-x-auto px-2 text-body-sm [scrollbar-width:none] sm:px-3 [&::-webkit-scrollbar]:hidden">
          <li className="shrink-0">
            <AllCategoriesMenu
              locale={locale}
              categories={allMenu}
              className={`${stripLink} gap-1.5 font-semibold`}
            />
          </li>
          {/* Phones show the first two; the rest stay one tap away under "All". */}
          {strip.map((c, i) => (
            <li key={c.slug} className={i < 2 ? 'shrink-0' : 'hidden shrink-0 sm:block'}>
              <Link href={`/${locale}/c/${c.slug}`} className={stripLink}>
                {c.name}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}

const stripLink =
  'flex h-11 min-h-[44px] items-center whitespace-nowrap rounded-control px-2.5 ring-1 ring-inset ring-transparent transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-white';

import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ShoppingBag } from 'lucide-react';
import {
  fetchCategoryCounts,
  fetchDepartmentTiles,
  fetchPublicCampaigns,
  type CategoryItem,
} from '@/features/catalog/api';
import { serverEnv } from '@/config/server-env';
import { AccountMenu } from '@/features/header/components/account-menu';
import { BuyerNotificationBell } from '@/features/header/components/buyer-notification-bell';
import { curatedRoots } from '@/config/nav';
import { buildDepartmentMenu } from '../department-menu';
import { AisleMobileMenu } from './aisle-mobile-menu';
import { AisleNav } from './aisle-nav';
import { AisleSearchDialog } from './aisle-search-dialog';
import { AisleCartDrawer } from './aisle-cart-drawer';
import { AisleThemeToggle } from './aisle-theme-toggle';
import { AisleZipPicker } from './aisle-zip-picker';
import { AisleHeaderWishlistLink } from './aisle-header-wishlist-link';

interface AisleHeaderProps {
  categories: CategoryItem[];
  locale: string;
}

/**
 * Redesigned sticky header (plan/54 SR1, REPORT Must-fix 1 & 7).
 * Keeps today's Shopnetic logo (SR-D7), the real AccountMenu (with sign-out)
 * and BuyerNotificationBell, plus ZIP code, wishlist badge, theme toggle,
 * cart drawer, the departments menu and the phone menu (SR-D19).
 */
export async function AisleHeader({ categories, locale }: AisleHeaderProps) {
  const t = await getTranslations('common');
  const featured = curatedRoots(categories.filter((c) => !c.parentId)).map((c) => c.slug);
  const [counts, tiles, campaigns] = await Promise.all([
    fetchCategoryCounts(),
    fetchDepartmentTiles(featured),
    fetchPublicCampaigns().catch(() => []),
  ]);
  const images = Object.fromEntries(
    (tiles ?? []).map((tile) => [
      tile.departmentSlug,
      tile.subCategories.find((s) => s.imageUrl)?.imageUrl ?? null,
    ]),
  );
  const menu = buildDepartmentMenu(categories, counts, images, locale);
  const scopes = [...menu.featured, ...menu.more].map(({ slug, name, token }) => ({
    slug,
    name,
    token,
  }));
  const flash = campaigns.find((c) => c.status === 'live' && c.type === 'flash');
  const flashHref = flash ? `/${locale}/campaigns/${flash.slug}` : null;

  return (
    <header className="aisle-top">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-full focus:bg-[var(--btn)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[var(--btn-t)]"
      >
        {t('skipToContent')}
      </a>

      <div className="aisle-top-inner">
        <div className="flex min-w-0 items-center gap-1">
          <AisleMobileMenu
            locale={locale}
            menu={menu}
            flashHref={flashHref}
            sellerAppUrl={serverEnv.SELLER_APP_URL}
          />
          {/* Today's Shopnetic logo preserved per SR-D7 */}
          <Link
            href={`/${locale}`}
            aria-label={t('header.homeLabel')}
            className="flex shrink-0 items-center gap-2 text-[1.05rem] font-extrabold tracking-tight text-[var(--ink)] sm:gap-2.5 sm:text-[1.2rem]"
            style={{ fontStretch: '112%' }}
          >
            <span className="flex size-7 items-center justify-center rounded-lg bg-[#17617f] text-white sm:size-8">
              <ShoppingBag className="size-4 sm:size-5" aria-hidden="true" />
            </span>
            <span>{t('appName')}</span>
          </Link>
        </div>

        <AisleSearchDialog locale={locale} scopes={scopes} />

        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          <AisleZipPicker />
          <div className="hidden sm:block">
            <AisleThemeToggle />
          </div>
          <AisleHeaderWishlistLink locale={locale} />
          <AccountMenu locale={locale} />
          <BuyerNotificationBell locale={locale} />
          <AisleCartDrawer locale={locale} />
        </div>
      </div>

      <AisleNav locale={locale} menu={menu} flashHref={flashHref} />
    </header>
  );
}

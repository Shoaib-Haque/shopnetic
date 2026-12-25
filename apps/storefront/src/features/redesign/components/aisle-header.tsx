import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ShoppingBag, User } from 'lucide-react';
import type { CategoryItem } from '@/features/catalog/api';
import { curatedRoots } from '@/config/nav';
import { localized } from '@/lib/localized';
import { aisleClassName, resolveAisleColor } from '../aisle-palette';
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
 * Redesigned sticky header (plan/54 SR1).
 * Keeps today's Shopnetic logo (SR-D7), adds full-width `/` search dialog,
 * visitor ZIP code picker (SR-D13), wishlist badge (SR-D11), theme toggle,
 * cart drawer, and colour-coded department aisle links + "All departments" (SR-D10).
 */
export async function AisleHeader({ categories, locale }: AisleHeaderProps) {
  const t = await getTranslations('common');
  const roots = categories
    .filter((c) => !c.parentId)
    .sort((a, b) => a.position - b.position)
    .map((c) => ({ slug: c.slug, name: localized(c.nameI18n, locale, c.slug) }));
  const curated = curatedRoots(roots).slice(0, 5);

  return (
    <header className="aisle-top">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-full focus:bg-[var(--btn)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[var(--btn-t)]"
      >
        {t('skipToContent')}
      </a>

      <div className="aisle-top-inner">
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

        <AisleSearchDialog locale={locale} />

        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          <AisleZipPicker />
          <div className="hidden sm:block">
            <AisleThemeToggle />
          </div>
          <AisleHeaderWishlistLink locale={locale} />
          <Link
            href={`/${locale}/account`}
            aria-label="Account"
            title="Account"
            className="aisle-ic"
          >
            <User className="size-5" aria-hidden="true" />
          </Link>
          <AisleCartDrawer locale={locale} />
        </div>
      </div>

      {/* Department aisle strip (SR-D10: five aisles + "All departments") */}
      <nav aria-label={t('header.categoryNav')} className="aisle-nav-strip">
        {curated.map((c, idx) => {
          const token = resolveAisleColor({ slug: c.slug, fallbackIndex: idx });
          return (
            <Link key={c.slug} href={`/${locale}/c/${c.slug}`} className={aisleClassName(token)}>
              {c.name}
            </Link>
          );
        })}
        <Link
          href={`/${locale}/search?sortBy=price_asc&inStockOnly=true`}
          className="aisle-nav-plain"
        >
          Flash sale
        </Link>
        <Link href={`/${locale}/brands`} className="aisle-nav-plain">
          Brands
        </Link>
        <Link href={`/${locale}/departments`} className="aisle-nav-plain">
          All departments
        </Link>
      </nav>
    </header>
  );
}

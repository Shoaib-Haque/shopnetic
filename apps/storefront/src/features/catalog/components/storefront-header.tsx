import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Menu, ShoppingBag } from 'lucide-react';
import type { CategoryItem } from '../api';
import { SearchBar } from './search-bar';
import { AuthStrip } from '@/features/auth/components/auth-strip';
import { localized } from '@/lib/localized';

interface StorefrontHeaderProps {
  categories: CategoryItem[];
  locale: string;
}

/**
 * Storefront chrome (server component). Two bands: a dark top bar (logo,
 * scoped search, account) and a brand-colour department strip. Only the search
 * form and the per-viewer account strip are client islands (section C1).
 */
export async function StorefrontHeader({ categories, locale }: StorefrontHeaderProps) {
  const t = await getTranslations('common');
  const roots = categories
    .filter((c) => !c.parentId)
    .sort((a, b) => a.position - b.position)
    .map((c) => ({ slug: c.slug, name: localized(c.nameI18n, locale, c.slug) }));

  return (
    <header className="relative z-40 w-full">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:text-foreground"
      >
        {t('skipToContent')}
      </a>

      <div className="bg-foreground text-background">
        <div className="mx-auto flex max-w-screen-2xl items-center gap-3 px-3 py-2 sm:gap-5 sm:px-4">
          <Link
            href={`/${locale}`}
            aria-label={t('header.homeLabel')}
            className="flex shrink-0 items-center gap-2 rounded px-1 py-1 text-lg font-black tracking-tight outline-none ring-1 ring-transparent transition hover:ring-background/60 focus-visible:ring-background"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <ShoppingBag className="h-5 w-5" aria-hidden="true" />
            </span>
            <span>{t('appName')}</span>
          </Link>

          <div className="hidden flex-1 sm:block">
            <SearchBar locale={locale} scopes={roots} />
          </div>

          <div className="ml-auto shrink-0">
            <AuthStrip locale={locale} />
          </div>
        </div>

        <div className="px-3 pb-2 sm:hidden">
          <SearchBar locale={locale} scopes={roots} />
        </div>
      </div>

      <nav aria-label={t('header.categoryNav')} className="bg-primary text-primary-foreground">
        <ul className="mx-auto flex max-w-screen-2xl items-center gap-1 overflow-x-auto px-2 py-1 text-sm [scrollbar-width:none] sm:px-3 [&::-webkit-scrollbar]:hidden">
          <li className="shrink-0">
            <Link
              href={`/${locale}/search`}
              className="flex items-center gap-1.5 rounded px-2 py-1 font-semibold ring-1 ring-transparent transition hover:ring-primary-foreground/70 focus-visible:outline-none focus-visible:ring-primary-foreground"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
              {t('header.allCategories')}
            </Link>
          </li>
          {roots.map((c) => (
            <li key={c.slug} className="shrink-0">
              <Link
                href={`/${locale}/c/${c.slug}`}
                className="block whitespace-nowrap rounded px-2 py-1 ring-1 ring-transparent transition hover:ring-primary-foreground/70 focus-visible:outline-none focus-visible:ring-primary-foreground"
              >
                {c.name}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}

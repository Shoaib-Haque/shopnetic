import Link from 'next/link';
import { ShoppingBag } from 'lucide-react';
import type { CategoryItem } from '../api';
import { SearchBar } from './search-bar';
import { AuthStrip } from '@/features/auth/components/auth-strip';

interface StorefrontHeaderProps {
  categories: CategoryItem[];
  locale: string;
}

export function StorefrontHeader({ categories, locale }: StorefrontHeaderProps) {
  // Show top-level root categories on the category nav bar
  const rootCategories = categories.filter((c) => !c.parentId);

  return (
    <header className="sticky top-0 z-40 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        {/* Brand Logo */}
        <Link
          href={`/${locale}`}
          className="flex items-center gap-2 font-black text-xl tracking-tight text-foreground transition-opacity hover:opacity-90"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground font-bold">
            <ShoppingBag className="h-5 w-5" />
          </div>
          <span>Shopnetic</span>
        </Link>

        {/* Global Search Bar */}
        <div className="flex-1 max-w-lg hidden sm:block">
          <SearchBar locale={locale} />
        </div>

        {/* Auth / Account Links */}
        <div className="flex items-center gap-3">
          <AuthStrip locale={locale} />
        </div>
      </div>

      {/* Mobile Search Bar Row */}
      <div className="sm:hidden px-4 pb-3">
        <SearchBar locale={locale} />
      </div>

      {/* Category Navigation Bar */}
      {rootCategories.length > 0 && (
        <nav className="border-t border-border/40 bg-muted/20">
          <div className="mx-auto flex max-w-7xl items-center gap-6 overflow-x-auto px-4 py-2 text-xs font-medium scrollbar-none sm:px-6">
            <Link
              href={`/${locale}/search`}
              className="text-muted-foreground hover:text-foreground shrink-0 transition-colors"
            >
              All Categories
            </Link>
            {rootCategories.map((cat) => {
              const name = cat.nameI18n[locale] || Object.values(cat.nameI18n)[0] || cat.slug;
              return (
                <Link
                  key={cat.id}
                  href={`/${locale}/c/${cat.slug}`}
                  className="text-muted-foreground hover:text-foreground shrink-0 transition-colors whitespace-nowrap"
                >
                  {name}
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </header>
  );
}

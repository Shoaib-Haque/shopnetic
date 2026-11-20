'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ChevronDown, Menu } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@shopnetic/ui';

export interface AllCategoriesItem {
  slug: string;
  name: string;
}

interface AllCategoriesMenuProps {
  locale: string;
  /** Every active root, including the ones not curated into the strip. */
  categories: AllCategoriesItem[];
  className?: string;
}

/**
 * "All" in the department strip (plan/40 section 5.1): every top-level
 * category, including those not curated into the strip (fixtures stay
 * reachable here and by URL), plus "All products".
 */
export function AllCategoriesMenu({ locale, categories, className }: AllCategoriesMenuProps) {
  const t = useTranslations('common.header');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={className}>
        <Menu className="size-4" aria-hidden="true" />
        {t('allCategories')}
        <ChevronDown className="size-3.5 opacity-80" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        aria-label={t('allMenuLabel')}
        className="max-h-[min(70vh,28rem)] w-64 overflow-y-auto"
      >
        <DropdownMenuItem asChild className="min-h-11 font-medium">
          <Link href={`/${locale}/search`}>{t('allProducts')}</Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {categories.map((c) => (
          <DropdownMenuItem key={c.slug} asChild className="min-h-11">
            <Link href={`/${locale}/c/${c.slug}`}>{c.name}</Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

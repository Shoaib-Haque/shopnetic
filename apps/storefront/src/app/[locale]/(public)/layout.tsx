import type { ReactNode } from 'react';
import { fetchCategories } from '@/features/catalog/api';
import { StorefrontHeader } from '@/features/catalog/components/storefront-header';
import { StorefrontFooter } from '@/features/catalog/components/storefront-footer';
import { AisleHeader } from '@/features/redesign/components/aisle-header';
import { AisleFooter } from '@/features/redesign/components/aisle-footer';
import { isAislesEnabled } from '@/features/redesign/switch';
import { NavHistory } from '@/features/reco/components/nav-history';

export default async function PublicLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const [categories, aisles] = await Promise.all([fetchCategories(), isAislesEnabled()]);

  if (aisles) {
    return (
      <div id="top" className="flex min-h-dvh flex-col bg-[var(--paper)] text-[var(--ink)]">
        <NavHistory />
        <AisleHeader categories={categories} locale={locale} />
        <div id="main" tabIndex={-1} className="flex-1 outline-none">
          {children}
        </div>
        <AisleFooter locale={locale} categories={categories} />
      </div>
    );
  }

  return (
    <div id="top" className="flex min-h-dvh flex-col bg-canvas text-foreground">
      <NavHistory />
      <StorefrontHeader categories={categories} locale={locale} />
      {/* Skip-link target; each page renders its own <main> and width (Container). */}
      <div id="main" tabIndex={-1} className="flex-1 outline-none">
        {children}
      </div>
      <StorefrontFooter locale={locale} />
    </div>
  );
}

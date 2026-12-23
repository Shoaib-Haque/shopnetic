import type { ReactNode } from 'react';
import { fetchCategories } from '@/features/catalog/api';
import { StorefrontHeader } from '@/features/catalog/components/storefront-header';
import { StorefrontFooter } from '@/features/catalog/components/storefront-footer';
import { NavHistory } from '@/features/reco/components/nav-history';

export default async function PublicLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const categories = await fetchCategories();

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

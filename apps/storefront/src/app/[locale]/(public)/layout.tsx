import type { ReactNode } from 'react';
import { fetchCategories } from '@/features/catalog/api';
import { StorefrontHeader } from '@/features/catalog/components/storefront-header';
import { StorefrontFooter } from '@/features/catalog/components/storefront-footer';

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
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <StorefrontHeader categories={categories} locale={locale} />
      <div className="flex-1 mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">{children}</div>
      <StorefrontFooter locale={locale} />
    </div>
  );
}

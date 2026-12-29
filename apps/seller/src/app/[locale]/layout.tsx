import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { NextIntlClientProvider, hasLocale } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import { Toaster } from '@shopnetic/ui';
import { routing } from '@/i18n/routing';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { SellerAccessProvider } from '@/features/common/access/seller-access-provider';
import { SellerShell } from '@/features/common/shell/seller-shell';
import { PublicHeader } from '@/features/common/shell/public-header';
import { OfflineIndicator } from '@/features/common/offline-indicator';

/** For a page without its own title, such as "not found". The seller portal is never indexed. */
export const metadata: Metadata = {
  title: 'Shopnetic Seller',
  robots: { index: false, follow: false },
};

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();

  return (
    <html lang={locale} suppressHydrationWarning>
      <body className="min-h-screen bg-background font-sans antialiased text-foreground">
        <NextIntlClientProvider>
          {actor ? (
            <SellerAccessProvider access={seller?.access}>
              <SellerShell actor={actor} seller={seller} locale={locale}>
                {children}
              </SellerShell>
            </SellerAccessProvider>
          ) : (
            <div className="relative flex min-h-screen flex-col">
              <PublicHeader locale={locale} />
              <main className="flex-1">{children}</main>
            </div>
          )}
          <Toaster />
          <OfflineIndicator />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}

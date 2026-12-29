import { Suspense, type ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { Inter } from 'next/font/google';
import localFont from 'next/font/local';
import { NextIntlClientProvider, hasLocale } from 'next-intl';
import { getMessages, setRequestLocale } from 'next-intl/server';
import { routing } from '@/i18n/routing';
import { pickClientMessages } from '@/i18n/client-messages';
import { AislePageLine } from '@/features/redesign/components/aisle-page-line';
import { isAislesEnabled } from '@/features/redesign/switch';
import { Toaster } from '@shopnetic/ui';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-sans',
});

const archivo = localFont({
  src: '../../../public/fonts/archivo-latin-wdth-normal.woff2',
  weight: '100 900',
  display: 'swap',
  variable: '--font-archivo',
});

// Inline anti-flash theme script (plan/40 section 7 & D2, plan/54 A6)
// Runs synchronously in <head> before <body> paint so there is zero light canvas flash.
const themeScript = `(function() {
  try {
    var stored = localStorage.getItem('sn-theme');
    var isDark = stored === 'dark' || ((!stored || stored === 'system') && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (isDark) {
      document.documentElement.classList.add('dark');
      document.documentElement.setAttribute('data-theme', 'dark');
      document.documentElement.style.colorScheme = 'dark';
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.setAttribute('data-theme', 'light');
      document.documentElement.style.colorScheme = 'light';
    }
  } catch (e) {}
})();`;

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

  const [messages, aisles] = await Promise.all([getMessages(), isAislesEnabled()]);
  const clientMessages = pickClientMessages(messages as Record<string, unknown>);
  const fontClasses = aisles ? `${inter.variable} ${archivo.variable}` : inter.variable;

  return (
    <html
      lang={locale}
      className={fontClasses}
      data-redesign={aisles ? 'aisles' : undefined}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} suppressHydrationWarning />
      </head>
      <body className="min-h-screen bg-canvas text-foreground antialiased font-sans">
        <NextIntlClientProvider messages={clientMessages}>
          <Toaster topOffset={80} />
          {aisles ? (
            <Suspense>
              <AislePageLine />
            </Suspense>
          ) : null}
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}

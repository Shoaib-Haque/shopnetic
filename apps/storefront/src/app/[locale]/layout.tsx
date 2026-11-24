import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { Inter } from 'next/font/google';
import { NextIntlClientProvider, hasLocale } from 'next-intl';
import { getMessages, setRequestLocale } from 'next-intl/server';
import { routing } from '@/i18n/routing';
import { pickClientMessages } from '@/i18n/client-messages';
import { Toaster } from '@shopnetic/ui';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-sans',
});

// Inline anti-flash theme script (plan/40 section 7 & D2)
// Runs synchronously in <head> before <body> paint so there is zero light canvas flash.
// Also silences React 19's false-positive reconciler warning in development.
const themeScript = `(function() {
  try {
    var stored = localStorage.getItem('sn-theme');
    var isDark = stored === 'dark' || ((!stored || stored === 'system') && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (isDark) {
      document.documentElement.classList.add('dark');
      document.documentElement.style.colorScheme = 'dark';
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.style.colorScheme = 'light';
    }
    if (typeof console !== 'undefined' && console.error) {
      var origError = console.error;
      console.error = function() {
        if (typeof arguments[0] === 'string' && arguments[0].indexOf('Encountered a script tag while rendering') !== -1) {
          return;
        }
        return origError.apply(console, arguments);
      };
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

  const messages = await getMessages();
  const clientMessages = pickClientMessages(messages as Record<string, unknown>);

  return (
    <html lang={locale} className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} suppressHydrationWarning />
      </head>
      <body className="min-h-screen bg-canvas text-foreground antialiased font-sans">
        <NextIntlClientProvider messages={clientMessages}>
          <Toaster topOffset={80} />
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}

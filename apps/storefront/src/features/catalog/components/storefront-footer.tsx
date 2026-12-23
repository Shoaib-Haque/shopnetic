import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ShoppingBag } from 'lucide-react';
import { serverEnv } from '@/config/server-env';

interface StorefrontFooterProps {
  locale: string;
}

/**
 * Storefront footer (server component). Only links to pages that exist —
 * no placeholder columns. "Back to top" is a plain in-page anchor, no JS.
 */
export async function StorefrontFooter({ locale }: StorefrontFooterProps) {
  const t = await getTranslations('common');

  const columns: { title: string; links: { label: string; href: string; external?: boolean }[] }[] =
    [
      {
        title: t('footer.shop'),
        links: [
          { label: t('footer.allProducts'), href: `/${locale}/search` },
          { label: t('footer.brands'), href: `/${locale}/brands` },
          { label: t('footer.newArrivals'), href: `/${locale}/search?sortBy=newest` },
          { label: t('footer.deals'), href: `/${locale}/search?sortBy=price_asc&inStockOnly=true` },
        ],
      },
      {
        title: t('footer.sell'),
        links: [
          { label: t('footer.sellOnShopnetic'), href: serverEnv.SELLER_APP_URL, external: true },
        ],
      },
      {
        title: t('footer.help'),
        links: [
          { label: t('footer.account'), href: `/${locale}/account` },
          { label: t('footer.register'), href: `/${locale}/register` },
        ],
      },
    ];

  // 44px tap targets (plan/40 section 5.2); `bg-header` stays dark in both themes.
  const linkClass =
    'inline-flex min-h-11 items-center rounded-control text-white/75 transition-colors hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white';

  return (
    <footer className="mt-12 w-full bg-header text-body-sm text-white">
      <a
        href="#top"
        className="flex min-h-11 items-center justify-center bg-white/10 font-medium transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
      >
        {t('footer.backToTop')}
      </a>

      <div className="mx-auto grid max-w-screen-xl grid-cols-2 gap-6 px-4 py-8 sm:grid-cols-3 sm:px-6">
        {columns.map((col) => (
          <div key={col.title}>
            <h2 className="mb-1 font-semibold text-white">{col.title}</h2>
            <ul>
              {col.links.map((l) => (
                <li key={l.label}>
                  {l.external ? (
                    <a href={l.href} className={linkClass}>
                      {l.label}
                    </a>
                  ) : (
                    <Link href={l.href} className={linkClass}>
                      {l.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="border-t border-white/15">
        <div className="mx-auto flex max-w-screen-xl flex-col items-center gap-3 px-4 py-6 text-caption text-white/70 sm:flex-row sm:justify-between sm:px-6">
          <Link
            href={`/${locale}`}
            className="flex min-h-11 items-center gap-2 rounded-control text-body-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <span className="flex size-6 items-center justify-center rounded-control bg-primary text-primary-foreground">
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
            </span>
            {t('appName')}
          </Link>
          <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
            <li>{t('footer.localeLine')}</li>
            {/* No pages yet — shown as text, never as dead links. */}
            <li>
              {t('footer.privacy')}{' '}
              <span className="text-white/60">({t('footer.comingSoon')})</span>
            </li>
            <li>
              {t('footer.terms')} <span className="text-white/60">({t('footer.comingSoon')})</span>
            </li>
            <li>
              <Link
                href={`/${locale}/privacy/suggestions`}
                className="inline-flex min-h-11 items-center rounded-control text-white/80 underline-offset-4 hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                {t('footer.suggestions')}
              </Link>
            </li>
          </ul>
          <p>{t('footer.copyright', { year: new Date().getFullYear() })}</p>
        </div>
      </div>
    </footer>
  );
}

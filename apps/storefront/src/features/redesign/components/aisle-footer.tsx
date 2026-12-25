import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ShoppingBag } from 'lucide-react';
import { curatedRoots } from '@/config/nav';
import { serverEnv } from '@/config/server-env';
import type { CategoryItem } from '@/features/catalog/api';
import { localized } from '@/lib/localized';

interface AisleFooterProps {
  locale: string;
  categories: readonly CategoryItem[];
}

const LINK =
  'inline-flex min-h-8 items-center hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white max-md:min-h-11';

/**
 * Dark footer of the redesign (SR-D7, SR-D19). Only links to pages that exist; "Back to top" is a
 * plain in-page link.
 */
export async function AisleFooter({ locale, categories }: AisleFooterProps) {
  const t = await getTranslations('common');
  const at = (path: string) => `/${locale}${path}`;

  const columns: { title: string; links: { label: string; href: string; external?: boolean }[] }[] =
    [
      {
        title: t('header.departments'),
        links: [
          ...curatedRoots(categories.filter((c) => !c.parentId)).map((c) => ({
            label: localized(c.nameI18n, locale, c.slug),
            href: at(`/c/${c.slug}`),
          })),
          { label: t('footer.departments'), href: at('/departments') },
        ],
      },
      {
        title: t('footer.shop'),
        links: [
          { label: t('footer.newArrivals'), href: at('/search?sortBy=newest') },
          { label: t('footer.deals'), href: at('/search?sortBy=price_asc&inStockOnly=true') },
          { label: t('footer.allProducts'), href: at('/search') },
          { label: t('footer.brands'), href: at('/brands') },
          { label: t('footer.cart'), href: at('/cart') },
        ],
      },
      {
        title: t('footer.accountTitle'),
        links: [
          { label: t('footer.account'), href: at('/account') },
          { label: t('footer.orders'), href: at('/account/orders') },
          { label: t('footer.wishlist'), href: at('/wishlist') },
          { label: t('footer.wallet'), href: at('/account/wallet') },
          { label: t('footer.points'), href: at('/account/points') },
          { label: t('footer.messages'), href: at('/account/messages') },
          { label: t('footer.register'), href: at('/register') },
        ],
      },
      {
        title: t('footer.sell'),
        links: [
          { label: t('footer.sellOnShopnetic'), href: serverEnv.SELLER_APP_URL, external: true },
        ],
      },
    ];

  return (
    <footer>
      <a href="#top" className="aisle-totop">
        {t('footer.backToTop')}
      </a>
      <div className="aisle-footer">
        <div className="flex flex-wrap gap-x-16 gap-y-10">
          <div className="flex min-w-[220px] flex-1 flex-col gap-3">
            <Link
              href={at('')}
              className="flex w-fit items-center gap-2.5 text-[1.2rem] font-extrabold tracking-tight text-white"
              style={{ fontStretch: '112%' }}
            >
              <span className="flex size-8 items-center justify-center rounded-lg bg-[#17617f] text-white">
                <ShoppingBag className="size-5" aria-hidden="true" />
              </span>
              <span>{t('appName')}</span>
            </Link>
            <p className="max-w-xs text-sm text-white/75">{t('tagline')}</p>
          </div>

          {columns.map((column) => (
            <div key={column.title} className="max-md:w-[calc(50%-2rem)]">
              <h2 className="text-sm font-semibold text-white">{column.title}</h2>
              <ul className="mt-2 text-sm text-white/80">
                {column.links.map((l) => (
                  <li key={l.label}>
                    {l.external ? (
                      <a href={l.href} className={LINK}>
                        {l.label}
                      </a>
                    ) : (
                      <Link href={l.href} className={LINK}>
                        {l.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <ul className="mt-12 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-white/15 pt-5 text-xs text-white/70">
          <li>{t('footer.localeLine')}</li>
          <li>
            <Link href={at('/privacy/suggestions')} className={LINK}>
              {t('footer.suggestions')}
            </Link>
          </li>
          {/* No pages yet: shown as text, never as dead links. */}
          <li>
            {t('footer.privacy')} ({t('footer.comingSoon')})
          </li>
          <li>
            {t('footer.terms')} ({t('footer.comingSoon')})
          </li>
          <li className="sm:ml-auto">
            {t('footer.copyright', { year: new Date().getFullYear() })}
          </li>
        </ul>
      </div>
    </footer>
  );
}

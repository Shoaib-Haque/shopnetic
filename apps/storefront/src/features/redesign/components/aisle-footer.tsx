import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ShoppingBag } from 'lucide-react';
import { serverEnv } from '@/config/server-env';

interface AisleFooterProps {
  locale: string;
}

/**
 * Dark `--night` footer matching the reference mockup while preserving today's logo (SR-D7).
 */
export async function AisleFooter({ locale }: AisleFooterProps) {
  const t = await getTranslations('common');

  return (
    <footer className="aisle-footer">
      <div className="flex flex-wrap gap-x-16 gap-y-10">
        <div className="flex min-w-[220px] flex-1 flex-col gap-3">
          <Link
            href={`/${locale}`}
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

        <div>
          <b className="text-sm font-semibold text-white">Shop</b>
          <ul className="mt-3 grid gap-2 text-sm text-white/80">
            <li>
              <Link href={`/${locale}/c/home-kitchen`} className="hover:underline">
                Home &amp; Kitchen
              </Link>
            </li>
            <li>
              <Link href={`/${locale}/c/electronics`} className="hover:underline">
                Electronics
              </Link>
            </li>
            <li>
              <Link href={`/${locale}/c/sports-outdoors`} className="hover:underline">
                Sports &amp; Outdoors
              </Link>
            </li>
            <li>
              <Link href={`/${locale}/c/fashion`} className="hover:underline">
                Fashion
              </Link>
            </li>
            <li>
              <Link href={`/${locale}/brands`} className="hover:underline">
                All brands
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <b className="text-sm font-semibold text-white">Account</b>
          <ul className="mt-3 grid gap-2 text-sm text-white/80">
            <li>
              <Link href={`/${locale}/account/orders`} className="hover:underline">
                Orders
              </Link>
            </li>
            <li>
              <Link href={`/${locale}/wishlist`} className="hover:underline">
                Wishlist
              </Link>
            </li>
            <li>
              <Link href={`/${locale}/account/wallet`} className="hover:underline">
                Wallet
              </Link>
            </li>
            <li>
              <Link href={`/${locale}/account/points`} className="hover:underline">
                Points
              </Link>
            </li>
            <li>
              <Link href={`/${locale}/account/messages`} className="hover:underline">
                Messages
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <b className="text-sm font-semibold text-white">Sell</b>
          <ul className="mt-3 grid gap-2 text-sm text-white/80">
            <li>
              <a href={serverEnv.SELLER_APP_URL} className="hover:underline">
                Sell on Shopnetic
              </a>
            </li>
            <li>
              <Link href={`/${locale}/search`} className="hover:underline">
                Browse catalog
              </Link>
            </li>
            <li>
              <Link href={`/${locale}/cart`} className="hover:underline">
                Cart
              </Link>
            </li>
          </ul>
        </div>
      </div>

      <div className="mt-12 border-t border-white/15 pt-6 text-xs text-white/60">
        &copy; {new Date().getFullYear()} {t('appName')}. All rights reserved.
      </div>
    </footer>
  );
}

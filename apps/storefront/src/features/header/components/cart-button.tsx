'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ShoppingCart } from 'lucide-react';
import { useCartCount } from '@/features/cart/cart-store';

export interface CartButtonProps {
  /** Item count. If omitted, tracks the live cart store. */
  count?: number;
  /** Cart page URL once it exists. */
  href?: string;
  /** Current route locale, used to build `/${locale}/cart` if href is omitted. */
  locale?: string;
}

/**
 * Header cart entry. The badge is hidden at 0 and announced politely when it
 * changes. Links to the live shopping cart page.
 */
export function CartButton({ count: propCount, href: propHref, locale }: CartButtonProps) {
  const t = useTranslations('common.header');
  const storeCount = useCartCount();
  const count = propCount ?? storeCount;

  const targetHref = propHref ?? (locale ? `/${locale}/cart` : undefined);
  const label = targetHref ? t('cartCount', { count }) : t('cartSoon');
  const body = (
    <>
      <ShoppingCart className="h-6 w-6" aria-hidden="true" />
      <span
        aria-live="polite"
        className={
          count > 0
            ? 'absolute -right-0.5 -top-0.5 min-w-5 rounded-full bg-primary px-1 text-center text-[11px] font-bold leading-5 text-primary-foreground tabular-nums'
            : 'sr-only'
        }
      >
        {count > 0 ? (count > 99 ? '99+' : count) : ''}
      </span>
      <span className="ml-1 hidden text-sm font-bold lg:inline">{t('cart')}</span>
    </>
  );
  const cls =
    'relative flex min-h-11 min-w-11 items-center justify-center rounded px-1.5 ring-1 ring-transparent transition focus-visible:outline-none focus-visible:ring-background';

  if (!targetHref) {
    return (
      <span role="img" aria-label={label} title={label} className={`${cls} opacity-70`}>
        {body}
      </span>
    );
  }
  return (
    <Link href={targetHref} aria-label={label} className={`${cls} hover:ring-background/60`}>
      {body}
    </Link>
  );
}

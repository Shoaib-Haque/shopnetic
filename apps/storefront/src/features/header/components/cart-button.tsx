'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ShoppingCart } from 'lucide-react';
import { NumberRoll } from '@shopnetic/ui/motion';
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
  const [pulsing, setPulsing] = useState(false);
  const prevCountRef = useRef(count);

  useEffect(() => {
    if (prevCountRef.current !== count && count > 0) {
      setPulsing(true);
      const timer = setTimeout(() => setPulsing(false), 300);
      return () => clearTimeout(timer);
    }
    prevCountRef.current = count;
    return undefined;
  }, [count]);

  const targetHref = propHref ?? (locale ? `/${locale}/cart` : undefined);
  const label = targetHref
    ? count > 99
      ? t('cartCountOver99')
      : t('cartCount', { count })
    : t('cartSoon');
  const body = (
    <>
      <ShoppingCart className="h-6 w-6" aria-hidden="true" />
      <span
        aria-hidden="true"
        className={
          count > 0
            ? `absolute -right-0.5 -top-0.5 min-w-5 rounded-full bg-primary px-1 text-center text-caption font-bold leading-5 text-primary-foreground tabular-nums transition-transform duration-200 motion-reduce:transition-none motion-reduce:transform-none ${
                pulsing ? 'scale-125' : 'scale-100'
              }`
            : 'sr-only'
        }
      >
        {count > 0 ? (
          // Rolls on change (plan/40 section 4.5). Hidden: the accessible name carries the count.
          <NumberRoll value={Math.min(count, 100)} format={(n) => (n > 99 ? '99+' : String(n))} />
        ) : (
          ''
        )}
      </span>
      <span aria-hidden="true" className="ml-1 hidden text-sm font-bold lg:inline">
        {t('cart')}
      </span>
    </>
  );
  const cls =
    'relative flex min-h-11 min-w-11 items-center justify-center rounded px-1.5 ring-1 ring-transparent transition focus-visible:outline-none focus-visible:ring-white';

  if (!targetHref) {
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className={`${cls} opacity-70`}
        data-cart-target=""
      >
        {body}
      </span>
    );
  }
  return (
    <>
      <Link
        href={targetHref}
        className={`${cls} hover:ring-white/60`}
        // Fly-to-cart destination (plan/40 section 6.4).
        data-cart-target=""
      >
        {body}
        {/* The link's name. Text, not aria-label: the badge digits sit between icon and label. */}
        <span className="sr-only">{label}</span>
      </Link>
      {/* Outside the link, so it announces changes without adding to the link's text. */}
      <span aria-live="polite" className="sr-only">
        {label}
      </span>
    </>
  );
}

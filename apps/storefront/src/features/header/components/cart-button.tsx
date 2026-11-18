'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ShoppingCart } from 'lucide-react';

interface CartButtonProps {
  /** Item count. Phase 12 feeds this; until then the cart isn't live (`href` absent). */
  count?: number;
  /** Cart page URL once it exists (Phase 12). Without it the icon is a non-interactive "coming soon". */
  href?: string;
}

/**
 * Header cart entry. The badge is hidden at 0 and announced politely when it
 * changes. Designed now so Phase 12 only passes `count` + `href`.
 */
export function CartButton({ count = 0, href }: CartButtonProps) {
  const t = useTranslations('common.header');
  const label = href ? t('cartCount', { count }) : t('cartSoon');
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

  if (!href) {
    return (
      <span role="img" aria-label={label} title={label} className={`${cls} opacity-70`}>
        {body}
      </span>
    );
  }
  return (
    <Link href={href} aria-label={label} className={`${cls} hover:ring-background/60`}>
      {body}
    </Link>
  );
}

'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Heart } from 'lucide-react';
import { useWishlist } from '../wishlist-store';

interface AisleHeaderWishlistLinkProps {
  locale: string;
}

export function AisleHeaderWishlistLink({ locale }: AisleHeaderWishlistLinkProps) {
  const t = useTranslations('catalog.wishlist');
  const count = useWishlist().items.length;

  return (
    <Link href={`/${locale}/wishlist`} className="aisle-ic" aria-label={t('link', { count })}>
      <Heart className="size-5" aria-hidden="true" />
      {count > 0 ? (
        <span className="absolute right-1 top-1 grid min-w-[18px] place-items-center rounded-full bg-[var(--ink)] px-1 text-[0.65rem] font-bold leading-[18px] text-[var(--paper)] tabular-nums">
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </Link>
  );
}

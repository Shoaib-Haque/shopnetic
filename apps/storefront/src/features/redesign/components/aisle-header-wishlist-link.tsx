'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Heart } from 'lucide-react';
import { readWishlist, WISHLIST_EVENT } from './aisle-wishlist-heart';

interface AisleHeaderWishlistLinkProps {
  locale: string;
}

export function AisleHeaderWishlistLink({ locale }: AisleHeaderWishlistLinkProps) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const sync = () => setCount(readWishlist().length);
    sync();
    window.addEventListener(WISHLIST_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(WISHLIST_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return (
    <Link
      href={`/${locale}/wishlist`}
      className="aisle-ic"
      aria-label={`Wishlist, ${count} saved items`}
      title="Wishlist"
    >
      <Heart className="size-5" aria-hidden="true" />
      {count > 0 ? (
        <span className="absolute right-1 top-1 grid min-w-[18px] place-items-center rounded-full bg-[var(--ink)] px-1 text-[0.65rem] font-bold leading-[18px] text-[var(--paper)] tabular-nums">
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </Link>
  );
}
